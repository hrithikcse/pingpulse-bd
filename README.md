# PingPulse BD

**Outage diagnosis for local ISPs: tells a power cut from a fiber fault, so a technician is only sent when one is needed.** Also monitors websites, APIs and servers.
Built for local ISPs, e-commerce sites and developers in Bangladesh.

[![PingPulse BD demo: load shedding in Uttara, correctly diagnosed as a power cut](docs/demo.png)](https://pingpulse-bd.vercel.app/areas)

- **Finds the cause, not just the outage:** power cut, fiber fault, dead UPS, or a problem further up the line ([how it works](#6-areas-power-cut-or-fiber-fault))
- Own **ICMP ping** implementation and **TCP handshake** checks next to HTTP (`ping://10.0.0.1`, `tcp://10.0.0.1:22`)
- **Virtual ISP lab** with real Linux routing, to create faults on demand
- Checks dozens of URLs concurrently (asyncio + httpx + APScheduler) without blocking the API
- Measures **latency (ms)**, **HTTP status code** and **SSL certificate expiry**
- **Anti-spam alerting:** marks a monitor DOWN only after **2 consecutive failures**, then sends one alert, and sends one **"Recovered"** alert when it comes back
- DNS errors, SSL errors, timeouts and refused connections are caught and logged as incidents. They never crash the worker
- Dark-mode dashboard: pulsing status dots, 24h/7d uptime, latency charts, incident log
- Shareable public status page at `/status/your-slug` (health bars for the last 30 checks, endpoint URLs hidden)
- **Sound and voice alerts** in the dashboard when a link goes down or comes back

```
pingpulse-bd/
├── backend/                 FastAPI + SQLAlchemy + monitoring engine
│   ├── app/
│   │   ├── main.py          app + lifespan (starts/stops the engine)
│   │   ├── engine.py        scheduler, concurrency, 2-strike state machine
│   │   ├── checker.py       one HTTP check + SSL expiry + error classification
│   │   ├── alerts.py        alert senders, message templates
│   │   ├── models.py        Monitor, Check, Incident, StatusPage, AppSetting
│   │   ├── schemas.py       Pydantic request/response models
│   │   ├── stats.py         uptime %, averages, chart downsampling
│   │   ├── routers/         monitors, incidents, status pages, settings
│   │   └── seed.py          optional demo data
│   ├── requirements.txt
│   └── .env.example
├── frontend/                Next.js 14 (App Router) + TypeScript + Tailwind + Recharts
│   ├── app/(dashboard)/     dashboard, monitor detail, incidents, status pages, settings
│   ├── app/status/[slug]/   public status page (no login)
│   ├── components/  lib/
│   └── .env.example
└── render.yaml              one-click Render blueprint for the backend
```

## Live demo

**[Open the live demo](https://pingpulse-bd.vercel.app/areas)**. It runs on a simulated network: faults happen by themselves and the app works out the cause. No real ISP is connected.

To publish it: import this repository in Vercel, set **Root Directory** to `frontend`, and deploy. Without a `NEXT_PUBLIC_API_URL` the site runs in demo mode.

---

## 1. Run it locally

### What you need
- **Python 3.10+** (`python --version`)
- **Node.js 18.17+** (`node --version`)
- Git (optional)

### Step 1: Backend (terminal 1)

```bash
cd pingpulse-bd/backend

# create & activate a virtual environment
python -m venv .venv
# macOS / Linux / WSL:
source .venv/bin/activate
# Windows (PowerShell):
# .venv\Scripts\Activate.ps1

pip install -r requirements.txt

# create your config file
cp .env.example .env          # Windows: copy .env.example .env

# (optional) add demo monitors + a demo status page at /status/demo
python -m app.seed

# start the API
uvicorn app.main:app --reload --port 8000
```

Open http://localhost:8000/docs to see the interactive API docs.
http://localhost:8000/api/health should show `"engine_running": true`.

> ⚠️ Run with **one worker only**. Every worker starts its own scheduler, so `--workers 4` would check every URL 4 times and send duplicate alerts.

### Step 2: Frontend (terminal 2)

```bash
cd pingpulse-bd/frontend
cp .env.example .env.local    # Windows: copy .env.example .env.local
npm install
npm run dev
```

Open **http://localhost:3000**, click **Add monitor**, and paste a URL. The first check runs within a few seconds.

---

## 2. Try an outage

1. In the sidebar, turn on **Sound alerts** and **Voice alerts**.
2. Add `https://httpbin.org/status/502` as a monitor. Within about 30 seconds it is marked DOWN and announced.
3. Open **Incidents** to see the start time, duration and reason.

---

## 3. Environment variables

### Backend (`backend/.env`)

| Variable | Default | What it does |
|---|---|---|
| `DATABASE_URL` | `sqlite:///./pingpulse.db` | SQLite locally. Paste a `postgresql://...` URL for Postgres (it's converted automatically) |
| `ADMIN_TOKEN` | – | If set, the dashboard/API needs this token (`X-Admin-Token` header). **Set it in production** |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated frontend URLs allowed to call the API |
| `PUBLIC_APP_URL` | `http://localhost:3000` | Frontend URL used for links inside alerts |
| `FAILURE_THRESHOLD` | `2` | Consecutive failures before DOWN + alert |
| `LIVE_CHECK_SECONDS` | `2` | How often `ping://` and `tcp://` links are probed for instant up/down detection. Only state changes are saved. `0` = all live probes off |
| `HTTP_LIVE_CHECK_SECONDS` | `15` | The same for `http(s)://` sites, slower so other people's servers are not flooded. `0` = off |
| `DIAGNOSIS_SETTLE_SECONDS` | `10` | How long an area's devices must agree before a cause is announced |
| `MAX_CONCURRENT_CHECKS` | `50` | Max checks running at the same time |
| `CHECK_RETENTION_DAYS` | `14` | Raw check history kept (minimum 7) |
| `ALERT_TIMEZONE` | `Asia/Dhaka` | Timezone for times shown in alerts |

### Frontend (`frontend/.env.local`)

| Variable | Example |
|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` locally, or your Render URL in production |

---

## 4. How the alert state machine works

```
            success                       failure (#1)
 pending ───────────► up ◄──────┐   up ──────────────► up (failures=1, no alert)
    │                           │                         │ failure (#2)
    │ 2 failures                │ success                 ▼
    └──────────────────────► down ───────────────────────►  down  + 🔴 alert, incident opened
                                 success → up + 🟢 "Recovered" alert, incident closed
```

- Downtime **start** = time of the *first* failed check in the streak, so durations are accurate.
- A single blip (1 failure, then success) causes no alert.
- Pausing a monitor closes its open incident. Resuming starts again from `pending`.

## 5. API overview

| Method | Path | Description |
|---|---|---|
| GET/POST | `/api/monitors` | List (with uptime stats) / create |
| GET | `/api/monitors/live` | Id, name and status only (polled every second for voice alerts) |
| GET/PATCH/DELETE | `/api/monitors/{id}` | Read / edit / pause-resume (`is_active`) / delete |
| POST | `/api/monitors/{id}/check` | Run a check right now |
| GET | `/api/monitors/{id}/checks?hours=24` | Chart data (auto-downsampled) |
| GET | `/api/monitors/{id}/incidents` | Incident log for one monitor |
| GET | `/api/incidents?ongoing=true` | All incidents |
| GET/POST/PATCH/DELETE | `/api/status-pages` | Manage status pages |
| GET | `/api/public/status/{slug}` | Public status data (no auth) |
| GET/PUT | `/api/settings` | Alert settings |
| POST | `/api/settings/test-alert` | Send a test alert |
| GET/POST/PUT/DELETE | `/api/areas` | Areas with their current diagnosis |
| GET/PATCH | `/api/outages` | Outage log / record the real cause |
| GET | `/api/outages/accuracy` | Confirmed vs. correct diagnoses |
| GET | `/api/health` | Health + engine status |

**Limitations (honest notes):** this is single-tenant, meaning one admin with any number of status pages. Settings saved from the dashboard are stored unencrypted in the database, so prefer `.env` for secrets. Monitors are checked from wherever the backend runs. Render's servers aren't in Bangladesh, so latency numbers reflect that location.

## 6. Areas: power cut or fiber fault?

Put two small devices in every area: **mains** (plugged into the wall, no UPS) and **ups** (on battery).

| mains | ups | Diagnosis |
|---|---|---|
| down | up | Power cut |
| down | down, after a power cut | Power cut, battery empty |
| down | down, together | Fiber fault |
| up | down | UPS or its device failed |

- If an area closer to the main office is unreachable too, only that area is blamed.
- If every directly connected area is silent, the main uplink (or this server) is blamed.
- The backend must run inside the ISP's network, or anywhere that can ping the devices.

**Limits.** A mains device that simply breaks looks like a power cut. A fiber cut during a power cut looks like an empty battery. Record the real cause in the outage log: the accuracy figure is computed from that.