---
tags: [roottrace, setup, windows]
updated: 2026-12-01
---
# Environment setup (Windows PC)

Back to [[00 Home]]

## Python
- `.venv` at the repo root uses **Python 3.12** (`C:\Program Files\Python312`). ruptures has no wheel for Python 3.14, so never rebuild with 3.14.
- uvloop does not build on Windows. `requirements.txt` has `uvloop==0.23.0; sys_platform != "win32"`.
- Extra packages added 24 Nov: `argon2-cffi`, `argon2-cffi-bindings`, `cffi`, `pycparser` (for sign-in). `defusedxml` was already there; the importer uses it.
- Install: `.venv\Scripts\python.exe -m pip install -r requirements.txt`

## Run
```powershell
# backend, from the repo root
.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --port 8000
# tests (either folder works thanks to backend/conftest.py)
.venv\Scripts\python.exe -m pytest backend
# frontend
npm --prefix frontend install
npm --prefix frontend run dev     # http://localhost:5173
```
- The frontend calls `/api/...` on its own origin; `frontend/vite.config.ts` proxies `/api` to `http://localhost:8000`. That makes the HttpOnly session cookie same-origin.
- Open http://localhost:5173, then **Explore Judge Demo** on the landing page.
- Type-check and build: `npx tsc -b` and `npx vite build` inside `frontend/` (both pass on 1 Dec; there's only a chunk-size warning).

## Database (PostgreSQL — SQLite removed in PR #19)
- Local PostgreSQL runs two databases: one for the app (`ROOTTRACE_DATABASE_URL`) and one for pytest (`ROOTTRACE_TEST_DATABASE_URL`).
- Schemas (`rt_auth`, `rt_demo`, `rt_user_<hash>`, `rt_workspace`, `rt_connections`, `rt_audio`) are created automatically on first use.
- Tests (`backend/conftest.py`) use `ROOTTRACE_TEST_DATABASE_URL` with isolated `test_*` schemas that are dropped automatically on session finish.
- One-time offline legacy transfer (if migrating old SQLite files): `python -m backend.data.migrate_legacy <kind> <path>`.
- Planned for online deployment: switch `ROOTTRACE_DATABASE_URL` to a hosted **Neon** direct PostgreSQL URL + connection pooling (keeping `ROOTTRACE_TEST_DATABASE_URL` local).

## Settings (`.env` at the repo root, git-ignored)
There is no `.env.example` in the repo. Create `.env` yourself and ask a teammate **privately** for any shared values. Never paste values into a note, a chat or a commit.

| Name | For |
|---|---|
| `ROOTTRACE_DATABASE_URL` | Required: PostgreSQL URL for the application database |
| `ROOTTRACE_TEST_DATABASE_URL` | Required for pytest: separate PostgreSQL URL for tests |
| `ROOTTRACE_AI_PROVIDER` | `gemini` (active) or `bedrock` |
| `GEMINI_API_KEY` | Gemini |
| `BEDROCK_MODEL_ID`, `BEDROCK_GUARDRAIL_ID`, `BEDROCK_GUARDRAIL_VERSION` | Bedrock (not live — no AWS credits) |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | voice (paid/missing env voice falls back to premade defaults) |
| `ELEVENLABS_STT_MODEL`, `ELEVENLABS_TTS_MODEL` | optional; defaults `scribe_v3`, `eleven_v4_turbo` |
| `ENV`, `FRONTEND_ORIGINS` | deployment and CORS |
| `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET`, `GOOGLE_HEALTH_REDIRECT_URI` | real Fitbit sign-in only; Judge Demo needs none. Redirect default: `http://localhost:5173/api/connect/google/callback` |
| `ROOTTRACE_TOKEN_KEY` / `ROOTTRACE_TOKEN_KEY_FILE` | optional Fernet encryption key override for Google OAuth tokens |
| `ROOTTRACE_CAFFEINE_PRESENTATION` | `1` = caffeine-only presentation mode (Judge Demo only); leave unset |
