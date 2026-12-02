# RootTrace: Git for Your Body

RootTrace turns wearable and phone health logs into honest, testable experiments on yourself. Python finds real changes in your data and decides every result. An AI only explains and ranks, and every claim it makes must cite real record IDs that Python has checked.

> [!IMPORTANT]
> **Built for the wHACKiest 2026 hackathon. It is not a medical product.**
> - **The Judge Demo uses made-up data.** It is generated from a fixed seed (`seed=42`) for one demo user over 90 days (25 Aug – 22 Nov 2026). No real person's data is in this repo.
> - **Real accounts start empty** and only ever see their own imports. Each account has its own private database schema.
> - **Not medical advice.** RootTrace never diagnoses and never suggests medicines or doses. It shows personal patterns to test. Symptoms such as chest pain skip the AI and point to a doctor.
> - **A public test deployment runs at https://roottrace.xyz** (one EC2 server, Caddy, PostgreSQL on Neon). Treat it as a test workspace, not a place for sensitive data.
> - Some parts need your own keys (AI, voice, Google). The README says which.

---

## Contents

- [What it does](#what-it-does)
- [The demo story](#the-demo-story)
- [Quick start](#quick-start)
- [Try the demo](#try-the-demo)
- [Features and their status](#features-and-their-status)
- [How it works](#how-it-works)
- [AI and privacy](#ai-and-privacy)
- [Bringing in your own data](#bringing-in-your-own-data)
- [Observability](#observability)
- [Hosting](#hosting)
- [API](#api)
- [Settings](#settings)
- [Rules that keep it honest](#rules-that-keep-it-honest)
- [Project layout](#project-layout)
- [Tests](#tests)
- [Team](#team)
- [Hackathon timeline](#hackathon-timeline)

---

## What it does

Most health apps show charts, and chatbots guess. RootTrace works like version control for your health questions:

1. **Trunk: your normal.** Daily sleep, steps, water, late screen time, caffeine, heart rate and symptoms form a timeline. Python works out your personal 30-day normal (median and MAD).
2. **Change events: something shifted.** Change-point detection (`ruptures` PELT plus a median/MAD rule) marks the day a metric really moved, not just a noisy night.
3. **Branches: a question.** "Why do I keep getting headaches?" opens a branch with competing explanations. Each one is scored from your own records, for example "4 of 5 headache days followed nights under 6 hours, but only 1 of 5 headache-free days did". Counterexamples are kept, not hidden.
4. **Experiments: a fair test.** You pick an explanation and a test. The success rule is **locked in the database before day 1**, so nobody can move the goalposts later.
5. **Knowledge: the lesson.** When the test ends, Python decides the result against the locked rule. The lesson becomes a knowledge node on your timeline.

Around that core:

- **Ask:** type or speak a question. Simple facts ("how much water did I drink last week?") are answered by Python alone. Pattern questions get ranked explanations with citations.
- **Direct answers before branches:** a question that already has a clear answer in your data ("which day did I sleep least?") is answered right away instead of creating an empty branch. Verified answers are remembered and reused as context.
- **Habit branches:** type or speak a habit in plain words ("walk 8,000 steps by 9 PM on weekdays") and RootTrace parses the schedule, target and unit. Check-ins can come from your own readings, and optional Telegram reminders run through n8n. A habit branch is offered only after an experiment on that explanation is **supported**.
- **Per-explanation experiment tracker:** each explanation card has its own locked protocol, daily check-in and result.
- **Daily check-in tests** on branches you create: two yes/no questions per day, a locked plan, and a result that says "association only".
- **Your own data:** Apple Health, Android Health Connect, and Fitbit / Pixel Watch through the Google Health API.
- **Voice:** ElevenLabs speech-to-text and narration in many languages, with red-flag and number checks.
- **Weekly report** with five cited lines and optional audio, and a **Download my data** ZIP with an offline HTML index and CSVs.
- **Privacy and terms pages** at `/privacy.html` and `/terms.html`, and **Delete all my health data** for real accounts.

Every number links back to the raw record behind it: value, time, device, source file and how it was normalised.

## The demo story

The generated data is built to tell this story, and every screen shows it:

| When | What happens |
|---|---|
| **Aug – Oct** | Normal life. An earlier investigation is already solved: **"Caffeine after 4 PM cuts my sleep by about 30 min"** (14-day experiment, supported). |
| **3 Nov** | Sleep drops **47 minutes** (from a normal of 7h 06m to 6h 19m) and stays low, while late-night screen time rises. |
| **7 Nov** | Branch: **"Why do I keep getting headaches?"** with 3 ranked explanations: short sleep (60%), low water (40%), screen light before bed (20%). One headache after a good night is kept as an honest counterexample. |
| **12–13 Nov** | Experiment locked: **lights out by 11:30 PM** for 10 nights. Rule: sleep over 7 hours on at least 7 of 10 nights. |
| **20 Nov** | The demo starts here: night 8 of 10, 88% adherence. |
| **Replay** | Press **Run to experiment result**. Python decides the result: **supported**. Sleep stayed over 7 hours on 8 of 10 nights, and headache days fell from 5 to 0. |

## Quick start

You need **Python 3.12**, **Node.js 18 or newer** and **PostgreSQL 17**.

> [!NOTE]
> Use Python 3.12, not 3.14: the change-detection library `ruptures` has no 3.14 build yet.

### 1. Database

Create one login that owns two databases: one for the app and one for tests.

```bash
createuser --pwprompt roottrace_app
createdb --owner=roottrace_app roottrace
createdb --owner=roottrace_app roottrace_test
```

In a git-ignored `.env` at the repo root, set `ROOTTRACE_DATABASE_URL` and `ROOTTRACE_TEST_DATABASE_URL` to the two PostgreSQL URLs. The app creates its schemas, tables and triggers on first start. Tests create temporary schemas and drop them afterwards. There is no `.env.example`; see [Settings](#settings) for every name.

<details>
<summary>Moving over old SQLite files (only if you ran an early version)</summary>

Stop the old backend first, then run the stores you have, from the repo root with the virtual environment active:

```powershell
python -m backend.data.migrate_legacy auth backend/data/roottrace_auth.db
python -m backend.data.migrate_legacy workspace data/roottrace_workspace.db
python -m backend.data.migrate_legacy connections data/roottrace_connections.db
python -m backend.data.migrate_legacy apple_legacy backend/data/apple_health.db
python -m backend.data.migrate_legacy audio data/uploads/weekly-audio
```

The transfer checks the copied rows and refuses a conflicting destination. Old shared Apple data stays unassigned.
</details>

### 2. Backend, http://localhost:8000

```bash
# Windows (PowerShell)
py -3.12 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

```bash
# macOS / Linux
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

> [!NOTE]
> Always run Uvicorn with a **single worker** (the default). The demo clock, the login rate limiter and the observability counters live in process memory.

### 3. Website, http://localhost:5173

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**, not port 8000. The website forwards `/api` and `/metrics` to the backend, which keeps the sign-in cookie on one origin. Fonts are bundled, so it looks the same offline.

The demo data is rebuilt from the seed the first time it is used, so every run starts from the same 20 Nov state.

### Optional: AI, voice and Presidio

The app runs without any keys. Ask and New Branch then use Python's local answers only. To turn the AI on:

```bash
pip install -r backend/ai/requirements.txt        # Presidio, boto3
python -m spacy download en_core_web_sm            # needed for Bedrock scrubbing
```

Then set `ROOTTRACE_AI_PROVIDER` (`bedrock`, the default, or `gemini`) and the matching keys in `.env`. Bedrock refuses to answer unless Presidio and its language model are installed.

## Try the demo

1. On the landing page, click **Explore Judge Demo →**. It signs you in as the demo user, no password needed.
2. **Dashboard:** the timeline with the 3 Nov sleep drop and the headache investigation. Click an evidence chip such as `sl_0071` to see its source record. Use **New Branch** to start your own investigation.
3. **Investigations:** the explanations, the counts behind them, and the locked experiment.
4. **Insights:** sleep against your normal range, sleep vs water, weekly screen time, evidence strength, and the experiment night by night.
5. **History:** replay the whole timeline step by step with the → arrow key.
6. **Ask:** try "Why do I keep getting headaches?", then open **What the AI saw**. Try "I have chest pain" to see the red-flag stop.
7. **Experiment replay:** press **Run to experiment result** to finish the experiment and watch the branch turn into knowledge. Press **Reset replay** to go back to 20 Nov.

You can also create your own account with **New User** (or **Continue with Google** when configured). Passwords are hashed with Argon2id. A new account starts with no readings, shows a short guided tour, and invites you to import your own data.

## Features and their status

| Area | Status |
|---|---|
| Landing page, sign-in, Judge Demo, Google sign-in (PKCE) | ✅ Works. Google sign-in needs your own OAuth client. |
| Timeline graph, change events, branches, knowledge | ✅ Works, on live backend data |
| Investigation panel, locked experiments (database trigger), experiment replay | ✅ Works |
| Insights, Profile, Data & help, History replay | ✅ Works. Every number comes from the backend. |
| Per-account private data (`rt_user_<hash>` schemas) | ✅ Works. Real accounts never see demo data. |
| Raw record view with provenance for every cited record | ✅ Works |
| Apple Health import (upload box and command line, 18 metrics) | ✅ Works |
| Android Health Connect and generic health-data import | ✅ Works (`.zip` with SQLite, CSV or JSON) |
| Fitbit / Pixel Watch through the Google Health API | ✅ Built. Judge Demo uses a clearly labelled **simulated** Google. Real Google needs your OAuth client and has not been tested end to end against a real watch. |
| Ask: citations, "What the AI saw", red-flag gate, dropped-claim count | ✅ Works with Bedrock or Gemini keys; Python-only answers without them |
| New Branch drafts (Claude on Bedrock, Gemini fallback), direct answers, resolve and dissolve | ✅ Works |
| Habit branches (plain-language parser) and per-explanation experiment tracker | ✅ Works |
| n8n Telegram reminders for habits | ✅ Built. Needs your n8n workflow and secret. |
| Daily check-in tests on your branches | ✅ Works. Uses the real calendar, not the demo clock. |
| Voice (ElevenLabs speech-to-text and narration) | ✅ Works with `ELEVENLABS_API_KEY`; the browser voice is the fallback |
| Weekly report and Download my data ZIP | ✅ Works. The earlier Obsidian export was removed; Download my data is the only export. |
| Observability dashboard and Prometheus `/metrics` | ✅ Works. Admin only. |
| Bedrock Guardrails | Wired in code. Active only when the guardrail ID and version are set. |
| Hosting | ✅ Live test deployment at https://roottrace.xyz: one EC2 server with Caddy and systemd ([`deploy/`](deploy/)), PostgreSQL on Neon. No other managed AWS services beyond Bedrock. |
| Still to verify | Real Google sign-in and a real Google Health account have not been tested end to end on the hosted site |
| Not built | Billing, teams and roles, lab-report upload |

## How it works

```mermaid
flowchart LR
    U[Browser<br/>localhost:5173] -->|/api and /metrics via Vite proxy<br/>session cookie| API[FastAPI<br/>localhost:8000]
    API --> AUTH[Sign-in<br/>Argon2id, Google PKCE, sessions]
    API --> Q[Queries]
    Q --> DB[(PostgreSQL<br/>per-user schemas + triggers)]
    Q --> AN[Analysis in pandas<br/>baselines · PELT change points<br/>pattern finder · experiments]
    AN --> DB
    API --> AI[AI layer<br/>Claude Sonnet 4.6 on Bedrock<br/>Gemini fallback]
    AI --> PV[Presidio scrub in · citation check out]
    API --> OBS[Observability<br/>in-memory telemetry, /metrics]
    API -. optional .-> EXT[ElevenLabs · Google Health · n8n]
```

| Layer | Tech |
|---|---|
| Frontend | React 18, Vite, TypeScript, `@xyflow/react` (graph), Tailwind, Framer Motion, `lucide-react` |
| Backend | FastAPI, PostgreSQL via psycopg2, pandas, `ruptures` (PELT), `defusedxml` (Apple Health parsing), `argon2-cffi` |
| Database | PostgreSQL (local, or Neon when hosted). Schemas `rt_auth`, `rt_demo`, `rt_workspace`, `rt_connections`, `rt_audio` and one private `rt_user_<hash>` per account. Health tables: `source_records`, `observations`, `notes`, `change_events`, `branches`, `hypotheses`, `experiments`, `evidence`, `knowledge`. Triggers block edits to raw records and to locked experiment rules. |
| AI | Claude Sonnet 4.6 on Amazon Bedrock (`ap-southeast-2`, profile `au.anthropic.claude-sonnet-4-6`) with 6 read-only tools, Presidio scrubbing and Guardrails. Gemini (`gemini-3.5-flash-lite`) is the free-tier fallback. |
| Voice | ElevenLabs `scribe_v3` (speech-to-text) and `eleven_v4_turbo` (narration) |
| Hosting | Caddy and a single-worker systemd service on EC2 |

**Analysis, in short:**
- **Baseline:** the median and MAD of the 30 days before a date. With fewer than 7 readings it says "not enough data yet".
- **Change detection:** PELT finds candidate shifts. A shift counts when nights fall more than 2 scaled MADs outside the normal and the new level differs by more than half a standard deviation. Days already flagged as part of a run are left out of the rolling baseline so a long slump cannot hide itself.
- **Pattern confidence:** `(share of symptom days with the trigger) − (share of other days with it)`, from counts in the records. The AI never computes it.
- **Comparisons:** at least 3 days in each group; recent 21 days first, then 60. Thin data gets a tracking plan, not a score.
- **Experiments:** adherence below 70% or fewer than 7 days of data gives "insufficient data", never a guess.

## AI and privacy

The AI **suggests**, Python **decides**, you **approve**.

- **What it may do:** explain Python's results, rank competing explanations, and draft investigation questions using 6 read-only tools.
- **What it may not do:** compute a result, edit a record, diagnose, or name medicines or doses.
- **Every claim cites record IDs.** Python checks that each ID exists and each number appears in a tool result from the same conversation (2% tolerance). Failing claims are dropped and counted as `dropped_claims`.
- **Red-flag gate.** Chest pain, fainting, sudden severe headache, trouble breathing, one-sided weakness and self-harm (English, Hindi and Kannada) skip the AI entirely and show "See a doctor now, or call 112 in an emergency." The check also runs on voice transcripts, before and after translation.
- **Raw data stays home.** The AI only receives scrubbed summaries. The exact payload is saved and shown as **What the AI saw** beside every answer.

| Path | What leaves your machine |
|---|---|
| Ask, Bedrock | scrubbed question and tool results; needs Presidio and spaCy `en_core_web_sm`, otherwise Ask refuses |
| New Branch, Bedrock | 2 requests: the scrubbed question with measurement coverage, then Python-computed comparisons and up to 3 scrubbed past resolutions. Record IDs stay local. |
| Ask, Gemini | a fixed topic and Python's summaries, not your question |
| Voice | the audio goes to ElevenLabs. A non-English transcript is scrubbed and translated by the AI provider after the red-flag check. |
| Narration | scrubbed text goes to ElevenLabs |

Scrubbing uses pattern rules (emails, phone numbers, ID numbers), your own name and email, and Microsoft Presidio. Voice falls back to the rules alone when Presidio is missing, so install it for anything beyond a demo. Real accounts read only their own schema, never demo data.

## Bringing in your own data

Imports go into **your account's private schema**, never the demo. Missing metrics stay empty rather than invented. Change detection runs after each import, and Data & help, Insights and the graph refresh straight away.

**Apple Health** (iPhone: Health → profile picture → **Export All Health Data**). Use the upload box on **Data & help**, or the command line:

```bash
python -m backend.data.import_apple_health export.zip --db backend/data/apple_health.db --detect
```

It imports 18 metrics (sleep, lights out, steps, water, caffeine, headache, active and resting energy, distance, exercise and stand time, flights climbed, heart rate, resting heart rate, HRV, environmental audio, VO2 max, body weight). It streams the file, skips your profile, strips names from device names, never counts the same sleep or steps twice across watch and phone, and flags implausible values instead of changing them.

**Android Health Connect and other exports.** `POST /api/import/health-data` (and the same upload box) accepts Apple `.xml` / `.zip` and Health Connect `.zip` files containing SQLite, CSV or JSON.

**Fitbit / Pixel Watch (Google Health API).** The old Fitbit Web API was switched off on 2 Nov 2026. RootTrace now reads the last 90 days of sleep, activity (steps, distance, active energy, active minutes) and health metrics (heart rate, resting heart rate, HRV), read-only. Tokens are stored encrypted and **Disconnect** revokes them. Disconnecting with "delete data" removes only the Google rows and keeps your Apple Health records.

Judge Demo needs no setup: its **Connect** goes to a **simulated** sign-in page served by our own backend and imports 90 days of made-up Fitbit data. Every other account uses real Google:

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and enable the **Google Health API**.
2. **Google Auth Platform**: set the app name, choose **External** and **Testing**, add every user's Gmail under **Test users**, and add the scopes `googlehealth.sleep.readonly`, `googlehealth.activity_and_fitness.readonly` and `googlehealth.health_metrics_and_measurements.readonly`.
3. **Clients → Create client → Web application**, with the redirect URI `http://localhost:5173/api/connect/google/callback` (use your own domain when hosted).
4. Put `GOOGLE_HEALTH_CLIENT_ID` and `GOOGLE_HEALTH_CLIENT_SECRET` in `.env` and restart the backend.
5. In the Google Health (Fitbit) phone app, sign in with the same Google account and let the watch sync.
6. In RootTrace: **Data & help → Fitbit / Pixel Watch → Connect with Google Health**. In Testing mode Google shows "hasn't verified this app": choose **Advanced → Go to RootTrace**. The sign-in lasts 7 days, then press **Reconnect**.

**Continue with Google** on the sign-in page is separate. It uses its own client (`GOOGLE_AUTH_CLIENT_ID`, `GOOGLE_AUTH_CLIENT_SECRET`, `GOOGLE_AUTH_REDIRECT_URI`) and sign-in only, with no health scopes.

> [!WARNING]
> Never commit real health exports or databases. `*.db`, `export.zip`, `export.xml` and `.env` are git-ignored on purpose.

## Observability

A live view of how the API behaves: request rate, errors, latency, slowest routes, database health and which devices call. It counts HTTP requests only and never reads health data.

- **Dashboard:** `/observability` (also in the sidebar) with a server-sent-events stream that falls back to 2-second polling.
- **Prometheus:** `GET /metrics`.
- **Routes:** `GET /api/observability/summary`, `GET /api/observability/stream`, `POST /api/observability/reset`.
- **Privacy:** only hashed labels are stored (`usr_`, `anon_`, `dev_` plus 8 hex characters). No cookies, IPs, emails or health values.
- **Memory only:** counters live in one process and reset on restart, so run a single worker.

**It is admin only.** A request passes if it has a valid sign-in session whose email is in `ROOTTRACE_ADMIN_EMAILS` (comma separated), or it sends `ROOTTRACE_OBSERVABILITY_TOKEN` as `Authorization: Bearer ...` or `X-Observability-Token` (for Prometheus and scripts). Otherwise it gets 401 or 403. In development (`ENV=development`) with neither variable set, a request from the same machine is allowed. In production, set at least one variable or nobody gets in. The 401s you see for `GET /api/auth/me` from signed-out tabs are the normal "am I signed in?" check, not server errors.

## Hosting

The public test deployment at **https://roottrace.xyz** runs on one EC2 server with PostgreSQL on Neon. It started in a fresh schema namespace (`ROOTTRACE_SCHEMA_PREFIX`) with zero regular accounts, and the previous namespace was kept for rollback. Hosted smoke checks passed for the landing and health pages, the `www` redirect, policy pages, the Google sign-in redirect, a secure Judge Demo session, Graph, Insights, protected metrics and live telemetry. [`deploy/`](deploy/) holds the files for a single Ubuntu server: a Caddy config that serves `frontend/dist` and proxies `/api/*`, `/health` and `/metrics` to the backend, and a systemd unit that runs Uvicorn with one worker.

```bash
cd frontend && npm install && npm run build      # produces frontend/dist
# set ENV=production and the settings below in the server's .env (mode 0600)
sudo systemctl enable --now roottrace
```

Checklist:
- **One Uvicorn worker.** More workers split the demo clock, rate limiter and telemetry.
- **Same origin.** Serve the site and `/api` from one domain so the `HttpOnly` session cookie works. If you split domains, set `FRONTEND_ORIGINS`, `ROOTTRACE_COOKIE_SAMESITE` and `ROOTTRACE_COOKIE_SECURE`, or add an `/api/:path*` rewrite (see `frontend/vercel.json`).
- **Do not buffer** `/api/observability/stream`. The backend already sends `X-Accel-Buffering: no`; Caddy honours it. Behind Nginx also keep `proxy_http_version 1.1` and a long `proxy_read_timeout`.
- **Set the observability variables** (above), plus `ENV=production`.
- **Set `FRONTEND_URL`** to the canonical https address, and use secure cookies.
- **Google redirect URIs** must use your real domain and match exactly.
- **Fresh start:** point `ROOTTRACE_SCHEMA_PREFIX` at a new prefix to begin with an empty workspace; the old data stays under its old prefix.
- Database, AI and voice keys come from the server's `.env`. Never commit it.

## API

All `/api/*` data routes need the sign-in cookie. Exact response shapes are in [`contracts/api.md`](contracts/api.md) and [`contracts/sample_*.json`](contracts/). Interactive docs are at http://localhost:8000/docs.

| Route | What it does |
|---|---|
| `POST /api/auth/register` · `/login` · `/logout` · `/demo` · `GET /api/auth/me` · `/api/auth/google/*` | Sign-in (`/demo` logs in the demo user) |
| `GET /api/graph` | Timeline trunk, change events, branches, knowledge |
| `GET /api/branches/{id}` | One investigation: question, ranked explanations, experiment, evidence |
| `GET /api/records/{id}` | One raw record with its source and how it was normalised |
| `POST /api/experiments/{id}/lock` | Lock an experiment's success rule (enforced by a database trigger) |
| `POST /api/demo/advance` · `/api/demo/reset` | Judge Demo only: run the experiment replay, or go back to 20 Nov |
| `GET /api/insights` | Every number for Insights, Profile and Data & help |
| `POST /api/import/apple-health` · `/api/import/health-data` | Import an Apple Health export, or Apple / Health Connect files |
| `POST /api/ask` | Cited AI answer with `red_flag`, `hypotheses`, `dropped_claims`, `sent_to_ai` |
| `POST /api/branches` · `/api/branches/preflight` · `GET /api/branches/history` · `POST /api/branches/{id}/transition` · `GET/POST /api/branches/{id}/drafts` · `GET /api/knowledge` | Create investigations, check for a direct answer first, drafts, resolve or dissolve, replay history |
| `GET/POST /api/branches/{id}/tests` · `.../tests/protocol` · `.../check-ins` · `/finish` · `/cancel` | Daily check-in tests on your branches |
| `GET/PUT /api/branches/{id}/habit` · `/habit/check-ins` · `/habit/status` · `/habit/nudge-now` | Habit branches |
| `GET /api/automation/habits/due` · `POST /api/automation/habits/callback` | n8n reminders (secret-header auth) |
| `GET /api/report/weekly` · `/api/report/weekly/audio/{id}` · `GET /api/export/account` | Cited weekly report with audio, and the account ZIP |
| `GET /api/voice/presets` · `POST /api/voice/synthesize` · `/api/voice/transcribe` | ElevenLabs narration and transcription |
| `GET /api/connect/google/status` · `/start` · `/callback` · `POST /sync` · `/disconnect` | Fitbit / Pixel Watch through the Google Health API |
| `DELETE /api/account/data` | Wipe all of a real account's data (not available for Judge Demo) |
| `GET /api/observability/summary` · `/stream` · `POST /reset` · `GET /metrics` | Admin-only telemetry |
| `GET /health` | Liveness check |

## Settings

Put these in a git-ignored `.env` at the repo root. Never commit values or paste them into a chat.

| Variable | Purpose |
|---|---|
| `ROOTTRACE_DATABASE_URL` | Required. PostgreSQL URL for the app (a Neon URL when hosted). |
| `ROOTTRACE_SCHEMA_PREFIX` | Optional. Prefix for every schema, to start a fresh namespace. |
| `FRONTEND_URL` | The canonical site address, used for sign-in redirects |
| `ROOTTRACE_TEST_DATABASE_URL` | Required for tests. A separate database. |
| `ENV` | `development` (default) or `production`. Production always requires observability credentials. |
| `FRONTEND_ORIGINS` | Extra allowed origins, comma separated (default `http://localhost:5173`) |
| `ROOTTRACE_COOKIE_SAMESITE` · `ROOTTRACE_COOKIE_SECURE` | Session cookie flags for cross-origin or HTTPS hosting |
| `ROOTTRACE_AI_PROVIDER` | `bedrock` (default) or `gemini` |
| `AWS_REGION` · `AWS_BEARER_TOKEN_BEDROCK` | Bedrock region and token (or an AWS profile) |
| `BEDROCK_MODEL_ID` · `BEDROCK_GUARDRAIL_ID` · `BEDROCK_GUARDRAIL_VERSION` | Model (`au.anthropic.claude-sonnet-4-6`) and Guardrail |
| `GEMINI_API_KEY` | Gemini free-tier fallback |
| `ELEVENLABS_API_KEY` · `ELEVENLABS_VOICE_ID` | Voice. `ELEVENLABS_STT_MODEL` and `ELEVENLABS_TTS_MODEL` are optional. |
| `GOOGLE_HEALTH_CLIENT_ID` · `GOOGLE_HEALTH_CLIENT_SECRET` · `GOOGLE_HEALTH_REDIRECT_URI` | Fitbit / Pixel Watch (real Google only) |
| `GOOGLE_AUTH_CLIENT_ID` · `GOOGLE_AUTH_CLIENT_SECRET` · `GOOGLE_AUTH_REDIRECT_URI` | Continue with Google (sign-in only) |
| `ROOTTRACE_TOKEN_KEY` · `ROOTTRACE_TOKEN_KEY_FILE` | Encryption key for stored Google tokens (default: a key file under `data/secrets/`) |
| `ROOTTRACE_N8N_SECRET` · `N8N_NUDGE_WEBHOOK_URL` | Habit reminders through n8n |
| `ROOTTRACE_ADMIN_EMAILS` · `ROOTTRACE_OBSERVABILITY_TOKEN` | Who may open observability |
| `ROOTTRACE_CAFFEINE_PRESENTATION` | `1` shows only the caffeine investigation (Judge Demo). Leave unset normally. |

## Rules that keep it honest

1. **The AI suggests, Python decides, you approve.** Experiment results are computed in Python against the locked rule.
2. **Every AI claim cites record IDs.** Claims whose IDs don't exist or whose numbers don't match are dropped and counted.
3. **Raw data never goes to the AI.** It only gets scrubbed summaries, and you can see exactly what was sent.
4. **Red-flag symptoms skip the AI** (chest pain, fainting, sudden severe headache, trouble breathing, one-sided weakness, self-harm) and show "See a doctor now, or call 112 in an emergency."
5. **Observations are never edited.** A bad reading is excluded with a reason. A database trigger enforces this.
6. **A locked success rule never changes.** Also enforced by a database trigger.
7. **No diagnoses, no medicines, no doses.** With thin data it says "not enough data yet".
8. **Only generated demo data goes in the repo.**
9. **Every number on screen comes from Python**, never written by hand or by the model.

## Project layout

```
backend/
  main.py              FastAPI app, CORS, middleware, mounts every router
  auth/                sign-in: Argon2id passwords, Google PKCE, sessions, rate limiting
  data/                schema, demo generator, queries, importers (Apple, universal), migrations
  analysis/            baselines, change detection, pattern finder, experiments
  routes/              graph, branches and records, experiments and demo clock, insights
  ai/                  Ask, Bedrock and Gemini clients, evidence tools, direct Q&A, citation checks
  privacy/             red-flag gate and scrubbing
  integrations/        branches, drafts, check-in tests, habits, voice, weekly report, export, Google Health
  observability/       telemetry store, SSE and Prometheus routes, admin access gate
  tests/               pytest suite (no network, no paid APIs)
frontend/
  src/api.ts           the only place the UI calls the backend
  src/pages/           landing page, sign-in
  src/components/      graph, investigation panel, insights, history, onboarding, settings
  src/observability/   live telemetry dashboard
  tests/               unit tests for graph layout, evidence and habit parsing
contracts/             API contract and sample JSON, the source of truth for shapes
deploy/                Caddy and systemd files for the hosted demo
docs/                  investor deck and evidence
whackiest/             commit-message and README automation (see below)
CONTEXT.md             full project context and team rules
```

## Tests

```bash
python -m pytest backend                                  # backend (needs the test database)
cd frontend && node --experimental-strip-types --test tests/*.test.ts   # frontend unit tests
cd frontend && npm run build                              # type check and production build
```

Last checked on 2 Dec 2026: **114 backend tests passed** across observability, API contract shapes, database triggers, change detection and analysis; **33 of 33 frontend unit tests passed**; and `tsc -b` passed. The full backend suite is large and slow against a local PostgreSQL, so it was not re-run in full for this README. Run it in the background.

Backend tests mock Bedrock, Gemini, ElevenLabs and n8n, so they never call paid services. They cover contract shapes, the database triggers, change detection, experiments, importers, sign-in, direct answers, citations and observability.

## Team

| Who | Area |
|---|---|
| **Satwik** | Frontend: landing page, sign-in, graph, every screen |
| **Parikshit** | Data, analysis and API routes: PostgreSQL schema and triggers, demo data, change detection, experiments, importers, hosting and observability |
| **Mayank** | AI, privacy and integrations: Bedrock, Presidio, citation checking, ElevenLabs, habits, account export |
| **Presenter** | Pitch deck, video, demo script, Q&A |

## Hackathon timeline

| Date | Milestone |
|---|---|
| 24 Nov | Round 1 submission (deck, repo, video) |
| 25–27 Nov | Final demo polish, live pitch |
| 1–2 Dec | 24-hour hack day: per-account data, real imports, investigation flow with direct answers, AI with provenance, privacy layer, voice, Google Health, account export, observability and hosting |

<!-- whackiest:auto-section:start -->
## Automated Project Profile & Developer Workflow

> Auto-maintained by the **wHACKiest Personalized README Action** · Detected category: **Web Application + Developer Tool & Automation + AI / Machine Learning**

### Repository Snapshot
- **Category Profile:** Web Application + Developer Tool & Automation + AI / Machine Learning
- **Analyzed Footprint:** 207 tracked files across 8 top-level modules
- **Languages:** Python (101), TypeScript (React) (30), TypeScript (19), JavaScript (2), SQL (1)
- **API Surface:** 35 discovered HTTP endpoints
- **Schema & Safeguards:** 23 tables, 9 database triggers
- **AI & Voice Models:** `gemini-3.5-flash-lite`, `scribe_v3`, `eleven_v4_turbo`, `eleven_multilingual_v2`
- **Verification & Guardrails:** Citation provenance verifier (drops uncited AI claims); Safety red-flag bypass gate; LLM guardrails; Statistical PELT change-point detection; PII scrubbing before external AI calls
- **Automated Tests:** 33 test files

### wHACKiest Repository Automation
- **Intelligent Commit Hooks (`.githooks/`):** `commit-msg`, `pre-commit`, `prepare-commit-msg` — analyzes staged diffs, classifies commits into the 9 wHACKiest categories (`whack`, `unbreak`, `polish`, `brainwave`, `experiment`, `blueprint`, `scribble`, `tune`, `checkpoint`), handles mixed/ambiguous changes with split suggestions, and lets developers review/edit before committing.
  - Enable locally: `python -m whackiest install` (or `python -m whackiest commit` for guided commits).
- **Reusable Personalized README Action:** `.github/actions/personalized-readme/action.yml`
- **Automated README Workflow:** `.github/workflows/personalized-readme.yml` (runs on relevant pushes and manual dispatch while preserving existing hand-written documentation).

<sub>Tailored section blueprint for this repository: Overview & Problem Statement · Key Features · System Architecture · Models, Datasets & Evaluation · Tech Stack · Installation & Usage · API Reference · Testing & Verification · Developer Automation & Workflows · Project Structure</sub>
<!-- whackiest:auto-section:end -->

---

<sub>Made for wHACKiest 2026. The demo uses generated data. Not medical advice.</sub>
