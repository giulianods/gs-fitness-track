"""Check a freshly built image on loopback with isolated, temporary Docker volumes."""

import secrets
import subprocess
import sys
import time
from uuid import uuid4

import requests


def docker(*args, stdin=None):
    return (
        subprocess.run(
            ["docker", *args],
            input=stdin.encode() if stdin else None,
            check=True,
            capture_output=True,
            timeout=60,
        )
        .stdout.decode()
        .strip()
    )


def check(image):
    volumes = []
    container = None
    run_id = uuid4().hex
    try:
        for name in ("db", "tokens"):
            volumes.append(docker("volume", "create", f"gscheck-{run_id}-{name}"))
        http = requests.Session()
        http.trust_env = False
        http.headers.update({"X-GS-Request": "1"})
        pw = secrets.token_urlsafe(24)
        for stage in range(2):
            container = docker(
                "run",
                "-d",
                "--read-only",
                "--tmpfs",
                "/tmp",
                "--cap-drop=ALL",
                "-e",
                "COOKIE_SECURE=0",
                "-p",
                "127.0.0.1::8000",
                "-v",
                volumes[0] + ":/data",
                "-v",
                volumes[1] + ":/session",
                image,
            )
            host = "http://" + docker("port", container, "8000/tcp") + "/api/"
            for _ in range(50):
                try:
                    if http.get(host + "health", timeout=2).ok:
                        break
                except requests.ConnectionError:
                    pass
                time.sleep(0.25)
            else:
                raise RuntimeError("Container failed to start")
            if not stage:
                assert http.get(host + "state").status_code == 401
                docker(
                    "exec",
                    "-i",
                    container,
                    "python",
                    "-m",
                    "app.manage",
                    "account",
                    stdin=f"owner\n{pw}\n{pw}\n",
                )
                result = http.post(
                    host + "login", json={"username": "owner", "password": pw}
                )
                if not result.ok:
                    print(
                        result.status_code, result.text, http.get(host + "session").text
                    )
                    print(docker("logs", container))
                    raise AssertionError("Login failed")
                assert http.put(
                    host + "preferences",
                    json={"period": 30, "overrides": {"hrv": 14}, "compare": ["hrv"]},
                ).ok
                docker(
                    "exec",
                    container,
                    "python",
                    "-c",
                    "from pathlib import Path; Path('/session/test').write_text('ok')",
                )
                docker("exec", container, "python", "-m", "app.manage", "backup")
            else:
                state = http.get(host + "state").json()
                assert (
                    not state["demo"]
                    and not state["connected"]
                    and state["prefs"]["overrides"]["hrv"] == 14
                )
                docker(
                    "exec",
                    container,
                    "python",
                    "-c",
                    "from pathlib import Path;from app.store import Store;assert Path('/session/test').read_text()=='ok'; assert Store(Path('/data/backup.sqlite')).get('prefs')['period']==30",
                )
                assert http.post(host + "logout").ok
                assert http.get(host + "state").status_code == 401
            docker("rm", "-f", container)
            container = None
        print(
            "Production account, persistent preferences, private volume, backup and logout passed"
        )
    finally:
        if container:
            docker("rm", "-f", container)
        for volume in volumes:
            docker("volume", "rm", volume)


if __name__ == "__main__":
    check(sys.argv[1])
