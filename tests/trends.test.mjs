import test from "node:test";
import assert from "node:assert/strict";
import {
  dateRange,
  days,
  shift,
  month,
  rolling,
  periodMean,
  weeklyIntensity,
} from "../src/model.ts";
test("intensity uses Monday boundaries, excludes unseen dates and keeps zero weeks", () => {
  const dates = days("2024-12-29", "2025-01-14");
  const data = {
    "2024-12-28": { intensity: 100 },
    "2024-12-29": { intensity: 0 },
    "2024-12-30": { intensity: 20 },
    "2025-01-05": { intensity: 40 },
    "2025-01-14": { intensity: 30 },
    "2025-01-15": { intensity: 100 },
  };
  const { weeks, mean } = weeklyIntensity(data, dates);
  assert.deepEqual(
    weeks.map((w) => [w.start, w.end, w.count, w.total]),
    [
      [0, 0, 1, 0],
      [1, 7, 2, 60],
      [8, 14, 0, 0],
      [15, 16, 1, 30],
    ],
  );
  assert.equal(mean, 30);
  assert.equal(weeklyIntensity({}, dates).mean, null);
});

test("rolling average includes history outside the graph and excludes gaps", () => {
  const dates = days("2025-01-01", "2025-01-11");
  const data = Object.fromEntries(dates.map((d, i) => [d, { sleep: 70 + i }]));
  const first = rolling(data, dates, "sleep", 7);
  assert.deepEqual(first, [70, 70.5, 71, 71.5, 72, 72.5, 73, 74, 75, 76, 77]);
  assert.deepEqual(rolling(data, dates.slice(8), "sleep", 7), [75, 76, 77]);
  delete data["2025-01-03"];
  assert.deepEqual(rolling(data, dates.slice(8), "sleep", 7), [75.5, 76, 77]);
});
test("sparse readings use calendar days, skip gaps and retain zeroes", () => {
  const dates = days("2025-01-01", "2025-01-07");
  const data = {
    "2024-12-31": { stress: 80 },
    "2025-01-01": { stress: 0, high: 85 },
    "2025-01-03": { stress: 20 },
    "2025-01-04": { stress: null },
    "2025-01-07": { stress: 10, low: 25 },
    "2025-01-08": { stress: 50 },
  };
  assert.deepEqual(rolling(data, dates, "stress", 3), [
    40,
    40,
    10,
    20,
    20,
    null,
    10,
  ]);
  assert.equal(periodMean(data, dates, "stress"), 10);
  assert.equal(periodMean(data, dates, "low"), 25);
  assert.equal(periodMean(data, dates, "high"), 85);
  assert.equal(periodMean(data, dates, "hrv"), null);
});
test("calendar years, YTD, custom and rolling year have distinct bounds", () => {
  const range = (p) =>
    dateRange(p, "2025-04-15", "2023-08-03", ["2025-01-02", "2025-01-04"]);
  assert.deepEqual(range("YTD"), ["2025-01-01", "2025-04-15"]);
  assert.deepEqual(range("2024"), ["2024-01-01", "2024-12-31"]);
  assert.deepEqual(range("1Y"), ["2024-04-16", "2025-04-15"]);
  assert.deepEqual(range("All"), ["2023-08-03", "2025-04-15"]);
  assert.deepEqual(range("custom"), ["2025-01-02", "2025-01-04"]);
  assert.deepEqual(dateRange("YTD", "2026-01-01", "2023-08-03", []), [
    "2026-01-01",
    "2026-01-01",
  ]);
});
test("date ranges preserve leap days and month boundaries", () => {
  assert.equal(month("2024-02-29", -12), "2023-02-28");
  assert.equal(shift("2024-03-01", -1), "2024-02-29");
  assert.equal(days("2024-01-01", "2024-12-31").length, 366);
});
