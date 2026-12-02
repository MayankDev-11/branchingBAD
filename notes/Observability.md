---
tags: [roottrace, observability, hosting]
updated: 2026-12-02
---
# Observability (live telemetry dashboard)

Back to [[00 Home]]. Hosting context: [[Status and Next Steps]].

## What it is
A live view of how the API is behaving: request rate, errors, latency, slowest routes, database health, and which devices are calling. It counts HTTP requests only. It never reads health data and does not touch the nine rules.

## Backend (`backend/observability/`)
- `telemetry.py`: `TelemetryStore`, a thread-safe in-memory ring buffer (last 2000 requests). Snapshots give RED metrics (rate, errors, duration), a 10-second timeline, latency buckets, per-route and per-status counts, and `check_db_health()` (cached 5 s).
- `router.py`:
  - `GET /api/observability/summary?window_minutes=15` (1 to 1440).
  - `GET /api/observability/stream`: server-sent events (`snapshot` and `update`), with `X-Accel-Buffering: no`.
  - `POST /api/observability/reset`: clears the counters.
  - `GET /metrics`: Prometheus text format.
- `backend/main.py`: an HTTP middleware times every request and records it. It skips `OPTIONS`, `/api/observability/*` and `/metrics` so the dashboard does not count itself.
- Identity is privacy-safe: a session cookie becomes `usr_<8 hex of sha256>`, anonymous callers become `anon_<hash of ip+user-agent>`, n8n calls become `bot_n8n`. No raw cookie, IP, email or health value is stored. The frontend can send an `X-RootTrace-Device-Id` header (`deviceId.ts`), which is hashed before storage. Counters and recent events use the matched route template. Unmatched routes share one label.

## Frontend (`frontend/src/observability/`)
`ObservabilityView.tsx` (inside the dashboard, sidebar item with a live dot), `ObservabilityStandalonePage.tsx` (route `/observability`, outside sign-in), `ObservabilityCharts.tsx`, `useObservabilityStream.ts` (EventSource, falls back to 2 s polling), `deviceId.ts`, `types.ts`. Vite proxies `/metrics` to :8000 as it does `/api`.

## Verification

The release smoke run passed 49 focused backend tests and 33 frontend tests. The Vite production build passed. A separate Uvicorn HTTP smoke test checked secure demo cookies, Graph, Insights, PostgreSQL health, unauthorized and demo-account denial, authorized metrics and reset, and an initial SSE snapshot followed by a request update.

## Reading the numbers
401 on `GET /api/auth/me` from a signed-out tab is normal (the sign-in check). It counts as 4xx, not a server error. Judge the dashboard by `5xx = 0`. Use **Reset Window** before a demo.

## EC2 deployment

- Install `deploy/roottrace.service` as the systemd unit. Start a single Uvicorn worker bound to loopback. Telemetry is in memory and resets on restart.
- Install `deploy/Caddyfile`. It redirects `www` to the apex and proxies `/api/*`, `/health`, and `/metrics` to FastAPI. The API is outside the static compression handler. Caddy flushes `text/event-stream` responses without buffering. The frontend falls back to polling when needed.
- Keep runtime settings in the owner's mode-0600 `.env` on EC2. Set `ENV=production`, the canonical `FRONTEND_URL`, secure cookies, the Neon connection, and the exact registered OAuth callbacks. Keep all credential values outside Git.
- The initial hosted test uses a fresh `ROOTTRACE_SCHEMA_PREFIX`. Existing data stays in its previous namespace. Judge Demo seeds its own generated records on first use.

## Operator access

Summary, stream, reset, and metrics share the same access check. A valid operator session requires a matching email in `ROOTTRACE_ADMIN_EMAILS`. Prometheus or another internal client can send the configured `ROOTTRACE_OBSERVABILITY_TOKEN` as a bearer token. An unauthenticated request returns 401, and a signed-in non-operator gets 403. The local loopback fallback applies only in development with neither credential configured.

Start the fresh namespace with an empty browser allowlist. Add an operator email after verifying account enrollment and ownership. The token stays server-side and is never embedded in the frontend. The browser shows an access-denied message when the API rejects the session.
