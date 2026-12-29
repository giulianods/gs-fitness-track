"""Run in the container with docker compose exec dashboard python -m app.manage ..."""

import argparse
import getpass
import hashlib
import json
import os
import secrets
import time
from pathlib import Path

from argon2 import PasswordHasher

from .store import Store


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "action", choices=["account", "backup", "coverage", "setup-code"]
    )
    args = parser.parse_args()
    base = Path(os.getenv("DATA_DIR", "data"))
    db = Store(base / "fitness.sqlite")
    if args.action == "setup-code":
        if db.get("account"):
            raise SystemExit(
                "Account already exists. Use the account command for a password reset."
            )
        code = secrets.token_hex(12)
        db.put(
            "setup",
            {
                "digest": hashlib.sha256(code.encode()).hexdigest(),
                "expires": int(time.time()) + 86400,
            },
        )
        print(code)
    elif args.action == "backup":
        db.backup(base / "backup.sqlite")
        print("Created", base / "backup.sqlite")
    elif args.action == "coverage":
        print(json.dumps(db.coverage(), indent=2))
    else:
        username = input("Dashboard username: ").strip()
        pw = getpass.getpass("New dashboard password (12+ characters): ")
        if (
            not 1 <= len(username) <= 128
            or not 12 <= len(pw) <= 1024
            or pw != getpass.getpass("Confirm password: ")
        ):
            raise SystemExit(
                "Invalid username, password length or password confirmation."
            )
        account = {"username": username, "hash": PasswordHasher().hash(pw)}
        with db.open() as conn:
            conn.execute(
                "insert or replace into meta values ('account',?)",
                (json.dumps(account),),
            )
            conn.execute("delete from sessions")
            conn.execute("delete from meta where k='setup'")
        print("Account saved. Sign in through the dashboard.")


if __name__ == "__main__":
    main()
