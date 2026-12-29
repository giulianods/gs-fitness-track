import {
  Moon,
  HeartPulse,
  Heart,
  BatteryCharging,
  Brain,
  ChartNoAxesCombined,
  Timer,
  Bike,
  Activity,
  Zap,
  ChartColumn,
  Footprints,
  Gauge,
  Flame,
} from "lucide-react";

export type Row = Record<string, number | string>;
export type Data = Record<string, Row>;
export type Prefs = {
  period: number;
  overrides: Record<string, number>;
  compare: string[];
};
export type State = {
  resume: number;
  name: string;
  demo: boolean;
  today: string;
  connected: boolean;
  last: number | null;
  fault: string | null;
  active: string;
  progress: Record<
    string,
    { last_success: number; before_day: string; error: string | null }
  >;
  coverage: { name: string; first: string; last: string; total: number }[];
  floor: string;
  prefs: Prefs | null;
};
export type Workout = {
  id: string;
  name: string;
  date: string;
  time: string;
  minutes: number;
  km: number;
  hr: number;
  calories: number;
  sets: number;
  reps: number;
  volume: number;
  sport: string;
};
export const defaults: Prefs = {
  period: 7,
  overrides: {},
  compare: ["sleep", "hrv", "acute"],
};
export const colors: Record<string, string> = {
  sleep: "#6557d8",
  hrv: "#008d82",
  rhr: "#e05260",
  high: "#0f91bc",
  low: "#4271c5",
  stress: "#db791e",
  status: "#328968",
  duration: "#645cd1",
  deep: "#5044bb",
  light: "#9994df",
  rem: "#ab63b8",
  charged: "#138570",
  drained: "#e27e42",
  stress_rest: "#4c8fbb",
  stress_low: "#e6ab4e",
  stress_medium: "#df8236",
  stress_high: "#ce5252",
  acute: "#326ccc",
  chronic: "#59899b",
  readiness: "#16896a",
  vo2: "#6063c8",
  cycleVo2: "#1668a9",
  intensity: "#d76226",
};
export type Metric = {
  id: string;
  name: string;
  unit: string;
  icon: typeof Moon;
  keys: string[];
  band?: string[];
  labels?: string[];
  places?: number;
};
const metric = (
  id: string,
  name: string,
  unit: string,
  icon: typeof Moon,
  opts: Partial<Metric> = {},
): Metric => ({ id, name, unit, icon, keys: [id], ...opts });
export const metrics: Metric[] = [
  metric("sleep", "Sleep score", "/ 100", Moon),
  metric("hrv", "Heart rate variability", "ms", HeartPulse, {
    band: ["baseLow", "baseHigh"],
  }),
  metric("rhr", "Resting heart rate", "bpm", Heart),
  metric("high", "Body Battery", "", BatteryCharging, {
    keys: ["low", "high"],
    labels: ["Low", "High"],
  }),
  metric("stress", "Stress", "/ 100", Brain),
  metric("status", "Training status", "", Activity),
  metric("intensity", "Weekly intensity minutes", "min", Flame),
  metric("duration", "Sleep duration", "h", Timer, { places: 1 }),
  metric("deep", "Sleep stages", "h", Moon, {
    keys: ["deep", "light", "rem"],
    labels: ["Deep", "Light", "REM"],
    places: 1,
  }),
  metric("charged", "Body Battery change", "pts", Zap, {
    keys: ["charged", "drained"],
    labels: ["Charged", "Drained"],
  }),
  metric("stress_rest", "Time by stress level", "min", ChartColumn, {
    keys: ["stress_rest", "stress_low", "stress_medium", "stress_high"],
    labels: ["Rest", "Low", "Medium", "High"],
  }),
  metric("acute", "Training load", "", ChartNoAxesCombined, {
    keys: ["acute", "chronic"],
    labels: ["Acute", "Chronic"],
    band: ["optimalLow", "optimalHigh"],
  }),
  metric("readiness", "Training Readiness", "/ 100", Gauge),
  metric("vo2", "Running VO₂ max", "ml/kg/min", Footprints, { places: 1 }),
  metric("cycleVo2", "Cycling VO₂ max", "ml/kg/min", Bike, { places: 1 }),
];
export const find = (id: string) => metrics.find((m) => m.id === id)!;
export const statusPalette: Record<string, string> = {
  Productive: "#169776",
  Maintaining: "#4680cf",
  Recovery: "#77b7de",
  Peaking: "#935dcc",
  Strained: "#e7993b",
  Overreaching: "#d35250",
  Unproductive: "#d67b35",
  Detraining: "#a5adba",
};
export function statusColor(label: string) {
  return (
    statusPalette[
      Object.keys(statusPalette).find((k) =>
        label.toLowerCase().startsWith(k.toLowerCase()),
      ) || ""
    ] || "#81909c"
  );
}
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const dateOf = (d: string) => new Date(d + "T00:00:00Z");
export const shift = (d: string, n: number) =>
  iso(new Date(+dateOf(d) + n * 86400000));
export function month(d: string, n: number) {
  const x = dateOf(d),
    day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + n);
  x.setUTCDate(
    Math.min(
      day,
      new Date(
        Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0),
      ).getUTCDate(),
    ),
  );
  return iso(x);
}
export function days(a: string, b: string) {
  return Array.from(
    {
      length: Math.max(0, Math.round((+dateOf(b) - +dateOf(a)) / 86400000) + 1),
    },
    (_, i) => shift(a, i),
  );
}
export function dateRange(
  period: string,
  today: string,
  oldest: string,
  custom: string[],
) {
  if (period === "custom") return custom;
  if (period === "All") return [oldest, today];
  if (period === "YTD") return [today.slice(0, 4) + "-01-01", today];
  if (/^\d{4}$/.test(period)) return [period + "-01-01", period + "-12-31"];
  const months = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12 }[period] || 12;
  return [shift(month(today, -months), 1), today];
}
export const fmt = (
  d: string,
  opts: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
  },
) => dateOf(d).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
export const when = (stamp: number | null) =>
  stamp
    ? new Date(stamp * 1000).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Never";
const isReading = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
export function periodMean(data: Data, dates: string[], key: string) {
  let total = 0,
    count = 0;
  for (const date of dates) {
    const value = data[date]?.[key];
    if (isReading(value)) {
      total += value;
      count++;
    }
  }
  return count ? total / count : null;
}
export function weeklyIntensity(data: Data, dates: string[]) {
  const weeks: { start: number; end: number; count: number; total: number }[] =
    [];
  dates.forEach((date, index) => {
    if (!index || dateOf(date).getUTCDay() === 1)
      weeks.push({ start: index, end: index, count: 0, total: 0 });
    const week = weeks[weeks.length - 1];
    week.end = index;
    const minutes = data[date]?.intensity;
    if (isReading(minutes)) {
      week.count++;
      week.total += minutes;
    }
  });
  const recorded = weeks.filter((w) => w.count > 0);
  const mean = recorded.length
    ? recorded.reduce((sum, w) => sum + w.total, 0) / recorded.length
    : null;
  return { weeks, mean };
}
export function rolling(data: Data, dates: string[], key: string, n: number) {
  const values: (number | null)[] = [];
  let total = 0,
    count = 0;
  if (!dates.length) return [];
  for (let i = 1 - n; i < dates.length; i++) {
    const v = data[i < 0 ? shift(dates[0], i) : dates[i]]?.[key];
    if (isReading(v)) {
      total += v;
      count++;
    }
    if (i < 0) continue;
    values.push(count ? Math.round((total / count) * 100) / 100 : null);
    const prev = i - n + 1,
      old = data[prev < 0 ? shift(dates[0], prev) : dates[prev]]?.[key];
    if (isReading(old)) {
      total -= old;
      count--;
      if (!count) total = 0;
    }
  }
  return values;
}
export async function api(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
) {
  const r = await fetch("/api/" + path, {
    method,
    headers: { "X-GS-Request": "1", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 && path !== "login")
    window.dispatchEvent(new Event("signedout"));
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(d.detail || "Request failed. Please retry.");
  return d;
}
