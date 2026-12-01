---
tags: [roottrace, api]
updated: 2026-12-01
---
# API routes and contract

Back to [[00 Home]]. Source of truth: `contracts/api.md` and `contracts/sample_*.json` .

Base URL is `http://localhost:8000`. The frontend calls `/api` through the Vite proxy. Data routes need the session cookie.

| Route | What |
|---|---|
| `GET /api/graph` | timeline (partial days return `null` for unlogged metrics), change events, branches, knowledge — reads `rt_demo` for Judge Demo or `rt_user_<hash>` for real accounts (+ user's workspace branches) |
| `GET /api/branches/{id}`, `GET /api/records/{id}` | branch detail; raw record provenance (account-scoped) |
| `GET /api/insights` | numbers for the Insights, Profile and Data pages (account-scoped) |
| `POST /api/import/apple-health?filename=` | upload an Apple Health export into `rt_user_<hash>` and run change detection |
| `POST /api/experiments/{id}/lock` | lock the success criterion; 409 after the start date |
| `POST /api/demo/advance` `{"days": n}`, `POST /api/demo/reset` | Judge Demo clock only (`403` for non-demo accounts) |
| `POST /api/ask` `{"branch_id", "question"}` | see [[Mayank AI Integration]]; 422 for off-topic or untracked, 503 if the AI is unavailable |
| `GET /api/report/weekly`, `GET /api/export/obsidian` | weekly report + audio; Obsidian ZIP |
| `POST /api/branches`, `.../{id}/drafts`, `.../{id}/transition`, `GET /api/branches/history`, `GET /api/knowledge` | user-created branches |
| `/api/branches/{id}/tests...` | daily check-in tests ([[Latest Changes]]) |
| `GET /api/voice/presets`, `POST /api/voice/synthesize`, `/transcribe` | ElevenLabs voice |
| `/api/connect/google/status`, `/start`, `/callback`, `/sync`, `/disconnect`, `/simulated-consent` | Fitbit / Pixel Watch; the simulated page works only for Judge Demo |
| `/api/auth/register`, `/login`, `/logout`, `/me`, `/demo` | sign-in; cookie `roottrace_session` (HttpOnly, SameSite=Lax) |
| `/`, `/health` | open |

## Contract testing
`backend/tests/test_contracts.py` checks shapes with a strict `type()` comparison against the samples (bool ≠ int, float ≠ int). A NULLABLE map allows null in:
- `branches[].end_date`
- `change_event`
- `experiment`
- `experiment.locked_at`
- `locked_at`

It also checks every cited record id resolves, plus CORS. Test clients sign in first with `client.post("/api/auth/demo")`.

## Frontend conflict resolutions (agreed earlier)
- Frontend fetches `/api/branches/br_1` for sub-branches, so `/api/graph` isn't changed for that.
- In `api.ts`, a hypothesis label falls back with `h.label ?? h.text`.
