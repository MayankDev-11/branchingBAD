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

## Databases (all git-ignored by `*.db`)

| File | Holds | Override |
|---|---|---|
| `backend/data/roottrace.db` | demo health data, rebuilt from seed 42 on first request | `$ROOTTRACE_DB` |
| `backend/data/roottrace_auth.db` | users and sessions | `$ROOTTRACE_AUTH_DB_PATH` |
| `backend/data/apple_health.db` | default target of the importer | |

Tests point both env vars at a temp dir (`backend/conftest.py`).

## Settings (`.env` at the repo root, git-ignored)
There is no `.env.example` in the repo. Create `.env` yourself and ask a teammate **privately** for any shared values. Never paste values into a note, a chat or a commit.

| Name | For |
|---|---|
| `ROOTTRACE_AI_PROVIDER` | `gemini` (demo) or `bedrock` |
| `GEMINI_API_KEY` | Gemini |
| `BEDROCK_MODEL_ID`, `BEDROCK_GUARDRAIL_ID`, `BEDROCK_GUARDRAIL_VERSION` | Bedrock (not live) |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | voice |
| `ELEVENLABS_STT_MODEL`, `ELEVENLABS_TTS_MODEL` | optional; defaults `scribe_v3`, `eleven_v4_turbo` |
| `ENV`, `FRONTEND_ORIGINS` | deployment and CORS |
| `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET`, `GOOGLE_HEALTH_REDIRECT_URI` | real Fitbit sign-in only; Judge Demo needs none. Redirect default: `http://localhost:5173/api/connect/google/callback` |
| `ROOTTRACE_DB`, `ROOTTRACE_AUTH_DB_PATH`, `ROOTTRACE_IMPORT_DB`, `ROOTTRACE_WORKSPACE_DB`, `ROOTTRACE_CONNECTIONS_DB`, `ROOTTRACE_GOOGLE_HEALTH_DIR`, `ROOTTRACE_TOKEN_KEY` | optional path and key overrides |
| `ROOTTRACE_CAFFEINE_PRESENTATION` | `1` = caffeine-only presentation mode; leave unset |
