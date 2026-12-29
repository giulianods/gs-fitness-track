import React, { useState, useEffect, useRef, useMemo } from "react";
import { createRoot } from "react-dom/client";
import {
  LayoutGrid,
  Columns2,
  CalendarDays,
  ChartNoAxesCombined,
  RefreshCw,
  Settings2,
  X,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Check,
  SlidersHorizontal,
  CloudOff,
  ArrowUpRight,
  Radio,
} from "lucide-react";
import "@fontsource-variable/inter";
import "./style.css";
import {
  api,
  Data,
  dateRange,
  days,
  defaults,
  find,
  fmt,
  metrics,
  month,
  Prefs,
  shift,
  State,
  when,
} from "./model";
import { Period, Trend } from "./Trend";
import { Account, Brand, LoginForm } from "./Account";
import { Calendar } from "./Calendar";

function Dialog({
  title,
  close,
  children,
  large = false,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
  large?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={large ? "large" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialogbody">
        <div className="row">
          <h2>{title}</h2>
          <button className="plain" aria-label="Close dialog" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

const pages = [
  ["Overview", LayoutGrid],
  ["Compare", ChartNoAxesCombined],
  ["Calendar", CalendarDays],
] as const;
function Dashboard({ exit }: { exit: () => void }) {
  const [preferredColumns, setColumns] = useState(() => {
    const saved = localStorage.getItem("gs-chart-columns");
    return ["1", "2", "3"].includes(saved || "") ? Number(saved) : 2;
  });
  const [largeScreen, setLargeScreen] = useState(
    () => window.matchMedia("(min-width:1200px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(min-width:1200px)");
    const resize = () => setLargeScreen(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const columns = Math.min(largeScreen ? 3 : 2, preferredColumns);
  const [state, setState] = useState<State>(),
    [page, setPage] = useState(0),
    [popup, setPopup] = useState(""),
    [error, setError] = useState("");
  const [prefs, setPrefs] = useState<Prefs>(defaults),
    [period, setPeriod] = useState("1Y"),
    [custom, setCustom] = useState(["", ""]);
  const [data, setData] = useState<Data>({}),
    [revision, bump] = useState(0),
    [selected, select] = useState(""),
    [loading, setLoading] = useState(true);
  const init = useRef(false),
    signature = useRef(""),
    queue = useRef(Promise.resolve());
  async function refresh() {
    try {
      const s: State = await api("state");
      if (!init.current) {
        init.current = true;
        if (s.prefs)
          setPrefs({ ...s.prefs, compare: s.prefs.compare.filter(find) });
      }
      setState(s);
      const sig = JSON.stringify(s.progress);
      if (signature.current !== sig) {
        signature.current = sig;
        bump((n) => n + 1);
      }
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  useEffect(() => {
    const t = setInterval(refresh, state?.active ? 8000 : 45000);
    return () => clearInterval(t);
  }, [!!state?.active]);
  function save(p: Prefs) {
    setPrefs(p);
    queue.current = queue.current.then(async () => {
      try {
        await api("preferences", p, "PUT");
      } catch {
        setError("Preferences could not be saved. Check your connection.");
      }
    });
  }
  async function sync() {
    try {
      await api("sync", {});
      await refresh();
    } catch (e: any) {
      setError(e.message);
    }
  }
  const today = state?.today || "2025-01-01";
  const oldest =
    state?.coverage
      .map((c) => c.first)
      .filter((d) => d && d <= today)
      .sort()[0] || shift(month(today, -12), 1);
  const [start, end] = dateRange(period, today, oldest, custom);
  const year = Number(today.slice(0, 4));
  const selectedYear = Number(end.slice(0, 4));
  const selectYear = (y: number) => setPeriod(y === year ? "YTD" : String(y));
  const previousYears = Array.from(
    { length: year - Number(oldest.slice(0, 4)) },
    (_, i) => String(year - i - 1),
  );
  const dates = useMemo(() => days(start, end), [start, end]);
  useEffect(() => {
    if (!state || page === 2) return;
    let alive = true;
    api("readings?start=" + shift(start, -364) + "&end=" + end)
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [start, end, revision, !!state, page === 2]);
  useEffect(() => {
    select("");
  }, [period, page, start, end]);
  if (!state)
    return (
      <div className="loader">
        {error || "Opening dashboard…"}
        {error && <button onClick={refresh}>Retry</button>}
      </div>
    );
  const s = state;
  const go = (i: number) => {
    setPage(i);
    window.scrollTo(0, 0);
  };
  const close = () => setPopup("");
  const expanded = popup.startsWith("metric:")
    ? find(popup.slice(7))
    : undefined;
  const range = fmt(start) + " – " + fmt(end);
  const common = { data, dates, prefs, save };
  const group = (a: number, b?: number) => (
    <div className={"grid columns-" + columns}>
      {metrics.slice(a, b).map((m) => (
        <Trend
          key={m.id}
          metric={m}
          {...common}
          expand={() => setPopup("metric:" + m.id)}
        />
      ))}
    </div>
  );
  const compare = prefs.compare.length ? prefs.compare : defaults.compare;
  const toggle = (id: string) =>
    save({
      ...prefs,
      compare: compare.includes(id)
        ? compare.filter((k) => k !== id)
        : [...compare, id],
    });
  return (
    <>
      <header className="top">
        <div className="shell bar">
          <Brand />
          <nav>
            {pages.map(([name, Icon], i) => (
              <button
                key={name}
                onClick={() => go(i)}
                aria-current={page === i ? "page" : undefined}
              >
                <Icon />
                {name}
              </button>
            ))}
          </nav>
          <div className="right">
            <button
              className="syncLabel"
              onClick={() => setPopup("account")}
              title="Account and sync"
            >
              <i
                className={
                  s.demo ? "demo" : s.fault || !s.connected ? "off" : ""
                }
              />
              {s.demo
                ? "Demo data"
                : s.active
                  ? "Syncing…"
                  : s.fault
                    ? "Check sync"
                    : s.connected
                      ? "Garmin connected"
                      : "Connect Garmin"}
            </button>
            {!s.demo && s.connected && (
              <button
                className="syncNow"
                onClick={sync}
                aria-label="Sync now"
                disabled={
                  s.active.startsWith("Updating") ||
                  s.resume > Date.now() / 1000
                }
                title={"Sync now · last run " + when(s.last)}
              >
                <RefreshCw className={s.active ? "spin" : ""} />
              </button>
            )}
            <button
              className="profile"
              aria-label="Account and sync settings"
              onClick={() => setPopup("account")}
            >
              {s.name[0].toUpperCase()}
            </button>
          </div>
        </div>
      </header>
      <main className="shell">
        {error && (
          <div className="notice" role="alert">
            {error}
            <button onClick={() => setError("")}>
              <X />
            </button>
          </div>
        )}
        {!s.demo &&
          (s.fault || Object.values(s.progress).some((p) => p.error)) && (
            <button className="notice" onClick={() => setPopup("account")}>
              <CloudOff />
              {s.fault || "Some updates are pending. View sync details."}
              <ArrowUpRight />
            </button>
          )}
        {page === 2 ? (
          <Calendar today={today} revision={revision} />
        ) : (
          <>
            <div className="toolbar">
              <div>
                <h1>{page ? "Compare metrics" : "Training overview"}</h1>
                <div className="yearNav">
                  <button
                    className="plain"
                    aria-label="Previous year"
                    title="Previous year"
                    disabled={selectedYear <= Number(oldest.slice(0, 4))}
                    onClick={() => selectYear(selectedYear - 1)}
                  >
                    <ChevronLeft />
                  </button>
                  <button className="range" onClick={() => setPopup("dates")}>
                    <CalendarDays />
                    {range}
                    <ChevronDown />
                  </button>
                  <button
                    className="plain"
                    aria-label="Next year"
                    title="Next year"
                    disabled={selectedYear >= year}
                    onClick={() => selectYear(selectedYear + 1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              </div>
              <div className="tools">
                {page === 0 && (
                  <label className="control layoutChoice">
                    <Columns2 />
                    {columns} {columns === 1 ? "column" : "columns"}
                    <ChevronDown />
                    <select
                      aria-label="Chart columns"
                      value={columns}
                      onChange={(e) => {
                        setColumns(Number(e.target.value));
                        localStorage.setItem(
                          "gs-chart-columns",
                          e.target.value,
                        );
                      }}
                    >
                      <option value="1">1 column</option>
                      <option value="2">2 columns</option>
                      {largeScreen && <option value="3">3 columns</option>}
                    </select>
                  </label>
                )}
                <div className="segments">
                  {["1M", "3M", "6M", "1Y", "YTD", "All"].map((k) => (
                    <button
                      key={k}
                      aria-pressed={period === k}
                      onClick={() => setPeriod(k)}
                    >
                      {k}
                    </button>
                  ))}
                </div>
                <button className="control" onClick={() => setPopup("period")}>
                  <Settings2 />
                  {prefs.period}d average
                  <ChevronDown />
                </button>
                {page === 1 && (
                  <button
                    className="primary"
                    onClick={() => setPopup("choose")}
                  >
                    <SlidersHorizontal />
                    Metrics
                  </button>
                )}
              </div>
            </div>
            {!s.demo && !s.connected && !s.coverage.length ? (
              <div className="empty paper">
                <Radio />
                <h2>Bring your training history into view</h2>
                <p>
                  Connect Garmin to import your latest year first. Older
                  activities and readings will follow in the background.
                </p>
                <button className="primary" onClick={() => setPopup("account")}>
                  Connect Garmin
                  <ArrowUpRight />
                </button>
              </div>
            ) : loading ? (
              <div className="loader">Loading readings…</div>
            ) : page === 0 ? (
              <>
                {group(0, 6)}
                <div className="section">
                  <h2>Recovery &amp; performance</h2>
                  <button className="textbtn" onClick={() => go(1)}>
                    Compare metrics <ArrowUpRight />
                  </button>
                </div>
                {group(6)}
              </>
            ) : (
              <div className="comparison">
                {compare.map((id) => (
                  <Trend
                    key={id}
                    {...common}
                    wide
                    metric={find(id)}
                    selected={selected}
                    onSelect={select}
                    remove={compare.length > 1 ? () => toggle(id) : undefined}
                  />
                ))}
                <button className="control" onClick={() => setPopup("choose")}>
                  <Plus />
                  Add a metric
                </button>
              </div>
            )}
          </>
        )}
      </main>
      {popup === "account" && (
        <Dialog title="Account & sync" close={close}>
          <Account
            state={s}
            refresh={refresh}
            sync={sync}
            logout={async () => {
              try {
                await api("logout", {});
                exit();
              } catch {
                setError("Could not sign out. Retry.");
                close();
              }
            }}
          />
        </Dialog>
      )}
      {popup === "choose" && (
        <Dialog title="Compare metrics" close={close}>
          <p>Choose the charts to align by date.</p>
          <div className="choices">
            {metrics.map((m) => (
              <button
                className={compare.includes(m.id) ? "chosen" : ""}
                aria-pressed={compare.includes(m.id)}
                disabled={compare.includes(m.id) && compare.length === 1}
                key={m.id}
                onClick={() => toggle(m.id)}
              >
                <m.icon />
                {m.name}
                {compare.includes(m.id) && <Check />}
              </button>
            ))}
          </div>
          <button className="primary full" onClick={close}>
            Show {compare.length} charts
          </button>
        </Dialog>
      )}
      {popup === "period" && (
        <Dialog title="Moving average" close={close}>
          <p>
            Set the default window for all numerical charts. Each average uses
            the available readings in the trailing window. Missing days are
            skipped.
          </p>
          <Period
            value={prefs.period}
            onChange={(period) => {
              save({ ...prefs, period });
              close();
            }}
          />
          {Object.keys(prefs.overrides).length > 0 && (
            <>
              <hr />
              <h3>Chart overrides</h3>
              {Object.entries(prefs.overrides).map(([id, n]) => (
                <div key={id} className="row line">
                  {find(id)?.name} · {n}d
                  <button
                    className="textbtn"
                    onClick={() => {
                      const overrides = { ...prefs.overrides };
                      delete overrides[id];
                      save({ ...prefs, overrides });
                    }}
                  >
                    Reset
                  </button>
                </div>
              ))}
            </>
          )}
        </Dialog>
      )}
      {popup === "dates" && (
        <Dialog title="Date range" close={close}>
          <h3>Calendar years</h3>
          <div className="yearChoices">
            {["YTD", ...previousYears].map((key) => (
              <button
                key={key}
                aria-pressed={period === key}
                className={period === key ? "chosen" : ""}
                onClick={() => {
                  setPeriod(key);
                  close();
                }}
              >
                {key === "YTD" ? year + " YTD" : key}
              </button>
            ))}
          </div>
          <hr />
          <h3>Custom range</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              setCustom([String(f.get("start")), String(f.get("end"))]);
              setPeriod("custom");
              close();
            }}
          >
            <label>
              From
              <input
                type="date"
                name="start"
                min="1990-01-01"
                max={today}
                defaultValue={start}
                onChange={(e) => {
                  const el = e.target.form!.elements.namedItem(
                    "end",
                  ) as HTMLInputElement;
                  el.min = e.target.value;
                }}
                required
              />
            </label>
            <label>
              Through
              <input
                type="date"
                name="end"
                min={start}
                max={today}
                defaultValue={end}
                required
              />
            </label>
            <button className="primary">Apply range</button>
          </form>
        </Dialog>
      )}
      {expanded && (
        <Dialog large title={range} close={close}>
          <Trend {...common} wide metric={expanded} />
        </Dialog>
      )}
    </>
  );
}
function App() {
  const [session, set] = useState<{
    authenticated: boolean;
    demo: boolean;
    configured: boolean;
    setup: boolean;
  }>();
  const [failed, fail] = useState(false);
  const check = () =>
    api("session")
      .then(set)
      .catch(() => fail(true));
  useEffect(() => {
    check();
    window.addEventListener("signedout", check);
    return () => window.removeEventListener("signedout", check);
  }, []);
  if (failed)
    return (
      <div className="loader">
        Could not reach the server.
        <button onClick={() => location.reload()}>Retry</button>
      </div>
    );
  if (!session) return null;
  return session.authenticated ? (
    <Dashboard exit={check} />
  ) : (
    <LoginForm {...session} done={check} />
  );
}
createRoot(document.getElementById("root")!).render(<App />);
