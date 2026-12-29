import { useState } from "react";
import {
  Activity,
  RefreshCw,
  LogOut,
  ShieldCheck,
  Check,
  LockKeyhole,
  CloudOff,
  ChevronRight,
} from "lucide-react";
import { api, State, when } from "./model";
const names: Record<string, string> = {
  sleep: "Sleep score",
  duration: "Sleep duration",
  deep: "Deep sleep",
  light: "Light sleep",
  rem: "REM sleep",
  hrv: "Overnight HRV",
  baseLow: "HRV baseline low",
  baseHigh: "HRV baseline high",
  rhr: "Resting heart rate",
  high: "Body Battery high",
  low: "Body Battery low",
  charged: "Charge",
  drained: "Drain",
  stress: "Stress average",
  stress_rest: "Rest time",
  stress_low: "Low stress",
  stress_medium: "Medium stress",
  stress_high: "High stress",
  status: "Training status",
  acute: "Acute load",
  chronic: "Chronic load",
  optimalLow: "Optimal low",
  optimalHigh: "Optimal high",
  readiness: "Morning readiness",
  vo2: "Running VO₂ max",
  cycleVo2: "Cycling VO₂ max",
  activities: "Activities",
};

export function Brand() {
  return (
    <div className="brand">
      <div>
        <Activity size={25} strokeWidth={2.6} />
      </div>
      GS <span>Fitness</span>
    </div>
  );
}
export function LoginForm({
  demo,
  configured,
  setup,
  done,
}: {
  demo: boolean;
  configured: boolean;
  setup: boolean;
  done: () => void;
}) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const login = async (username: string, password: string, setup_code = "") => {
    setBusy(true);
    try {
      await api("login", { username, password, setup_code });
      done();
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <div className="signin">
        <Brand />
        <h1>
          {demo
            ? "Explore the dashboard"
            : configured
              ? "Welcome back"
              : "Set up your dashboard"}
        </h1>
        {demo ? (
          <>
            <p>
              Preview training and recovery trends with simulated data. This
              demo is separate from your Garmin account.
            </p>
            <button
              disabled={busy}
              className="primary"
              onClick={() => login("demo", "demo")}
            >
              Open demo <ChevronRight />
            </button>
          </>
        ) : !configured && !setup ? (
          <>
            <p>
              Create your personal account on the Docker host. Run this command
              in the deployment folder, then refresh.
            </p>
            <code>
              docker compose exec dashboard python -m app.manage account
            </code>
            <button className="primary" onClick={() => location.reload()}>
              Refresh
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (!configured && f.get("password") !== f.get("repeat")) {
                setMessage("The passwords must match.");
                return;
              }
              login(
                String(f.get("username")),
                String(f.get("password")),
                String(f.get("setup_code") || ""),
              );
            }}
          >
            {!configured && (
              <>
                <p>
                  Use your one-time setup code to create a private dashboard
                  login. Connect Garmin separately after signing in.
                </p>
                <label>
                  Setup code
                  <input name="setup_code" autoComplete="off" required />
                </label>
              </>
            )}
            <label>
              Username
              <input name="username" required autoComplete="username" />
            </label>
            <label>
              {configured ? "Password" : "Dashboard password (12+ characters)"}
              <input
                type="password"
                name="password"
                minLength={configured ? undefined : 12}
                autoComplete={configured ? "current-password" : "new-password"}
                required
              />
            </label>
            {!configured && (
              <label>
                Confirm dashboard password
                <input
                  type="password"
                  autoComplete="new-password"
                  name="repeat"
                  required
                />
              </label>
            )}
            <button disabled={busy} className="primary">
              <LockKeyhole />
              {busy ? "Signing in…" : configured ? "Sign in" : "Create account"}
            </button>
          </form>
        )}
        {message && <p role="alert">{message}</p>}
      </div>
    </div>
  );
}

export function Account({
  state: s,
  logout,
  refresh,
  sync,
}: {
  state: State;
  logout: () => void;
  refresh: () => void;
  sync: () => void;
}) {
  const [error, setError] = useState(""),
    [mfa, setMfa] = useState(false),
    [busy, setBusy] = useState(false);
  const connect = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const res = await api("connect", Object.fromEntries(f));
      setMfa(res.mfa);
      if (!res.mfa) refresh();
    } catch (e: any) {
      setError(e.message);
      setMfa(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="account">
      <div className="row">
        <div>
          <h3>{s.name}</h3>
          <p>Personal dashboard</p>
        </div>
        <button className="control" onClick={logout}>
          <LogOut /> Sign out
        </button>
      </div>
      <hr />
      <div className="row">
        <h3>Garmin Connect</h3>
        <span className="badge">
          {s.demo ? "Demo" : s.connected ? "Connected" : "Offline"}
        </span>
      </div>
      {s.demo ? (
        <p>
          Simulated readings in a separate database. Live sync and Garmin
          sign-in are disabled for this demo.
        </p>
      ) : (
        <>
          {s.fault && <p role="alert">{s.fault}</p>}
          {s.connected ? (
            <>
              <p>
                Hourly updates ·{" "}
                {s.last ? "Last run " + when(s.last) : "First sync pending"}
              </p>
              <button
                className="primary"
                disabled={
                  s.active.startsWith("Updating") ||
                  s.resume > Date.now() / 1000
                }
                onClick={sync}
              >
                <RefreshCw />
                Sync now
              </button>
            </>
          ) : (
            <>
              <p>
                Sign in through the unofficial Garmin connector. Your server
                stores the Garmin session separately from your dashboard
                account.
              </p>
              <form onSubmit={connect}>
                {mfa ? (
                  <label>
                    Garmin verification code
                    <input autoComplete="one-time-code" name="code" required />
                  </label>
                ) : (
                  <>
                    <label>
                      Garmin email
                      <input
                        type="email"
                        name="email"
                        required
                        autoComplete="username"
                      />
                    </label>
                    <label>
                      Garmin password
                      <input
                        type="password"
                        name="password"
                        required
                        autoComplete="current-password"
                      />
                    </label>
                  </>
                )}
                {error && <p role="alert">{error}</p>}
                <button disabled={busy} className="primary">
                  <ShieldCheck />
                  {busy
                    ? "Connecting…"
                    : mfa
                      ? "Verify code"
                      : "Connect Garmin"}
                </button>
              </form>
            </>
          )}
          {s.active && <p aria-live="polite">{s.active}</p>}
          {Object.entries(s.progress).map(([k, item]) => (
            <div className="progressRow" key={k}>
              <div className="inline">
                {item.error ? <CloudOff /> : <Check />}
                {k}
              </div>
              <div>
                {when(item.last_success)}
                <small>
                  {item.error
                    ? "Retry pending · " + item.error
                    : item.before_day
                      ? "Checked back to " + item.before_day
                      : "Recent data only"}
                </small>
              </div>
            </div>
          ))}
        </>
      )}
      <hr />
      <h3>Local data</h3>
      <p>
        {s.coverage.length
          ? "Dates and record counts by measurement."
          : "No cached readings yet. Connect Garmin to begin."}
      </p>
      {s.floor && (
        <p>
          History target · {s.floor} to {s.today}
        </p>
      )}
      <details>
        <summary>View coverage</summary>
        {Object.entries(names).map(([k, name]) => {
          const c = s.coverage.find((row) => row.name === k);
          return (
            <div className="row line" key={k}>
              <span>
                {name}
                {c ? " (" + c.total + ")" : ""}
              </span>
              <span>{c ? c.first + " – " + c.last : "No readings yet"}</span>
            </div>
          );
        })}
      </details>
    </div>
  );
}
