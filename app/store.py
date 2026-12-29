"""Persistent cache. One SQLite transaction owns both a batch and its checkpoint."""

import json
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        with self.open() as db:
            db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS metric(
              provider TEXT, day TEXT, name TEXT, value NOT NULL,
              PRIMARY KEY(provider,day,name));
            CREATE INDEX IF NOT EXISTS metric_date ON metric(day);
            CREATE TABLE IF NOT EXISTS activity(
              provider TEXT, source_id TEXT, day TEXT, summary TEXT,
              PRIMARY KEY(provider,source_id));
            CREATE INDEX IF NOT EXISTS activity_date ON activity(day);
            CREATE TABLE IF NOT EXISTS progress(
              provider TEXT, stream TEXT, before_day TEXT, last_success INTEGER, error TEXT,
              PRIMARY KEY(provider,stream));
            CREATE TABLE IF NOT EXISTS pending(
              provider TEXT, stream TEXT, start TEXT, end TEXT, retry_at INTEGER, issue TEXT,
              PRIMARY KEY(provider,stream,start,end));
            """)

    @contextmanager
    def open(self):
        db = sqlite3.connect(self.path, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def get(self, k, default=None):
        with self.open() as db:
            row = db.execute("select value from meta where k=?", (k,)).fetchone()
            return json.loads(row[0]) if row else default

    def put(self, k, v):
        with self.open() as db:
            db.execute("insert or replace into meta values (?,?)", (k, json.dumps(v)))

    def progress(self, provider):
        with self.open() as db:
            result = {
                r["stream"]: dict(r)
                for r in db.execute(
                    "select * from progress where provider=?", (provider,)
                )
            }
            for r in db.execute(
                "select stream,min(issue) as issue from pending where provider=? group by stream",
                (provider,),
            ):
                if r["issue"]:
                    result.setdefault(r["stream"], {})["error"] = r["issue"]
            return result

    def repair_daily_health(self):
        """Replay only the daily summaries once when new fields are added."""
        with self.open() as db:
            marker = db.execute(
                "insert or ignore into meta values ('garmin_health_intensity_v2','true')"
            )
            if marker.rowcount:
                db.execute(
                    "update progress set before_day=NULL where provider='garmin' and stream='Daily health'"
                )

    def enqueue(self, provider, ranges):
        with self.open() as db:
            db.executemany(
                "insert or ignore into pending values (?,?,?,?,0,NULL)",
                ((provider, name, str(start), str(end)) for name, start, end in ranges),
            )

    def due(self, provider):
        with self.open() as db:
            return db.execute(
                "select * from pending where provider=? and retry_at<=? order by end desc limit 1",
                (provider, time.time()),
            ).fetchone()

    def failed(self, provider, stream, start, end, error):
        with self.open() as db:
            db.execute(
                "insert or replace into pending values(?,?,?,?,?,?)",
                (provider, stream, start, end, int(time.time()) + 900, error),
            )

    def commit(self, provider, stream, readings, activities, before=None, covered=None):
        with self.open() as db:
            db.executemany(
                "insert or replace into metric values (?,?,?,?)",
                (
                    (provider, d, k, v)
                    for d, row in readings.items()
                    for k, v in row.items()
                    if v is not None
                ),
            )
            db.executemany(
                "insert or replace into activity values (?,?,?,?)",
                (
                    (provider, str(a["id"]), a["date"], json.dumps(a))
                    for a in activities
                ),
            )
            db.execute(
                """insert into progress values (?,?,?,?,NULL)
                on conflict(provider,stream) do update set
                before_day=coalesce(excluded.before_day,before_day),
                last_success=excluded.last_success,error=NULL""",
                (provider, stream, before, int(time.time())),
            )
            if covered:
                db.execute(
                    "delete from pending where provider=? and stream=? and start>=? and end<=?",
                    (provider, stream, *covered),
                )

    def metrics(self, start, end):
        with self.open() as db:
            rows = {}
            for d, k, v in db.execute(
                "select day,name,value from metric where day between ? and ? order by day",
                (start, end),
            ):
                rows.setdefault(d, {})[k] = v
            return rows

    def activities(self, start, end):
        with self.open() as db:
            return [
                json.loads(r[0])
                for r in db.execute(
                    "select summary from activity where day between ? and ? order by day,summary",
                    (start, end),
                )
            ]

    def coverage(self):
        with self.open() as db:
            return [
                dict(r)
                for r in db.execute("""select name,min(day) as first,max(day) as last,count(*) as total from metric group by name
                union all select 'activities',min(day),max(day),count(*) from activity having count(*)>0""")
            ]

    def backup(self, path):
        with self.open() as db, sqlite3.connect(path) as output:
            db.backup(output)
