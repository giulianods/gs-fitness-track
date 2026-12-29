"""Reproducible sample account, isolated from the real database."""

import math
import random
from datetime import timedelta

from .sync import today


def seed(db):
    last = today(db)
    seed_key = "intensity-" + str(last)
    if db.get("seed") == seed_key:
        return
    rng = random.Random(44)
    rows = {}
    acts = []
    for i in range(840):
        day = last - timedelta(days=839 - i)
        d = day.isoformat()
        wave = (
            math.sin(i / 44)
            + 0.65 * math.cos(i / 17)
            + 0.45 * math.sin(i / 6)
            - 1.4 * math.exp(-(((i - 749) / 17) ** 2))
        )

        def val(mean, weight, noise):
            return round(mean + wave * weight + rng.uniform(-noise, noise))

        s = max(44, min(99, val(79, 5, 12)))
        h = val(58, 7, 9)
        low = max(5, val(20, 5, 12))
        high = min(100, max(50, val(82, 6, 12)))
        dur = val(437, 21, 54) / 60
        deep = dur * rng.uniform(0.13, 0.25)
        rem = dur * rng.uniform(0.16, 0.3)
        load = round(615 + 65 * math.sin(i / 19))
        rows[d] = dict(
            sleep=s,
            hrv=h,
            baseLow=val(48, 2, 1),
            baseHigh=val(68, 2, 1),
            rhr=val(52, -2.8, 4),
            stress=val(31, -4, 9),
            intensity=max(0, round(32 + 16 * wave + 25 * math.sin(i * 2.3))),
            high=high,
            low=low,
            charged=high - low + 9,
            drained=high - low + val(8, 0, 6),
            duration=dur,
            deep=deep,
            rem=rem,
            light=dur - deep - rem,
            stress_rest=val(600, 15, 60),
            stress_low=val(340, -15, 90),
            stress_medium=val(170, -15, 39),
            stress_high=val(55, -7, 15),
            status=[
                "Maintaining",
                "Productive",
                "Recovery",
                "Productive",
                "Peaking",
                "Maintaining",
                "Strained",
                "Recovery",
                "Productive",
            ][int(i / 17) % 9],
            acute=val(load, -55, 56),
            chronic=load,
            optimalLow=load - 95,
            optimalHigh=load + 130,
            readiness=min(99, max(1, val(69, 11, 14))),
            vo2=round(44 + i / 114 + 1.3 * math.sin(i / 38), 1),
            cycleVo2=round(42 + i / 128 + math.sin(i / 26), 1),
        )
        if i % 7 not in (0, 4):
            for j in range(2 if i % 12 == 1 else 1):
                sport = [
                    "running",
                    "strength_training",
                    "cycling",
                    "running",
                    "walking",
                ][(i + j) % 5]
                mins = val(47, 2, 20)
                strength = sport == "strength_training"
                acts.append(
                    dict(
                        id=f"demo-{d}-{j}",
                        date=d,
                        time="18:15" if j else "07:30",
                        sport=sport,
                        name={
                            "running": "Morning run",
                            "strength_training": "Full body strength",
                            "cycling": "Road cycling",
                            "walking": "Evening walk",
                        }[sport],
                        km=None
                        if strength
                        else round(
                            mins
                            * {"cycling": 0.42, "running": 0.18, "walking": 0.085}[
                                sport
                            ],
                            2,
                        ),
                        hr=val(133, 0, 20),
                        minutes=mins,
                        calories=mins * 7,
                        sets=18 if strength else None,
                        reps=142 if strength else None,
                        volume=4350 if strength else None,
                    )
                )
    rows[str(last)].update(
        sleep=86, hrv=64, rhr=49, high=92, low=28, stress=24, status="Productive"
    )
    db.commit("demo", "Sample data", rows, acts, min(rows))
    db.put("seed", seed_key)
