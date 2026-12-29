import { useEffect, useState } from "react";
import {
  Bike,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Footprints,
  Waves,
  Activity,
  CalendarDays,
} from "lucide-react";
import { api, fmt, days, month, shift, Workout, dateOf } from "./model";
function kind(w: Workout) {
  return /strength|weight/.test(w.sport)
    ? "lift"
    : /cycl|bik/.test(w.sport)
      ? "bike"
      : /swim/.test(w.sport)
        ? "swim"
        : /run|walk|hik/.test(w.sport)
          ? "run"
          : "sport";
}
const icons = {
  lift: Dumbbell,
  bike: Bike,
  swim: Waves,
  run: Footprints,
  sport: Activity,
};
function minutes(n: number) {
  if (!n) return "";
  const rounded = Math.round(n);
  return (
    (rounded >= 60 ? Math.floor(rounded / 60) + "h " : "") +
    (rounded % 60) +
    "m"
  );
}
function Summary({ w }: { w: Workout }) {
  const k = kind(w),
    Icon = icons[k],
    sec = Math.round((w.minutes * 60) / w.km);
  const stats = [
    minutes(w.minutes),
    w.km > 0 && w.km.toFixed(2) + " km",
    k === "run" &&
      w.km > 0 &&
      w.minutes > 0 &&
      Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0") + " /km",
    w.hr > 0 && w.hr + " bpm",
    w.sets > 0 && w.sets + " sets",
    w.reps > 0 && w.reps + " reps",
    w.volume > 0 && w.volume.toLocaleString() + " kg",
    w.calories > 0 && w.calories + " kcal",
  ].filter(Boolean);
  return (
    <div className={"summary " + k}>
      <Icon />
      <div>
        <strong>{w.name}</strong>
        <p>
          {w.time} · {w.sport.replaceAll("_", " ")}
        </p>
        <div className="stats">
          {stats.map((v) => (
            <span key={String(v)}>{v}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
export function Calendar({
  today,
  revision,
}: {
  today: string;
  revision: number;
}) {
  const [day, setDay] = useState(today),
    [events, set] = useState<Workout[]>([]),
    [error, setError] = useState("");
  const start = day.slice(0, 7) + "-01",
    first = shift(start, -((dateOf(start).getUTCDay() + 6) % 7)),
    next = month(start, 1);
  const cells = days(
    first,
    shift(next, ((7 - ((dateOf(next).getUTCDay() + 6) % 7)) % 7) - 1),
  );
  useEffect(() => {
    let alive = true;
    setError("");
    api("activities?start=" + first + "&end=" + cells.at(-1))
      .then((r) => {
        if (alive) set(r);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [first, revision]);
  const rows = events.filter((w) => w.date === day);
  const current = events.filter((w) => w.date >= start && w.date < next);
  return (
    <>
      <div className="toolbar">
        <div className="inline">
          <h1>Calendar</h1>
          <span className="count">{current.length} activities</span>
        </div>
        <div className="inline">
          <button className="control" onClick={() => setDay(today)}>
            Today
          </button>
          <button
            className="control"
            aria-label="Previous month"
            onClick={() => setDay(month(start, -1))}
          >
            <ChevronLeft />
          </button>
          <label className="monthInput">
            {fmt(start, { month: "long", year: "numeric" })}
            <input
              aria-label="Choose month"
              type="month"
              min="1900-01"
              max="9998-12"
              value={start.slice(0, 7)}
              onChange={(e) => {
                if (e.target.value && e.target.validity.valid)
                  setDay(e.target.value + "-01");
              }}
            />
          </label>
          <button
            className="control"
            aria-label="Next month"
            onClick={() => setDay(month(start, 1))}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="calendar">
        <div className="month">
          <div className="week">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((n) => (
              <b key={n}>{n}</b>
            ))}
          </div>
          <div className="week">
            {cells.map((d) => {
              const ws = events.filter((w) => w.date === d);
              return (
                <button
                  aria-pressed={day === d}
                  key={d}
                  className={
                    "day" +
                    (d === day ? " picked" : "") +
                    (d === today ? " today" : "") +
                    (d < start || d >= next ? " outside" : "")
                  }
                  onClick={() => setDay(d)}
                  aria-label={fmt(d) + ", " + ws.length + " activities"}
                >
                  <span>{Number(d.slice(8))}</span>
                  <div>
                    {ws.slice(0, 2).map((w) => {
                      const k = kind(w),
                        Icon = icons[k];
                      return (
                        <div key={w.id} className={"chip " + k}>
                          <Icon size={13} />
                          <span>
                            {w.km > 0
                              ? w.km.toFixed(1) + " km"
                              : minutes(w.minutes) || w.name}
                          </span>
                        </div>
                      );
                    })}
                    {ws.length > 2 && <small>+{ws.length - 2}</small>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
        <aside className="paper">
          <h2>
            {fmt(day, { weekday: "short", month: "short", day: "numeric" })}
          </h2>
          <p>
            {rows.length} completed{" "}
            {rows.length === 1 ? "activity" : "activities"}
          </p>
          {rows.length ? (
            rows.map((w) => <Summary key={w.id} w={w} />)
          ) : (
            <div className="noData">
              <CalendarDays />
              No activities recorded
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
