"""One serial worker. Fresh data takes priority between historical batches."""

import logging
import os
import threading
import time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from apscheduler.schedulers.background import BackgroundScheduler
from garminconnect import (
    Garmin,
    GarminConnectAuthenticationError,
    GarminConnectTooManyRequestsError,
)

from .provider import GarminProvider, Provider

DAY = timedelta(days=1)
LOG = logging.getLogger(__name__)


def today(store):
    return datetime.now(ZoneInfo(store.get("zone", os.getenv("TZ", "UTC")))).date()


def floor_for(client):
    override = os.getenv("HISTORY_START")
    if override:
        return date.fromisoformat(override)
    try:
        profile = client.get_user_profile_base()
        created = profile.get("createDate") or profile.get("createdDate")
        first = date.fromisoformat(created[:10])
    except (GarminConnectAuthenticationError, GarminConnectTooManyRequestsError):
        raise
    except Exception:
        first = date(2007, 1, 1)
    # Imported activities can predate the Garmin account itself.
    try:
        total = client.count_activities()
        if total:
            oldest = client.get_activities(total - 1, 1)[0]
            first = min(first, date.fromisoformat(oldest["startTimeLocal"][:10]))
    except (GarminConnectAuthenticationError, GarminConnectTooManyRequestsError):
        raise
    except Exception:
        LOG.info("No earlier activity date available; using profile boundary")
    return first


def batch(store, provider: Provider, stream, start, end, history=False):
    a, b = start.isoformat(), end.isoformat()
    rows, acts = provider.fetch(stream, a, b)
    if any(not a <= d <= b for d in rows):
        raise ValueError("Day outside requested period")
    store.commit(provider.key, stream, rows, acts, a if history else None, (a, b))


class Sync:
    def __init__(self, store, tokens):
        self.store = store
        self.tokens = tokens
        self.lock = threading.Lock()
        self.scheduler = BackgroundScheduler(timezone="UTC")
        self.stop = threading.Event()
        self.fresh = threading.Event()
        self.active = ""
        self.pending = None
        self.provider = None
        self.retry = {}
        self.history_done = False

    def start(self):
        self.store.repair_daily_health()
        self.scheduler.add_job(self.request, "interval", hours=1)
        self.scheduler.add_job(self.tick, "interval", seconds=30)
        self.scheduler.start()
        self.request()

    def close(self):
        self.stop.set()
        if self.scheduler.running:
            self.scheduler.shutdown(wait=False)
        if self.lock.acquire(timeout=4):
            self.lock.release()

    def connect(self, email, password, code):
        if not self.lock.acquire(False):
            raise RuntimeError("Sync in progress")
        try:
            if code:
                pending = self.pending
                self.pending = None
                if not pending or pending[0] < time.time():
                    raise ValueError("Expired verification")
                client = Garmin(return_on_mfa=True)
                client.resume_login(pending[1], code)
            else:
                client = Garmin(email, password, return_on_mfa=True)
                state, challenge = client.login()
                if state == "needs_mfa":
                    self.pending = (time.time() + 300, challenge)
                    return False
            ident = str(client.profile_id or client.display_name or "")
            if not ident or self.store.get("identity", ident) != ident:
                raise ValueError("Different account")
            zone = client.get_user_timezone()
            if zone:
                ZoneInfo(zone)
                self.store.put("zone", zone)
            floor = floor_for(client)
            self.tokens.mkdir(parents=True, exist_ok=True, mode=0o700)
            client.client.dump(str(self.tokens))
            self.store.put("identity", ident)
            self.store.put("floor", floor.isoformat())
            self.store.put("connected", True)
            self.store.put("fault", None)
            self.store.put("resume", 0)
            self.provider = None
            self.history_done = False
            self.retry.clear()
            return True
        finally:
            self.lock.release()

    def request(self):
        if not self.store.get("connected"):
            return
        if not self.active.startswith("Updating"):
            self.fresh.set()
        self.tick()

    def tick(self):
        if self.stop.is_set() or (
            self.history_done
            and not self.fresh.is_set()
            and not self.store.due(GarminProvider.key)
        ):
            return
        if not self.store.get("connected") or self.store.get("resume", 0) > time.time():
            return
        if self.lock.acquire(False):
            threading.Thread(
                target=self.worker, daemon=True, name="garmin-sync"
            ).start()

    def worker(self):
        s = self.store
        try:
            self.active = "Connecting"
            if self.provider is None:
                client = Garmin()
                client.login(str(self.tokens))
                if str(client.profile_id or client.display_name) != s.get("identity"):
                    raise GarminConnectAuthenticationError("Reconnect")
                self.provider = GarminProvider(client)
            s.put("fault", None)
            self.run()
        except GarminConnectAuthenticationError:
            self.provider = None
            s.put("connected", False)
            s.put("fault", "Garmin sign-in expired. Reconnect to resume.")
        except GarminConnectTooManyRequestsError:
            s.put("resume", int(time.time()) + 3600)
            s.put("fault", "Garmin request limit reached. Retrying in one hour.")
            self.fresh.set()
        except Exception as exc:
            LOG.warning("Sync interrupted (%s)", type(exc).__name__)
            self.provider = None
            self.fresh.set()
            s.put("resume", int(time.time()) + 300)
            s.put("fault", "Connection interrupted. Retrying in five minutes.")
        finally:
            self.active = ""
            self.lock.release()

    def attempt(self, stream, start, end, history):
        try:
            batch(self.store, self.provider, stream, start, end, history)
            self.retry.pop((stream, history), None)
        except (GarminConnectAuthenticationError, GarminConnectTooManyRequestsError):
            raise
        except Exception as exc:
            error = f"{start} · {type(exc).__name__}"
            self.store.failed(self.provider.key, stream, str(start), str(end), error)
            self.retry[stream, history] = time.time() + 900
        self.stop.wait(1)

    def run(self):
        s = self.store
        p = self.provider
        floor = date.fromisoformat(os.getenv("HISTORY_START") or s.get("floor"))
        while not self.stop.is_set():
            now = today(s)
            if self.fresh.is_set():
                self.fresh.clear()
                self.active = "Updating recent data"
                last = date.fromisoformat(s.get("last_day", str(now)))
                # Persist missed windows before advancing the server clock. A long
                # outage cannot leave a hole between recent refreshes and history.
                for stream, size in p.streams.items():
                    cursor = max(floor, last)
                    limit = now - max(2, size) * DAY
                    while cursor <= limit:
                        end = min(cursor + (size - 1) * DAY, limit)
                        s.enqueue(p.key, [(stream, cursor, end)])
                        cursor = end + DAY
                for stream, size in p.streams.items():
                    # Refresh today and yesterday to catch overnight data. Bulk endpoints
                    # also reconcile changes to the past two weeks.
                    for end in [now, now - DAY] if size == 1 else [now]:
                        if self.stop.is_set():
                            return
                        self.active = "Updating " + stream
                        if end >= floor:
                            self.attempt(
                                stream, max(floor, end - (size - 1) * DAY), end, False
                            )
                s.put("last_run", int(time.time()))
                s.put("last_day", str(now))
                if not s.get("sampled") and p.key == "garmin":
                    # Check historical field availability early, without advancing
                    # the contiguous backfill cursor past unexamined dates.
                    probes = []
                    for age in (365, 730):
                        day = now - age * DAY
                        if day >= floor:
                            probes.extend((stream, day, day) for stream in p.streams)
                    s.enqueue(p.key, probes)
                    s.put("sampled", True)
            missed = s.due(p.key)
            if missed:
                self.active = f"Recovering {missed['stream']} · {missed['start']}"
                self.attempt(
                    missed["stream"],
                    date.fromisoformat(missed["start"]),
                    date.fromisoformat(missed["end"]),
                    False,
                )
                continue
            progress = s.progress(p.key)
            work = []
            for stream, size in p.streams.items():
                cursor = progress.get(stream, {}).get("before_day")
                end = date.fromisoformat(cursor) - DAY if cursor else now
                if end >= floor:
                    work.append((end, stream, size))
            if not work:
                self.history_done = True
                return
            # Keep all sources near the same frontier. A broken endpoint must
            # not hold up the other sources or cause a false "complete".
            candidates = [
                w for w in work if self.retry.get((w[1], True), 0) <= time.time()
            ]
            if not candidates:
                return
            end, stream, size = max(candidates)
            year = now - timedelta(days=365)
            start = max(floor, end - (size - 1) * DAY, year if end >= year else floor)
            self.active = f"Importing {stream} · {end}"
            self.attempt(stream, start, end, True)
