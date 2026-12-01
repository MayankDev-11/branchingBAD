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
| `GET /api/insights` | numbers + `metric_series` for the Insights, Profile and Data pages (account-scoped) |
| `POST /api/import/apple-health?filename=` | upload an Apple Health export into `rt_user_<hash>` and run change detection |
| `POST /api/experiments/{id}/lock` | lock the success criterion; 409 after the start date |
| `POST /api/demo/advance` `{"days": n}`, `POST /api/demo/reset` | Judge Demo clock only (`403` for non-demo accounts) |
| `POST /api/ask` `{"branch_id", "question"}` | see [[Mayank AI Integration]]; 422 for off-topic or untracked, 503 if the AI is unavailable |
| `GET /api/report/weekly`, `GET /api/report/weekly/audio/{audio_id}`, `GET /api/export/account` | weekly report + cached audio stream; account ZIP with linked HTML and CSVs |
| `POST /api/branches`, `GET/POST /api/branches/{id}/drafts`, `POST /api/branches/{id}/transition`, `GET /api/branches/history`, `GET /api/knowledge` | user-created branches, Bedrock/Gemini drafts (`provider`, `guidance`, `draft_summary`, `comparison`, `paired_days`, `sent_to_ai`), optional `resolution` (`user_note` → `completed_test` → `status_only`) |
| `/api/branches/{id}/tests...` | daily check-in tests ([[Latest Changes]]) |
| `GET/PUT /api/branches/{id}/habit`, `POST .../habit/check-ins`, `.../habit/status`, `.../habit/nudge-now` | Habit Branch config, check-ins, status updates, and on-demand n8n nudge |
| `GET /api/automation/habits/due`, `POST /api/automation/habits/callback` | machine-to-machine n8n Telegram scheduler & callback (`X-RootTrace-Secret`) |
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
