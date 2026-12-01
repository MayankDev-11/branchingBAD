---
tags: [roottrace, backend]
updated: 2026-12-01
---
# Backend architecture

Back to [[00 Home]]. Also see [[Database Schema]], [[Analysis Algorithms]] and [[API Routes and Contract]].

Stack: FastAPI, plain `sqlite3` (no ORM), pandas, numpy, ruptures (PELT), pytest with TestClient. Imports use the `backend.` package prefix and run from the repo root.

## Layout
```
backend/
  main.py              FastAPI app: CORS, auth router, data routers (need sign-in), / and /health (v0.3.0)
  conftest.py          tests: ROOTTRACE_DB + ROOTTRACE_AUTH_DB_PATH -> temp dir; fixtures fresh_store, demo_conn
  auth/                Satwik's sign-in (moved from his backend/app/auth on 24 Nov)
    database.py        users + sessions tables, lazy schema; file backend/data/roottrace_auth.db
    dependencies.py    get_current_user (cookie "roottrace_session") -> CurrentUser or 401
    router.py          /api/auth/register, /login, /logout, /me, /demo (demo@roottrace.local)
    security.py        Argon2id hashing, email + password policy
    rate_limit.py      login_rate_limiter: 5 failures -> 429
  data/
    schema.sql         9 tables + triggers (rules 5 and 6)
    db.py              connect(path), init_schema(conn), loads, dumps
    metrics.py         METRICS registry, TRUNK_METRICS, DETECT_METRICS, num(), change_label()
    generate_demo.py   90-day seeded demo + 2 branches; build(conn)
    store.py           DemoStore singleton `store`: reset(), connection(), advance(n), clock
    queries.py         build_graph, build_branch, build_record, build_experiment, experiment_rank, get_records
    import_apple_health.py   see [[Apple Health Importer]]
  analysis/
    series.py          OPS, to_date, iso, days, load_frame, load_series (excluded rows always dropped)
    baselines.py       get_baseline(conn, metric, on_date, respect_changes=True, clock=None); mad()
    change_detection.py detect_changes(series), refresh_change_events(conn, clock)
    patterns.py        fmt, summarize_metric, compare_periods, find_patterns
    experiments.py     ExperimentError, window, branch_window, progress, evaluate, lock_experiment, conclude_finished
    state.py           branch_patterns, refresh_evidence, refresh_state(conn, clock)
  routes/
    graph.py           GET /api/graph
    branches.py        GET /api/branches/{id}, GET /api/records/{id} (404s)
    experiments.py     POST /api/experiments/{id}/lock, /api/demo/advance (days 1..365), /api/demo/reset
  tests/               test_api, test_contracts, test_schema_triggers, test_analysis, test_apple_health, test_auth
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

- `TRUNK_METRICS = (sleep_min, steps, water_ml)` are drawn on the homepage.
- `DETECT_METRICS` adds `screen_late_min`.
- `num()` returns whole numbers as int so the JSON matches the contract (315, not 315.0).

## Request flow
1. The route opens `store.connection()`. The first call per process runs `store.reset()`, which builds the demo DB from seed 42.
2. Clock = `store.clock`, which starts at 2026-11-20. **Nothing dated after the clock is ever returned.**
3. `queries.build_*` produce the exact contract shapes. Evidence lists are capped at 20 rows.
4. `store.advance(n)` moves the clock (clamped to DEMO_END 2026-11-22) and runs `refresh_state`. That recomputes change events, scores finished experiments, concludes the branch and inserts knowledge.

## Functions for Mayank's six AI tools
`queries.build_branch` (get_branch), `patterns.summarize_metric`, `patterns.compare_periods`, `patterns.find_patterns` (via `state.branch_patterns`), `baselines.get_baseline`, `queries.get_records`. See [[Mayank AI Integration]].

## Added after 24 Nov
```
backend/ai/            ask.py, gemini.py (ranking, drafts, translation), evidence.py, demo_questions.py,
                       knowledge_catalog.py (topics, off-topic checks)
backend/privacy/       questions.py: red flags (English, Hindi, Kannada) and scrubbing
backend/integrations/  routes, branches, branch_drafts, branch_evidence, workspace_tests, voice, weekly,
                       obsidian, knowledge_store, connect, google_health, google_health_sim
backend/analysis/insights.py, backend/routes/insights.py
```

