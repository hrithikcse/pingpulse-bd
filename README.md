# PingPulse BD

**Outage diagnosis for local ISPs: tells a power cut from a fiber fault, so a technician is only sent when one is needed.** Also monitors websites, APIs and servers.
Built for local ISPs, e-commerce sites and developers in Bangladesh.

- **Finds the cause, not just the outage:** power cut, fiber fault, dead UPS, or a problem further up the line ([how it works](#8-areas-power-cut-or-fiber-fault))
- Own **ICMP ping** implementation and **TCP handshake** checks next to HTTP (`ping://10.0.0.1`, `tcp://10.0.0.1:22`)
- **Virtual ISP lab** with real Linux routing, to create faults on demand
- Checks dozens of URLs concurrently (asyncio + httpx + APScheduler) without blocking the API
- Measures **latency (ms)**, **HTTP status code** and **SSL certificate expiry**
- **Anti-spam alerting:** marks a monitor DOWN only after **2 consecutive failures**, then sends one alert, and sends one **"Recovered"** alert when it comes back
- DNS errors, SSL errors, timeouts and refused connections are caught and logged as incidents. They never crash the worker
- Dark-mode dashboard: pulsing status dots, 24h/7d uptime, latency charts, incident log
- Shareable public status page at `/status/your-slug` (health bars for the last 30 checks, endpoint URLs hidden)
- Telegram alerts with a **Send Test Alert** button, plus optional e-mail (SMTP)

```
pingpulse-bd/
├── backend/                 FastAPI + SQLAlchemy + monitoring engine
│   ├── app/
│   │   ├── main.py          app + lifespan (starts/stops the engine)
│   │   ├── engine.py        scheduler, concurrency, 2-strike state machine
│   │   ├── checker.py       one HTTP check + SSL expiry + error classification
│   │   ├── alerts.py        Telegram + SMTP senders, message templates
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

**[Open the live demo](https://YOUR-PROJECT.vercel.app/areas)**. It runs on a simulated network: faults happen by themselves and the app works out the cause. No real ISP is connected.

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

## 2. Set up Telegram alerts

1. In Telegram, open **@BotFather** and send `/newbot`. Pick a name. **Copy the token** (looks like `123456789:AAH...`).
2. Open your new bot and press **Start**. A bot can't message you until you do this.
3. Get your **chat ID**: message **@userinfobot** and it replies with your numeric ID.
   - For a **group**: add your bot to the group. The group ID starts with `-100...`.
4. Put them in `backend/.env`:
   ```env
   TELEGRAM_BOT_TOKEN=123456789:AAH-your-token
   TELEGRAM_CHAT_ID=123456789
   ```
   Restart the backend. (You can also enter both on the **Settings** page.)
5. On **Settings**, click **Send test alert**. You should get a ✅ message in Telegram.

**Demo trick:** add `https://httpbin.org/status/502` as a monitor. After 2 checks (~2 min at a 1-minute interval) you'll get a 🔴 DOWN alert. Edit it to `https://httpbin.org/status/200` and you'll get a 🟢 RECOVERED alert.

### Optional: e-mail alerts
Fill in the `SMTP_*` variables in `.env` (Gmail example: host `smtp.gmail.com`, port `587`, user = your Gmail, password = a Gmail **App Password**, not your normal password). Then set the recipient on the Settings page.

---

## 3. Environment variables

### Backend (`backend/.env`)

| Variable | Default | What it does |
|---|---|---|
| `DATABASE_URL` | `sqlite:///./pingpulse.db` | SQLite locally. Paste a `postgresql://...` URL for Postgres (it's converted automatically) |
| `TELEGRAM_BOT_TOKEN` | – | Bot token from @BotFather |
| `TELEGRAM_CHAT_ID` | – | Where alerts go (can be set in the UI) |
| `ADMIN_TOKEN` | – | If set, the dashboard/API needs this token (`X-Admin-Token` header). **Set it in production** |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated frontend URLs allowed to call the API |
| `PUBLIC_APP_URL` | `http://localhost:3000` | Frontend URL used for links inside alerts |
| `FAILURE_THRESHOLD` | `2` | Consecutive failures before DOWN + alert |
| `LIVE_CHECK_SECONDS` | `2` | How often every link is probed for instant up/down detection. Only state changes are saved. `0` = off |
| `DIAGNOSIS_SETTLE_SECONDS` | `10` | How long an area's devices must agree before a cause is announced |
| `MAX_CONCURRENT_CHECKS` | `50` | Max checks running at the same time |
| `CHECK_RETENTION_DAYS` | `14` | Raw check history kept (minimum 7) |
| `ALERT_TIMEZONE` | `Asia/Dhaka` | Timezone for times shown in alerts |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_USE_TLS`, `ALERT_EMAIL_TO` | – | Optional e-mail alerts |

### Frontend (`frontend/.env.local`)

| Variable | Example |
|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` locally, or your Render URL in production |

---

## 4. Deploy for free (Render + Vercel)

### Step A: Push to GitHub
```bash
cd pingpulse-bd
git init
git add .
git commit -m "PingPulse BD"
git branch -M main
git remote add origin https://github.com/<you>/pingpulse-bd.git
git push -u origin main
```

### Step B: Free PostgreSQL database (recommended)
> ⚠️ Render's free web service has **no persistent disk**. A SQLite file is wiped on every redeploy and restart. Use a free Postgres instead.

1. Create a free project at **https://neon.tech** (or Supabase).
2. Copy the connection string, e.g. `postgresql://user:pass@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`.
   Pick the **Singapore** region. It's the closest to Bangladesh.

### Step C: Backend on Render
1. Go to **https://render.com**, then **New → Blueprint**, and select your repo. Render reads `render.yaml`.
2. Fill in the env vars it asks for:
   - `DATABASE_URL` = your Neon URL
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
   - `CORS_ORIGINS` = your Vercel URL (fill in after Step D, e.g. `https://pingpulse-bd.vercel.app`)
   - `PUBLIC_APP_URL` = same Vercel URL
   - `ADMIN_TOKEN` is generated automatically. Copy it from the Environment tab; you'll need it in the dashboard.
3. Deploy. Check `https://<your-service>.onrender.com/api/health`.

*(Manual setup without the blueprint: New → Web Service, Root Directory `backend`, Build `pip install -r requirements.txt`, Start `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`.)*

> ⚠️ **Free Render services sleep after 15 minutes without traffic.** While asleep, the scheduler stops and nothing gets monitored.
> Fix: create a free monitor at **https://cron-job.org** (or UptimeRobot) that requests `https://<your-service>.onrender.com/api/health` every 5 minutes. That keeps it awake. For a real production setup, use a paid always-on instance (~$7/mo) or a small VPS.

### Step D: Frontend on Vercel
1. Go to **https://vercel.com**, then **Add New → Project**, and import the repo.
2. **Root Directory:** `frontend` (framework auto-detects as Next.js).
3. Environment variable: `NEXT_PUBLIC_API_URL` = `https://<your-service>.onrender.com`
4. Deploy. Then go back to Render and set `CORS_ORIGINS` / `PUBLIC_APP_URL` to the Vercel URL. Render redeploys automatically.
5. Open your Vercel site, go to **Settings → Dashboard access token**, and paste the `ADMIN_TOKEN` from Render.

Your public status page is at `https://<your-vercel-app>.vercel.app/status/<slug>`.

---

## 5. How the alert state machine works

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

## 6. API overview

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
| POST | `/api/settings/test-alert` | Send a test Telegram/e-mail alert |
| GET/POST/PUT/DELETE | `/api/areas` | Areas with their current diagnosis |
| GET/PATCH | `/api/outages` | Outage log / record the real cause |
| GET | `/api/outages/accuracy` | Confirmed vs. correct diagnoses |
| GET | `/api/health` | Health + engine status |

## 7. Troubleshooting

| Problem | Fix |
|---|---|
| Dashboard says "Cannot reach the API" | Is the backend running? Is `NEXT_PUBLIC_API_URL` right? Restart `npm run dev` after editing `.env.local` |
| Browser console shows a CORS error | Add your frontend URL to `CORS_ORIGINS` (no trailing slash) and restart the backend |
| "Admin token missing or invalid" | Paste the backend's `ADMIN_TOKEN` on the Settings page |
| Telegram: "chat not found" | Open your bot and press **Start**, then double-check the chat ID |
| Telegram: "Unauthorized" | The bot token is wrong |
| Monitors stop updating on Render | The free instance went to sleep. See the cron-job.org tip above |
| Data disappeared after redeploy | You're on SQLite on Render. Switch `DATABASE_URL` to Postgres |
| `database is locked` with many monitors | Use PostgreSQL for 100+ monitors |

---

**Limitations (honest notes):** this is single-tenant, meaning one admin with any number of status pages. Settings saved from the dashboard (like a bot token) are stored unencrypted in the database, so prefer `.env` for secrets. Monitors are checked from wherever the backend runs. Render's servers aren't in Bangladesh, so latency numbers reflect that location.

## 8. Areas: power cut or fiber fault?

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

### Quickest demo (any OS)

With the backend running, `python lab/auto_demo.py` adds an area with two pretend devices, breaks them at random and compares the app's diagnosis with what really happened. This only imitates devices going offline; use the lab below for real routing.

### Try it without an ISP (Linux or WSL2)

```bash
sudo apt install iproute2 iputils-ping
sudo bash lab/isp_lab.sh up            # virtual routers, links and devices
python3 lab/add_lab_areas.py           # backend must be running in the same Linux/WSL

sudo bash lab/isp_lab.sh power-off mirpur
sudo bash lab/isp_lab.sh fiber-cut uttara
sudo bash lab/isp_lab.sh restore mirpur
sudo bash lab/isp_lab.sh down
```

Tests: `cd backend && python -m unittest`
