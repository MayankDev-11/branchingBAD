---
tags: [roottrace, backend]
updated: 2026-12-01
---
# Backend architecture

Back to [[00 Home]]. Also see [[Database Schema]], [[Analysis Algorithms]] and [[API Routes and Contract]].

Stack: FastAPI, PostgreSQL via `psycopg2-binary` (no ORM, isolated schemas per store/user), pandas, numpy, ruptures (PELT), pytest with TestClient. Imports use the `backend.` package prefix and run from the repo root.

## Layout
```
backend/
  main.py              FastAPI app: CORS, auth router, data routers (need sign-in), / and /health (v0.3.0)
  conftest.py          tests: ROOTTRACE_TEST_DATABASE_URL + per-test isolated schemas (auto-dropped on finish)
  auth/                Satwik's sign-in (moved from his backend/app/auth on 24 Nov)
    database.py        users + sessions tables in PostgreSQL schema `rt_auth`
    dependencies.py    get_current_user (cookie "roottrace_session") -> CurrentUser or 401
    router.py          /api/auth/register, /login, /logout, /me, /demo (demo@roottrace.local)
    security.py        Argon2id hashing, email + password policy
    rate_limit.py      login_rate_limiter: 5 failures -> 429
  data/
    schema.sql         9 PostgreSQL tables + PL/pgSQL triggers (rules 5 and 6)
    db.py              connect(store), user_health_store(user_id), initialize(), init_schema(), loads, dumps
    metrics.py         METRICS registry (20 metrics), TRUNK_METRICS, DETECT_METRICS, num(), change_label()
    generate_demo.py   90-day seeded demo + 2 branches; build(conn)
    store.py           DemoStore singleton `store` (`rt_demo`) + `health_connection(user)` (`rt_demo` vs `rt_user_<hash>`)
    queries.py         build_graph (nullable trunk metrics for partial days), build_branch, build_record, build_experiment, experiment_rank, get_records
    import_apple_health.py   see [[Apple Health Importer]]
    migrate_legacy.py  one-time read-only offline transfer from legacy SQLite/audio files to PostgreSQL
  analysis/
    series.py          OPS, to_date, iso, days, load_frame, load_series (excluded rows always dropped)
    baselines.py       get_baseline(conn, metric, on_date, respect_changes=True, clock=None); mad()
    change_detection.py detect_changes(series), refresh_change_events(conn, clock)
    patterns.py        fmt, summarize_metric, compare_periods, find_patterns
    experiments.py     ExperimentError, window, branch_window, progress, evaluate, lock_experiment, conclude_finished
    state.py           branch_patterns, refresh_evidence, refresh_state(conn, clock)
  routes/
    graph.py           GET /api/graph (account-scoped via health_connection)
    branches.py        GET /api/branches/{id}, GET /api/records/{id} (account-scoped, 404s)
    experiments.py     POST /api/experiments/{id}/lock, /api/demo/advance (403 for non-demo), /api/demo/reset (403 for non-demo)
  tests/               test_api, test_contracts, test_schema_triggers, test_analysis, test_apple_health, test_auth, test_insights, test_legacy_migration
```
Deleted earlier (pre-contract, unused): `backend/generators/`, `backend/schemas.py`.

## Metrics registry (`metrics.py`)

| key | prefix | unit | device / source | notes |
|---|---|---|---|---|
| sleep_min | sl | minutes | iPhone 15 Pro / src_a1 apple_health_export.xml | trunk |
| steps | st | steps | iPhone 15 Pro / src_a1 | trunk |
| water_ml | wt | ml | Manual entry / src_c3 manual_checkins.sqlite | trunk |
| headache | hd | event (binary) | Manual entry / src_b2 | outcome |
| screen_late_min | sc | minutes | iPhone / src_d4 screen_time_export.csv | detected, not on trunk |
| caffeine_pm | cf | flag (binary) | Manual / src_c3 | |
| lights_out | lo | minutes after 12:00 noon (690 = 11:30 PM) | iPhone / src_a1 | |
| mood | md | score 1-5 | Manual / src_c3 | |

- Plus 12 Apple Watch / Health metrics (`active_energy_kcal` `ae`, `basal_energy_kcal` `be`, `distance_km` `ds`, `exercise_min` `ex`, `stand_min` `sm`, `flights_climbed` `fl`, `heart_rate_bpm` `hr`, `resting_hr_bpm` `rh`, `hrv_ms` `hv`, `audio_db` `au`, `vo2_max` `vo`, `body_mass_kg` `bm`) — candidate list for trimming down to the highest-signal Watch metrics.
- `TRUNK_METRICS = (sleep_min, steps, water_ml, resting_hr_bpm, hrv_ms, active_energy_kcal, exercise_min)` and `DETECT_METRICS` adds `screen_late_min`.
- `num()` returns whole numbers as int so the JSON matches the contract (315, not 315.0).

## Request flow
1. Account-aware routes open `health_connection(user)`:
   - **Judge Demo (`is_demo=True`)** uses `store.connection()` (`rt_demo`, rebuilt from seed 42 on first request, clock starting 2026-11-20).
   - **Real accounts (`is_demo=False`)** use `connect(user_health_store(user.id))` (`rt_user_<hash>`), starting with 0 observations and zero demo data.
2. `queries.build_*` produce the exact contract shapes (with `null` for unlogged trunk metrics on real accounts' partial days). Evidence lists are capped at 20 rows.
3. `store.advance(n)` moves the Judge Demo clock (clamped to DEMO_END 2026-11-22) and runs `refresh_state`. Real accounts receive `403` on `/api/demo/advance` and `/api/demo/reset`.

## Functions for Mayank's six AI tools
`queries.build_branch` (get_branch), `patterns.summarize_metric`, `patterns.compare_periods`, `patterns.find_patterns` (via `state.branch_patterns`), `baselines.get_baseline`, `queries.get_records`. Bedrock Ask uses these tools over demo evidence, while **Bedrock New Branch** (`backend/integrations/bedrock_drafts.py`) queries the signed-in account's own `health_connection(user)` (`rt_demo` or `rt_user_<hash>`) over a 60-day window. See [[Mayank AI Integration]].

## Added after 24 Nov
```
backend/ai/            ask.py, bedrock.py (shared boto3 client, AWS_REGION default ap-south-1),
                       gemini.py (ranking, drafts, translation), evidence.py, demo_questions.py,
                       knowledge_catalog.py (topics, off-topic/medical checks), requirements.txt
backend/privacy/       questions.py: red flags (English, Hindi, Kannada) and scrubbing
backend/integrations/  routes, branches, bedrock_drafts, branch_drafts, branch_evidence,
                       workspace_tests, habits (PostgreSQL habit engine + n8n Telegram),
                       voice, weekly, account_export, knowledge_store, connect, google_health,
                       google_health_sim, tests/ (test_bedrock_drafts, test_habits, ...)
backend/analysis/insights.py, backend/routes/insights.py
whackiest/             reusable zero-dependency Brownie Challenge 1 toolkit (commit_classifier,
                       hooks_runner, readme_analyzer, readme_generator, llm, cli, tests/)
                       + .githooks/, .pre-commit-hooks.yaml, .whackiest.json, .github/actions/
```
`backend/main.py` mounts `auth_router`, `graph_router`, `branches_router`, `experiments_router`, `insights_router`, `workspace_router`, `workspace_tests_router`, `habits_router`, `integrations_router`, `voice_router`, and `google_health_router`.

