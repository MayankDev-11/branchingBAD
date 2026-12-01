---
tags: [roottrace, database]
updated: 2026-12-01
---
# Database schema (`backend/data/schema.sql`, PostgreSQL)

Back to [[00 Home]]

## Multi-schema PostgreSQL architecture
All persistent data lives in **one PostgreSQL database** (`ROOTTRACE_DATABASE_URL`), separated into isolated schemas via `SET search_path TO <schema>` (`backend/data/db.py`):

| Schema | Holds |
|---|---|
| `rt_auth` | `users` (Argon2id passwords, `is_demo`) and `sessions` (7-day HttpOnly cookies) |
| `rt_demo` | Shared 90-day Judge Demo health dataset (9 tables, rebuilt from `seed=42`) |
| `rt_user_<sha256(user_id)[:32]>` | **One private unified health schema per real user** (9 tables + triggers; holds Apple Health, Google Health, and future manual logs; missing metrics stay `null` in API responses) |
| `rt_workspace` | User-created branches (`workspace_branches`, including Bedrock/Gemini draft state & resolution metadata in JSON `payload`), resolution memory (`workspace_knowledge`), daily check-in tests (`workspace_experiment_tests`, `workspace_experiment_check_ins`), and Habit Branch tables (`workspace_habits`, `workspace_habit_check_ins`, `workspace_habit_notifications`), scoped by `user_id` |
| `rt_presentation` | Separate workspace schema copy used when `ROOTTRACE_CAFFEINE_PRESENTATION=1` |
| `rt_connections` | Encrypted Google Health / Fitbit OAuth tokens (`google_health_links`), PKCE states (`oauth_states`), and Fernet-encrypted habit notification channels (`habit_channel_links`: `telegram`\|`whatsapp`\|`email`) |
| `rt_audio` | Cached ElevenLabs weekly report MP3s (`weekly_audio` `bytea`) |
| `pg_temp` | Session-private temporary schema used by Ask synthetic evidence and unit tests |

## 9 health tables (in `rt_demo` and each `rt_user_<hash>`)

| Table | Holds |
|---|---|
| `source_records` | Raw imported values, untouched. `id` = SHA-256(source_id \| recorded_at \| raw_type \| raw_value), so re-imports add nothing. Columns: source_id, source_file, device, raw_type, raw_value, raw_unit, recorded_at, **ended_at** (added 24 Nov for sleep segments; NULL otherwise), imported_at. |
| `observations` | Cleaned daily values, one row per reading (`sl_0071`...). Columns: source_record_id FK, metric, value, unit, date, time, device, source_id, source_file, data_quality 0-1, normalization, is_excluded, exclusion_reason. CHECK: excluded ⇒ reason not null. |
| `notes` | Voice and typed logs (kind voice\|typed). |
| `change_events` | Derived: id ce_N, metric, date (PELT start), detected_on, delta, baseline_median, label, record_ids JSON. |
| `branches` | Investigations: status open\|concluded\|inconclusive, branch_type, start/end date, lane, change_event_id, outcome_metric/op/threshold, outcome_text ("headache days"), control_text. |
| `hypotheses` | label, metric, op, threshold, lag_days, exposure_text, claim_template, control_template, test, test_days. **Confidence is never stored.** |
| `experiments` | description, start_date, duration_days, success_criterion (sentence), criterion (JSON), adherence_rule (JSON), frozen_baseline, locked, locked_at, status draft\|active\|supported\|not_supported\|insufficient_data, outcome JSON, knowledge_template. |
| `evidence` | branch, hypothesis, observation, relation supporting\|counterexample\|confounder. |
| `knowledge` | Lessons merged back to the trunk: statement, confidence low\|medium\|high, record_ids, invalidated_at. |

## Triggers (PL/pgSQL `rt_reject()`, SQLSTATE `23514`)
- `source_records_immutable`: any UPDATE aborts ("source records are immutable").
- `observations_immutable`: an UPDATE of any column except `is_excluded`/`exclusion_reason` aborts ("observations are immutable: exclude a bad reading with a reason instead"). **Rule 5.**
- `lock_criterion`: when OLD.locked = 1, changing locked, locked_at, success_criterion, criterion, adherence_rule, frozen_baseline, hypothesis_id, start_date or duration_days aborts. Status and outcome can still be written. **Rule 6.**
- `lock_requires_criterion_on_update` / `_on_insert`: locking needs a frozen_baseline and locked_at.
- `locked_experiment_not_deleted`: a locked experiment can't be deleted.

All of these are tested in `backend/tests/test_schema_triggers.py`.

## Auth schema (`rt_auth`)
`backend/auth/database.py`: tables `users` (id, full_name, email unique, password_hash Argon2id, data_source, is_demo, created_at) and `sessions` (session_id, user_id, created_at, expires_at; 7 days).

## User workspace schema (`rt_workspace`)
User-created branches, resolution notes (with `resolution_source` and `resolution_test`), Bedrock/Gemini draft payloads (`draft_provider`, `draft_outcome`, `draft_summary`, `draft_guidance`, `bedrock_hypotheses`, `draft_sent_to_ai`), daily check-in tests (`workspace_experiment_tests`, `workspace_experiment_check_ins`), and Habit Branch tracking (`workspace_habits`, `workspace_habit_check_ins`, `workspace_habit_notifications` with unique `idempotency_key` and expiring one-use `done_token`/`skip_token`). Triggers `workspace_test_lock_plan`, `workspace_test_lock_result` and `workspace_test_lock_check_in` stop a locked plan, a result or a saved check-in from changing. One active test per branch.

