"""Garmin is isolated here. Only normalized local dates, scalars and activity summaries leave the adapter."""

import math
import re
from datetime import date
from typing import Protocol

from garminconnect import GarminConnectNotFoundError


class Provider(Protocol):
    key: str
    streams: dict[str, int]

    def fetch(self, stream: str, start: str, end: str) -> tuple[dict, list]: ...


# Seconds to minutes/hours and metres to km are converted exactly once.
def number(value, scale=1):
    if (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        and value >= 0
    ):
        return round(value / scale, 3)


def obj(value):
    return value if isinstance(value, dict) else {}


def first(*items):
    return next((v for v in items if v is not None), None)


def activity(a):
    sport = obj(a.get("activityType")).get("typeKey") or a.get("sportType") or "other"
    sport = str(sport).lower()
    start = a.get("startTimeLocal") or a.get("startTimeGMT")
    day = date.fromisoformat(start[:10]).isoformat()
    return dict(
        id=str(a["activityId"]),
        date=day,
        time=start[11:16],
        sport=sport,
        name=a.get("activityName") or sport.replace("_", " ").title(),
        minutes=number(a.get("duration"), 60),
        km=number(a.get("distance"), 1000),
        hr=number(a.get("averageHR")),
        calories=number(a.get("calories")),
        sets=number(first(a.get("activeSets"), a.get("totalSets"))),
        reps=number(a.get("totalReps")),
        volume=number(a.get("totalVolume")),
    )


def sleep(raw):
    s = obj(raw.get("dailySleepDTO")) or raw
    score = obj(obj(s.get("sleepScores")).get("overall")).get("value")
    values = {"sleep": number(first(score, s.get("sleepScore")))}
    for dest, key in [
        ("duration", "sleepTimeSeconds"),
        ("deep", "deepSleepSeconds"),
        ("light", "lightSleepSeconds"),
        ("rem", "remSleepSeconds"),
    ]:
        values[dest] = number(s.get(key), 3600)
    return values


def wellness(s):
    # Garmin's range endpoint groups readings by sensor. Its single-day
    # summary uses flat field names and reports stress durations in seconds.
    hr, battery, stress = (
        obj(s.get(k)) for k in ("heartRate", "bodyBattery", "stress")
    )
    minutes = obj(s.get("intensityMinutes"))
    moderate = number(first(minutes.get("moderate"), s.get("moderateIntensityMinutes")))
    vigorous = number(first(minutes.get("vigorous"), s.get("vigorousIntensityMinutes")))
    out = {
        "rhr": number(first(hr.get("restingValue"), s.get("restingHeartRate"))),
        "stress": number(first(stress.get("avgLevel"), s.get("averageStressLevel"))),
        "high": number(
            first(battery.get("maxValue"), s.get("bodyBatteryHighestValue"))
        ),
        "low": number(first(battery.get("minValue"), s.get("bodyBatteryLowestValue"))),
        "charged": number(
            first(battery.get("chargedValue"), s.get("bodyBatteryChargedValue"))
        ),
        "drained": number(
            first(battery.get("drainedValue"), s.get("bodyBatteryDrainedValue"))
        ),
    }
    for level in ["rest", "low", "medium", "high"]:
        prefix = "rest" if level == "rest" else level + "Stress"
        out["stress_" + level] = first(
            number(stress.get(prefix + "DurationInMillis"), 60000),
            number(s.get(level + "StressDuration"), 60),
        )
    if out.get("rhr") == 0:
        out["rhr"] = None
    if moderate is not None or vigorous is not None:
        out["intensity"] = (moderate or 0) + 2 * (vigorous or 0)
    return out


def hrv(raw):
    h = obj(raw.get("hrvSummary")) or raw
    base = obj(h.get("baseline"))
    return {
        "hrv": number(h.get("lastNightAvg")),
        "baseLow": number(first(base.get("balancedLow"), base.get("lowUpper"))),
        "baseHigh": number(base.get("balancedUpper")),
    }


def training(raw):
    status = obj(raw.get("mostRecentTrainingStatus")) or raw
    devices = [
        v
        for v in obj(status.get("latestTrainingStatusData")).values()
        if isinstance(v, dict)
    ]
    d = next(
        (v for v in devices if v.get("primaryTrainingDevice")),
        devices[0] if devices else status,
    )
    label = (
        d.get("trainingStatusFeedbackPhrase")
        or d.get("trainingStatusPhrase")
        or d.get("trainingStatusName")
    )
    if isinstance(label, str):
        label = (
            re.sub(r"^(TRAINING_STATUS_|TS_)", "", label)
            .replace("_", " ")
            .strip()
            .capitalize()
        )
    else:
        label = None
    load = (
        obj(raw.get("acuteTrainingLoadDTO")) or obj(d.get("acuteTrainingLoadDTO")) or d
    )
    return {
        "status": label,
        "acute": number(load.get("dailyTrainingLoadAcute")),
        "chronic": number(load.get("dailyTrainingLoadChronic")),
        "optimalLow": number(load.get("minTrainingLoadChronic")),
        "optimalHigh": number(load.get("maxTrainingLoadChronic")),
    }


def oxygen(row):
    def val(k):
        v = obj(row.get(k))
        return number(first(v.get("vo2MaxPreciseValue"), v.get("vo2MaxValue")))

    return {"vo2": val("generic"), "cycleVo2": val("cycling")}


def entries(data, *keys):
    if not data:
        return []
    for key in keys:
        if isinstance(data, dict) and key in data:
            data = data[key] or []
            break
    if isinstance(data, dict):
        data = [data]
    if not isinstance(data, list):
        raise ValueError("Unexpected response")
    return data


class GarminProvider:
    key = "garmin"
    streams = {
        "Activities": 14,
        "Daily health": 14,
        "Sleep": 1,
        "HRV": 1,
        "Training status": 1,
        "Readiness": 14,
        "VO₂ max": 14,
    }

    def __init__(self, client):
        self.client = client

    def fetch(self, stream, start, end):
        c = self.client
        if stream == "Activities":
            return {}, [
                activity(a)
                for a in c.get_activities_by_date(start, end)
                if a.get("activityId") is not None
            ]
        if stream in ("Sleep", "HRV", "Training status"):
            method, convert = {
                "Sleep": (c.get_sleep_data, sleep),
                "HRV": (c.get_hrv_data, hrv),
                "Training status": (c.get_training_status, training),
            }[stream]
            try:
                raw = method(start)
            except GarminConnectNotFoundError:
                raw = None
            if not raw:
                return {}, []
            if not isinstance(raw, dict):
                raise ValueError("Invalid daily record")
            return {start: convert(raw)}, []
        if stream == "Daily health":
            raw = c.get_daily_summaries(start, end)
            if isinstance(raw, dict) and "data" not in raw and raw:
                raise ValueError("Unrecognized Garmin daily summary response")
            rows = entries(raw, "data")
            if any(row.get("includesWellnessData") for row in rows) and not any(
                v is not None for row in rows for v in wellness(row).values()
            ):
                raise ValueError("Unrecognized Garmin wellness fields")
        elif stream == "Readiness":
            rows = entries(c.get_training_readiness_range(start, end), "data")
        elif stream == "VO₂ max":
            rows = entries(c.get_max_metrics_range(start, end), "data", "maxMetrics")
        else:
            raise ValueError("Unknown stream")
        out = {}
        for row in rows:
            day = (
                row.get("calendarDate")
                or row.get("date")
                or obj(row.get("generic")).get("calendarDate")
                or obj(row.get("cycling")).get("calendarDate")
            )
            if not day:
                raise ValueError("Missing daily key")
            day = date.fromisoformat(day[:10]).isoformat()
            if not start <= day <= end:
                continue
            if stream == "Readiness":
                if row.get("inputContext") != "AFTER_WAKEUP_RESET":
                    continue
                values = {"readiness": number(row.get("score"))}
            elif stream == "VO₂ max":
                values = oxygen(row)
            else:
                values = wellness(row)
            out.setdefault(day, {}).update(
                {k: v for k, v in values.items() if v is not None}
            )
        return out, []
