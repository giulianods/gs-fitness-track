import time
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from garminconnect import (
    GarminConnectAuthenticationError,
    GarminConnectTooManyRequestsError,
)

from app.main import create, hash_password
from app.provider import GarminProvider
from app.store import Store
from app.sync import Sync, batch, today

DAY = date(2025, 5, 4)
D = str(DAY)
headers = {"X-GS-Request": "1"}


@pytest.fixture
def db(tmp_path):
    return Store(tmp_path / "live.sqlite")


def test_connector_contract_and_conversions(db):
    c = Mock()
    c.get_daily_summaries.return_value = {
        "data": [
            dict(
                calendarDate=D,
                bodyBatteryHighestValue=91,
                bodyBatteryLowestValue=24,
                restingHeartRate=51,
                averageStressLevel=35,
                bodyBatteryChargedValue=62,
                bodyBatteryDrainedValue=71,
                restStressDuration=120,
                highStressDuration=3600,
                lowStressDuration=600,
                mediumStressDuration=300,
            )
        ]
    }
    c.get_sleep_data.return_value = {
        "dailySleepDTO": {
            "sleepTimeSeconds": 27000,
            "sleepScores": {"overall": {"value": 76}},
            "lightSleepSeconds": 14400,
            "deepSleepSeconds": 3600,
            "remSleepSeconds": 9000,
        }
    }
    c.get_hrv_data.return_value = {
        "hrvSummary": {
            "lastNightAvg": 53,
            "baseline": {"balancedLow": 48, "balancedUpper": 65},
        }
    }
    c.get_training_readiness_range.return_value = [
        {"calendarDate": D, "score": 46, "inputContext": "ACTIVITY"},
        {"calendarDate": D, "score": 88, "inputContext": "AFTER_WAKEUP_RESET"},
    ]
    c.get_training_status.return_value = {
        "mostRecentTrainingStatus": {
            "latestTrainingStatusData": {
                "a": {"trainingStatusFeedbackPhrase": "MAINTAINING"},
                "b": {
                    "primaryTrainingDevice": True,
                    "trainingStatusFeedbackPhrase": "PRODUCTIVE",
                    "acuteTrainingLoadDTO": {
                        "dailyTrainingLoadAcute": 512,
                        "dailyTrainingLoadChronic": 504,
                        "minTrainingLoadChronic": 490,
                        "maxTrainingLoadChronic": 580,
                    },
                },
            }
        }
    }
    c.get_max_metrics_range.return_value = [
        {
            "generic": {"calendarDate": D, "vo2MaxPreciseValue": 51.3},
            "cycling": {"calendarDate": D, "vo2MaxValue": 48},
        }
    ]
    c.get_activities_by_date.return_value = [
        dict(
            activityId=1,
            activityType={"typeKey": "running"},
            startTimeLocal=D + " 00:01:00",
            startTimeGMT="2025-05-03 22:01:00",
            distance=5000,
            duration=1500,
        ),
        dict(
            activityId=2,
            activityType={"typeKey": "strength_training"},
            startTimeLocal=D + " 18:20:00",
            totalSets=14,
            totalReps=80,
            totalVolume=1220,
        ),
        {"workoutId": 3},
    ]
    provider = GarminProvider(c)
    for stream in provider.streams:
        batch(db, provider, stream, DAY, DAY, True)
    assert db.metrics(D, D)[D] == dict(
        high=91,
        low=24,
        rhr=51,
        stress=35,
        charged=62,
        drained=71,
        stress_rest=2,
        stress_high=60,
        stress_low=10,
        stress_medium=5,
        sleep=76,
        duration=7.5,
        light=4,
        deep=1,
        rem=2.5,
        hrv=53,
        baseLow=48,
        baseHigh=65,
        readiness=88,
        status="Productive",
        acute=512,
        chronic=504,
        optimalLow=490,
        optimalHigh=580,
        vo2=51.3,
        cycleVo2=48,
    )
    c.get_activities_by_date.return_value[0]["distance"] = 5200
    batch(db, provider, "Activities", DAY, DAY)
    run, strength = db.activities(D, D)
    assert run["km"] == 5.2 and run["minutes"] == 25
    assert strength["sets"] == 14 and strength["reps"] == 80 and strength["km"] is None
    assert db.progress("garmin")["Activities"]["before_day"] == D


def test_nested_health_and_one_time_repair(db):
    c = Mock()
    c.get_daily_summaries.return_value = {
        "data": [
            {
                "calendarDate": D,
                "includesWellnessData": True,
                "heartRate": {"minValue": 39, "restingValue": 51},
                  "intensityMinutes": {"moderate": 17, "vigorous": 10, "goal": 150},
                "bodyBattery": {
                    "maxValue": 91,
                    "minValue": 8,
                    "chargedValue": 70,
                    "drainedValue": 76,
                },
                "stress": {
                    "avgLevel": 27,
                    "restDurationInMillis": 120000,
                    "lowStressDurationInMillis": 600000,
                    "mediumStressDurationInMillis": 300000,
                    "highStressDurationInMillis": 0,
                },
            }
        ]
    }
    db.commit("garmin", "Sleep", {D: {"sleep": 72}}, [], D)
    db.commit("garmin", "Daily health", {}, [], D)
    db.put("garmin_nested_health_v1", True)
    db.repair_daily_health()
    assert db.progress("garmin")["Daily health"]["before_day"] is None
    batch(db, GarminProvider(c), "Daily health", DAY, DAY, True)
    db.repair_daily_health()
    assert db.progress("garmin")["Daily health"]["before_day"] == D
    assert db.progress("garmin")["Sleep"]["before_day"] == D
    assert db.metrics(D, D)[D] == dict(
        sleep=72,
        rhr=51,
        intensity=37,
        high=91,
        low=8,
        charged=70,
        drained=76,
        stress=27,
        stress_rest=2,
        stress_low=10,
        stress_medium=5,
        stress_high=0,
    )


def test_intensity_distinguishes_zero_from_missing():
    from app.provider import wellness

    assert wellness({"intensityMinutes": {"moderate": 0, "vigorous": 0}})["intensity"] == 0
    assert wellness({"moderateIntensityMinutes": 8, "vigorousIntensityMinutes": 3})["intensity"] == 14
    assert "intensity" not in wellness({"intensityMinutes": {"goal": 150}})


def test_new_wellness_schema_cannot_advance_cursor_silently(db):
    c = Mock()
    c.get_daily_summaries.return_value = {
        "data": [dict(calendarDate=D, includesWellnessData=True, unexpected={})]
    }
    with pytest.raises(ValueError):
        batch(db, GarminProvider(c), "Daily health", DAY, DAY, True)
    assert not db.progress("garmin")


def test_login_personal_data_private_persistent_and_logout(tmp_path):
    app = create(tmp_path, demo=False, scheduled=False, secure=True)
    s = app.state.db
    creds = dict(username="owner", password="testing-only-password")
    s.put(
        "account",
        {"username": creds["username"], "hash": hash_password.hash(creds["password"])},
    )
    with TestClient(app, base_url="https://testserver") as client:
        for path in ["state", "activities", "readings"]:
            assert client.get("/api/" + path).status_code == 401
        assert client.post("/api/login", json=creds).status_code == 403
        assert (
            client.post(
                "/api/login", json={**creds, "password": "wrong"}, headers=headers
            ).status_code
            == 401
        )
        login = client.post("/api/login", json=creds, headers=headers)
        assert login.status_code == 200
        assert (
            "HttpOnly" in login.headers["set-cookie"]
            and "Secure" in login.headers["set-cookie"]
        )
        token = client.cookies["gs_session"]
        prefs = dict(period=30, overrides={"hrv": 14}, compare=["sleep", "hrv"])
        assert (
            client.put("/api/preferences", json=prefs, headers=headers).status_code
            == 200
        )
        assert (
            client.put(
                "/api/preferences", json={**prefs, "period": 0}, headers=headers
            ).status_code
            == 422
        )
        assert client.post("/api/sync", json={}, headers=headers).status_code == 409
    with TestClient(
        create(tmp_path, demo=False, scheduled=False), base_url="https://testserver"
    ) as client:
        client.cookies.set("gs_session", token)
        assert client.get("/api/state").json()["prefs"] == prefs
        client.post("/api/logout", headers=headers)
        client.cookies.set("gs_session", token)
        assert client.get("/api/state").status_code == 401


def test_demo_isolated(tmp_path):
    with TestClient(create(tmp_path, demo=True, secure=False)) as c:
        c.post(
            "/api/login", headers=headers, json={"username": "demo", "password": "demo"}
        )
        assert c.get("/api/state").json()["demo"]
        assert c.post("/api/connect", headers=headers, json={}).status_code == 403
        assert c.post("/api/sync", headers=headers, json={}).status_code == 409
    assert not (tmp_path / "fitness.sqlite").exists()


def test_one_time_setup(tmp_path):
    from app.main import digest

    app = create(tmp_path, demo=False, scheduled=False, secure=False)
    db = app.state.db

    def issue(expires):
        db.put("setup", {"digest": digest("one-use"), "expires": expires})

    login = {
        "username": "owner",
        "password": "testing-only-password",
        "setup_code": "one-use",
    }
    with TestClient(app) as c:
        issue(time.time() - 60)
        assert c.post("/api/login", headers=headers, json=login).status_code == 400
        issue(time.time() + 60)
        assert (
            c.post(
                "/api/login", headers=headers, json={**login, "setup_code": "other"}
            ).status_code
            == 400
        )
        assert not db.get("account")
        assert c.post("/api/login", headers=headers, json=login).status_code == 200
        assert c.get("/api/state").json()["name"] == "owner"
        assert db.get("setup") is None
        c.post("/api/logout", headers=headers)
        assert (
            c.post(
                "/api/login",
                headers=headers,
                json={**login, "password": "other-password"},
            ).status_code
            == 401
        )


def test_backup_and_stale_error(db, tmp_path):
    db.commit("garmin", "Sleep", {D: {"sleep": 77, "hrv": None}}, [], D)
    db.failed("garmin", "Sleep", "2025-05-02", "2025-05-02", "Failed")
    db.commit("garmin", "Sleep", {D: {"sleep": 88}}, [], covered=(D, D))
    assert db.progress("garmin")["Sleep"]["error"]
    db.backup(tmp_path / "backup.sqlite")
    clone = Store(tmp_path / "backup.sqlite")
    assert clone.metrics(D, D)[D] == {"sleep": 88}
    assert clone.progress("garmin")["Sleep"]["before_day"] == D
    clone.commit("garmin", "Sleep", {}, [], covered=("2025-05-02", D))
    assert not clone.progress("garmin")["Sleep"]["error"]


def engine(db, tmp_path, monkeypatch):
    monkeypatch.delenv("HISTORY_START", raising=False)
    sync = Sync(db, tmp_path / "tokens")
    sync.stop.wait = lambda n: False
    sync.provider = SimpleNamespace(key="stub", streams={"Sleep": 1}, fetch=Mock())
    db.put("floor", str(today(db) - timedelta(days=4)))
    db.put("connected", True)
    return sync


def test_restart_across_empty_days_and_downtime(db, tmp_path, monkeypatch):
    sync = engine(db, tmp_path, monkeypatch)
    now = today(db)
    calls = []

    def fetch(stream, a, b):
        calls.append(a)
        if len(calls) == 2:
            sync.stop.set()
        return ({} if len(calls) in (2, 3) else {a: {"sleep": 75}}), []

    sync.provider.fetch = fetch
    sync.run()
    assert len(calls) == 2
    sync = engine(db, tmp_path, monkeypatch)
    sync.provider.fetch = fetch
    sync.run()
    assert calls == [str(now - timedelta(days=i)) for i in range(5)]
    db.put("last_day", str(now - timedelta(days=3)))
    before = len(calls)
    sync.fresh.set()
    sync.run()
    assert calls[before:] == [str(now - timedelta(days=i)) for i in range(4)]
    assert db.progress("stub")["Sleep"]["before_day"] == str(now - timedelta(days=4))


@pytest.mark.parametrize(
    "error", [GarminConnectAuthenticationError, GarminConnectTooManyRequestsError]
)
def test_interruptions(db, tmp_path, monkeypatch, error):
    sync = engine(db, tmp_path, monkeypatch)
    db.commit("stub", "Sleep", {D: {"sleep": 72}}, [])
    sync.provider.fetch.side_effect = error("blocked")
    sync.lock.acquire()
    sync.worker()
    assert not sync.lock.locked()
    assert db.metrics(D, D)[D]["sleep"] == 72
    if error == GarminConnectAuthenticationError:
        assert not db.get("connected")
    else:
        assert db.get("resume") > time.time()


def test_mfa_is_private_and_account_bound(db, tmp_path, monkeypatch):
    sync = engine(db, tmp_path, monkeypatch)
    client = Mock()
    client.login.return_value = ("needs_mfa", {"challenge": "private"})
    client.profile_id = 41
    client.get_user_timezone.return_value = "UTC"
    client.get_user_profile_base.return_value = {"createDate": "2019-10-10"}
    monkeypatch.setattr("app.sync.Garmin", lambda *args, **kw: client)
    assert not sync.connect("test@example.org", "test", "")
    assert sync.connect("", "", "123456")
    client.resume_login.assert_called_once_with({"challenge": "private"}, "123456")
    assert db.get("identity") == "41" and db.get("floor") == "2019-10-10"
    client.profile_id = 42
    client.login.return_value = (None, None)
    with pytest.raises(ValueError):
        sync.connect("other@example.org", "test", "")
    assert client.client.dump.call_count == 1
