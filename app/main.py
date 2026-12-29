import hashlib
import json
import logging
import os
import secrets
import threading
import time
from collections import deque
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from garminconnect import GarminConnectTooManyRequestsError
from pydantic import BaseModel, Field

from .store import Store
from .sync import Sync, today

hash_password = PasswordHasher()


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


class Login(BaseModel):
    username: str = Field(max_length=128)
    password: str = Field(max_length=1024)
    setup_code: str = Field(default="", max_length=128)


class Connect(BaseModel):
    email: str = Field(default="", max_length=320)
    password: str = Field(default="", max_length=1024)
    code: str = Field(default="", max_length=32)


class Settings(BaseModel):
    period: int = Field(ge=2, le=365)
    overrides: dict[str, int]
    compare: list[str]


def create(base=None, demo=None, secure=None, scheduled=True):
    demo = os.getenv("DEMO_MODE") == "1" if demo is None else demo
    secure = os.getenv("COOKIE_SECURE", "1") == "1" if secure is None else secure
    folder = Path(base or os.getenv("DATA_DIR", "data"))
    db = Store(folder / ("sample.sqlite" if demo else "fitness.sqlite"))
    sync = Sync(db, Path(os.getenv("TOKEN_DIR", str(folder / "garmin"))))
    for logger in ["garminconnect", "apscheduler"]:
        logging.getLogger(logger).setLevel(logging.ERROR)
    cookie = "gs_demo" if demo else "gs_session"
    limiter = deque()
    gate = threading.Lock()

    @asynccontextmanager
    async def lifespan(app):
        if demo:
            from .demo import seed

            seed(db)
        elif scheduled:
            sync.start()
        yield
        if not demo and scheduled:
            sync.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.db = db
    app.state.sync = sync

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if (
            request.method not in ("GET", "HEAD")
            and request.headers.get("x-gs-request") != "1"
        ):
            return JSONResponse({"detail": "Invalid request"}, 403)
        response = await call_next(request)
        response.headers.update(
            {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "no-referrer",
                "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
            }
        )
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse({"detail": "Check the entered values."}, 422)

    def valid(request: Request):
        with db.open() as conn:
            return (
                conn.execute(
                    "select 1 from sessions where hash=? and expires>?",
                    (digest(request.cookies.get(cookie, "")), time.time()),
                ).fetchone()
                is not None
            )

    def auth(request: Request):
        if not valid(request):
            raise HTTPException(401, "Please sign in again.")

    private = [Depends(auth)]

    @app.get("/api/health")
    def health():
        return {"ok": True}

    @app.get("/api/session")
    def session(request: Request):
        return dict(
            authenticated=valid(request),
            demo=demo,
            configured=demo or bool(db.get("account")),
            setup=not demo and bool(db.get("setup")),
        )

    @app.post("/api/login")
    def login(data: Login, response: Response):
        with gate:
            account = db.get("account")
            stamp = time.monotonic()
            while limiter and stamp - limiter[0] > 300:
                limiter.popleft()
            if len(limiter) >= 10:
                raise HTTPException(
                    429, "Too many attempts. Try again in five minutes."
                )
            if demo:
                ok = data.username == "demo" and data.password == "demo"
            elif data.setup_code and not account:
                # Only a server-issued, single-use code can claim an empty installation.
                with db.open() as conn:
                    conn.execute("begin immediate")
                    token = conn.execute(
                        "select value from meta where k='setup'"
                    ).fetchone()
                    setup = json.loads(token[0]) if token else {}
                    if setup.get(
                        "expires", 0
                    ) <= time.time() or not secrets.compare_digest(
                        setup.get("digest", ""), digest(data.setup_code.strip())
                    ):
                        limiter.append(stamp)
                        raise HTTPException(
                            400,
                            "Invalid or expired setup code. Generate a new code on the server.",
                        )
                    if not data.username.strip() or len(data.password) < 12:
                        raise HTTPException(
                            422, "Enter a username and at least 12 password characters."
                        )
                    if conn.execute("select 1 from meta where k='account'").fetchone():
                        raise HTTPException(
                            409, "An account already exists. Refresh and sign in."
                        )
                    account = {
                        "username": data.username.strip(),
                        "hash": hash_password.hash(data.password),
                    }
                    conn.execute(
                        "insert into meta values ('account',?)", (json.dumps(account),)
                    )
                    conn.execute("delete from meta where k='setup'")
                ok = True
            elif account:
                try:
                    ok = (
                        hash_password.verify(account["hash"], data.password)
                        and data.username == account["username"]
                    )
                except VerificationError:
                    ok = False
            else:
                raise HTTPException(409, "Create the account on the server first.")
            if not ok:
                limiter.append(stamp)
                raise HTTPException(401, "Incorrect username or password.")
            limiter.clear()
        token = secrets.token_urlsafe(32)
        duration = 30 * 86400
        with db.open() as conn:
            conn.execute("delete from sessions where expires<=?", (time.time(),))
            conn.execute(
                "insert into sessions values (?,?)",
                (digest(token), int(time.time()) + duration),
            )
        response.set_cookie(
            cookie,
            token,
            max_age=duration,
            httponly=True,
            secure=secure,
            samesite="strict",
        )
        return {"ok": True}

    @app.post("/api/logout")
    def logout(request: Request, response: Response):
        with db.open() as conn:
            conn.execute(
                "delete from sessions where hash=?",
                (digest(request.cookies.get(cookie, "")),),
            )
        response.delete_cookie(cookie, secure=secure, httponly=True, samesite="strict")
        return {"ok": True}

    @app.get("/api/state", dependencies=private)
    def state():
        return dict(
            today=str(today(db)),
            demo=demo,
            connected=bool(db.get("connected")) and not demo,
            name="Demo athlete" if demo else db.get("account", {}).get("username"),
            prefs=db.get("prefs"),
            progress=db.progress("demo" if demo else "garmin"),
            active=sync.active,
            coverage=db.coverage(),
            last=db.get("last_run"),
            fault=db.get("fault"),
            resume=db.get("resume", 0),
            floor=os.getenv("HISTORY_START") or db.get("floor"),
        )

    @app.put("/api/preferences", dependencies=private)
    def preferences(settings: Settings):
        if (
            len(settings.overrides) > 80
            or len(settings.compare) > 40
            or any(not 2 <= v <= 365 for v in settings.overrides.values())
            or any(len(k) > 50 for k in [*settings.compare, *settings.overrides])
        ):
            raise HTTPException(422, "Invalid preferences")
        db.put("prefs", settings.model_dump())
        return settings

    @app.get("/api/readings", dependencies=private)
    def readings(start: date, end: date):
        if end < start:
            raise HTTPException(422, "Choose an earlier start date.")
        return db.metrics(str(start), str(end))

    @app.get("/api/activities", dependencies=private)
    def activities(start: date, end: date):
        if end < start:
            raise HTTPException(422, "Choose an earlier start date.")
        return db.activities(str(start), str(end))

    @app.post("/api/connect", dependencies=private)
    def connect(data: Connect):
        if demo:
            raise HTTPException(403, "Demo mode does not connect to Garmin.")
        if not data.code and not (data.email and data.password):
            raise HTTPException(422, "Enter Garmin credentials.")
        if sync.active:
            raise HTTPException(409, "Wait for the current import to finish.")
        try:
            if not sync.connect(data.email, data.password, data.code):
                return {"mfa": True}
        except GarminConnectTooManyRequestsError:
            raise HTTPException(429, "Garmin is limiting requests. Please retry later.")
        except Exception as exc:
            logging.warning("Connection failed (%s)", type(exc).__name__)
            raise HTTPException(
                400,
                "Unable to connect. Check your Garmin account, verification and network, then try again.",
            ) from None
        sync.request()
        return dict(mfa=False)

    @app.post("/api/sync", dependencies=private)
    def sync_now():
        if demo or not db.get("connected"):
            raise HTTPException(409, "Connect Garmin first.")
        sync.request()
        return dict(ok=True)

    dist = Path(__file__).resolve().parents[1] / "dist"
    if dist.exists():
        app.mount("/", StaticFiles(directory=dist, html=True))
    return app
