# GS Fitness

GS Fitness is a self-hosted dashboard for one athlete. Review a year of training and recovery at a glance, compare metrics on the same dates, and browse completed aerobic and strength workouts in a calendar.

The React dashboard reads from a FastAPI server backed by SQLite. Only the server connects to Garmin. The charts, fonts and other assets are bundled locally. Previously synced data stays available when Garmin is offline.

![GS Fitness overview showing sleep score, HRV, resting heart rate and Body Battery with synthetic demo readings](docs/overview.png)

## Try it with sample data

Use Git and Docker with Compose v2 or newer. These commands run in a Linux shell. The demo has its own volumes and works without a Garmin account.

```sh
git clone https://github.com/giulianods/gs-fitness-track.git
cd gs-fitness-track
DEMO_MODE=1 COOKIE_SECURE=0 PORT=18742 docker compose -p gs-fitness-preview up -d --build --wait
```

Visit [the local demo](http://127.0.0.1:18742) on the Docker host and choose **Open demo**. Stop it with `docker compose -p gs-fitness-preview down`.

## Linux installation

For a personal dashboard, clone the repository as shown above and run the following in the project directory on a Linux Docker host. The demo is optional. Keep the same Compose project name when upgrading so the named volumes stay attached.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose exec dashboard python -m app.manage setup-code
```

Open the dashboard through the private HTTPS address configured below. Enter the setup code and choose a dashboard username and a unique password of at least 12 characters. The code works once and expires in 24 hours. Generate a new one with the same command if necessary. Alternatively, `docker compose exec dashboard python -m app.manage account` creates or resets the dashboard login in the terminal and invalidates existing dashboard sessions.

### Restrict access to your LAN and VPN

The default configuration listens only on the Docker host's loopback address, port 8080. Place an HTTPS reverse proxy on the same host. Route a private hostname to a private interface reachable from the LAN and VPN, allow those networks only in the host firewall and leave public forwarding disabled. The VPN itself is managed outside this application.

For example, a host running [Caddy](https://caddyserver.com/docs/caddyfile/directives/bind) can use the following site. Replace the hostname and address with your private DNS name and the server's actual private IP. Configure VPN routing to reach it. If using a local CA, trust its root certificate on your own devices before signing in.

```caddyfile
fitness.home.arpa {
    bind 192.168.1.25
    tls internal
    reverse_proxy 127.0.0.1:8080
}
```

Keep `COOKIE_SECURE=1` for HTTPS. Only set it to 0 for HTTP on loopback on a trusted workstation. Use a dedicated hostname, avoid logging request bodies or cookies, and treat Docker administrator access as access to private data. Test a signed-out browser on the LAN and VPN. Both should require sign-in. From outside those networks with the VPN disabled, the address should be unreachable.

## Connect Garmin

After signing in, use **Connect Garmin** on the overview or open your account in the upper right. Enter the Garmin email and password directly in that form. Supply the verification code there if Garmin requests it. Keep credentials out of configuration files, console output and support messages.

The unofficial [python-garminconnect](https://github.com/cyberjunky/python-garminconnect) integration uses Garmin's web services. Access, rate limits and data formats may change. The server stores a reusable session in the private `session` volume. The Garmin password is used during sign-in and is not saved by this app. A cache is bound to the first Garmin account it imports. If the session expires, sign back into the same Garmin account. Signing out of the dashboard ends that browser session and leaves background imports running.

**First import.** The server checks recent dates and samples dates one and two years back when available. It then imports the latest year before earlier periods. Daily endpoints can take thousands of calls. Imports run independently of the browser and persist a checkpoint for each stream. A missing day does not end an import. A rate limit pauses updates for an hour. Other failed batches are kept for retry. The application stores normalized readings and activity summaries, without raw routes, GPS tracks or FIT archives.

**History boundary.** The app uses the earlier of the account creation date and oldest activity when both are available. If account metadata is missing it uses 2007-01-01 as a fallback and checks for earlier activities. Set `HISTORY_START=YYYY-MM-DD` to override the boundary, for example if your known history starts earlier. Recreate the service after editing the configuration. Existing records stay in the database. Set `TZ` to your IANA time zone for the fallback clock. A usable time zone from Garmin takes precedence.

**Ongoing updates.** A single worker handles hourly sync and **Sync now**. Recent refreshes cover today and yesterday for daily calls and up to 14 days for bulk calls. The worker also queues dates missed during downtime. If you edit older Garmin history, the incremental refresh may not revisit those dates. This viewer retains previously imported records when Garmin stops returning them.

**Verify the real account.** In **Account & sync**, expand **View coverage** for first and last dates and record counts. Check one run, one strength workout and a day with both against Garmin. Inspect a recent week, an older week and dates just inside the one-year window. Check sleep and HRV against wake dates and review any missing fields before relying on them. The command below outputs only field names, dates and counts for recorded data.

```sh
docker compose exec dashboard python -m app.manage coverage
```

## Using the dashboard

- **Overview** opens on the trailing year. Choose one, two or three columns depending on screen width. The default is two on desktop and one on phones. The browser remembers the layout. Select **YTD** for January 1 through today. Open the date label to choose a previous calendar year back to the earliest cached year or enter a custom range. Expand a chart for a closer look. Each chart's date indicates the last available reading in the selected range until you inspect a particular date.
- **Sleep score** uses one bar per recorded day on a 0–100 scale with a moving average line. Resting heart rate uses the resting value reported by Garmin. Days without a resting value remain blank.
- **Year arrows** beside the date range step between calendar years. The current year runs through today. The **1Y** button restores the trailing year.
- **Compare** aligns selected metrics by calendar date. The crosshair starts on the latest reading. Hover, touch or use the arrow keys to inspect values. Press Escape to return to the latest reading. The calendar remains independent.
- **Moving averages** start at seven days. Pick a global window from 2 to 365 days or override it per chart. Each point averages available readings within that many trailing calendar days, including days before the visible range. Missing readings are skipped and zeroes count. Lines connect across empty windows, which have no calculated value. Use the legend to toggle daily readings and moving averages.
- **Period avg** is the large number above each daily chart. It averages available daily readings within the selected dates for each numerical series independently and stays fixed when inspecting dates. Body Battery bars span the daily low and high, with separate averages for each. Running and cycling VO₂ max lines join recorded measurements. Selecting a gap still shows a dash for the missing measurement.
- **Weekly intensity minutes** sums [Garmin intensity minutes](https://www8.garmin.com/manuals/webhelp/GUID-8C2C402F-55AC-431F-9CF2-1442B89CE149/EN-US/GUID-63522E07-AD5E-4D2D-B680-3129A2300238.html) from Monday through Sunday. Each vigorous minute counts twice. Only dates inside the selection are counted. The weekly average includes all displayed bars, including lighter partial weeks and zero totals. A week without readings has no bar and is excluded. The crosshair shows the selected week's dates and total, and the number of recorded days for partial weeks.
- **Calendar** shows completed activities only. Choose a day to see each session's available summary. Distances use kilometres. Strength totals depend on what the device and Garmin provide.
- **Settings** and selected comparison metrics follow the single account across browsers. Sessions last up to 30 days.

### Measurement guide

| View | Daily values |
| --- | --- |
| Sleep | Score, total hours, deep, light and REM sleep |
| HRV | Overnight mean in ms and the personal baseline interval |
| Resting heart rate | Beats per minute |
| Body Battery | Daily low and high, charged and drained points |
| Stress | Average and minutes at rest or in each stress category |
| Weekly intensity minutes | Moderate minutes plus twice the vigorous minutes, grouped by week |
| Training Status | Garmin's status on the primary training device when identified |
| Training load | Acute and chronic load plus optimal range |
| Training Readiness | Morning score when Garmin identifies a wake-up reading |
| VO₂ max | Running and cycling estimates in ml/kg/min |

## Updates, backup and recovery

The `readings` volume holds the SQLite database, including dashboard password hash and session records. The separate `session` volume contains private Garmin tokens. Use one application container and one server process. Keep both volumes on local storage. Do not remove the volumes during an update.

```sh
umask 077
docker compose exec dashboard python -m app.manage backup
docker compose cp dashboard:/data/backup.sqlite ./fitness-backup.sqlite
git pull --ff-only
docker compose up -d --build --wait
```

Keep the backup encrypted and off the server. It contains personal data. To verify a restore, start a fresh Compose project in a separate directory or with a different project name and unused port. Use the following from the folder containing the backup and Compose files. It restores only into a new volume. The command refuses to overwrite a database.

```sh
export COMPOSE_PROJECT_NAME=gs-fitness-restore
export PORT=18080
docker compose run --rm -T dashboard python -c 'from pathlib import Path; import sys,shutil; f=Path("/data/fitness.sqlite").open("xb"); shutil.copyfileobj(sys.stdin.buffer,f); f.close()' < fitness-backup.sqlite
docker compose run --rm dashboard python -m app.manage account
docker compose up -d --wait
docker compose exec dashboard python -m app.manage coverage
```

Use a private HTTPS endpoint for the restored instance. Compare coverage with the original and verify chart preferences. A fresh session volume requires Garmin sign-in. Keep the original deployment until you verify the restore and avoid running two importers against the same Garmin account. Unset the temporary shell variables when finished.

## Development and testing

Use Python 3.12 and Node 24. The browser test requires the demo above with default preferences and stores screenshots under `.tools/`. Keep personal exports, session files, database backups and real account screenshots out of commits and issues.

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-dev.txt
npm ci
npm test
npm run build
python -m pytest -q
docker build -t gs-fitness-check .
python tests/docker_smoke.py gs-fitness-check
npm install --no-save playwright
npx playwright install chromium
node tests/browser.cjs
```

To run without Docker locally, use `DEMO_MODE=1 COOKIE_SECURE=0 python -m uvicorn app.main:create --factory --host 127.0.0.1` after building the frontend. The optional Vite development server proxies API requests to loopback port 8000.

## Extending the provider layer

The connector contract lives in `app/provider.py`. A connector defines a provider key, stream batch sizes and a date-range fetch method. Fetch returns daily measurements keyed by local date and completed activity summaries with source IDs. Storage keys include the provider. To add another service, implement its account lifecycle, register its streams with the scheduler and decide which source wins for overlapping measurements before enabling simultaneous providers.
