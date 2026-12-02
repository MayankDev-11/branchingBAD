---
tags: [roottrace, decisions]
---
# Decisions and fixes log

Back to [[00 Home]]

## Decisions
- **Layout:** keep `backend/` rather than `backend/app/` (team agreed). Satwik's `backend/app/auth` moved to `backend/auth`.
- **Shape-first:** every route was made to match the samples exactly before adding logic, so the frontend never breaks.
- **Demo DB** is rebuilt from seed 42 on the first request and on `/api/demo/reset`, so the demo always starts the same.
- **Confidence is never stored.** It's computed from counts each time (rule 9).
- **Samples not regenerated:** the doc asked to regenerate `contracts/sample_*.json` from real data. That wasn't done, because it would change the frontend mock copies. Shapes match; only values differ (e.g. 60% vs 72%).
- **Data routes need sign-in** since `combined-ui`, matching Satwik's design. Tests sign in via `/api/auth/demo`.
- **Apple Health import** runs via both `POST /api/import/apple-health` (into the signed-in user's own PostgreSQL schema `rt_user_<hash>`) and CLI (`rt_apple_cli`), separate from `rt_demo`.
- **PostgreSQL multi-schema architecture (PR #19):** Kept one PostgreSQL database with isolated schemas (`rt_auth`, `rt_demo`, `rt_user_<hash>`, `rt_workspace`, `rt_connections`, `rt_audio`) instead of separate databases per user, so cloud hosts like Neon can pool cleanly. Unified Apple Health and Google Health per user in `rt_user_<hash>` (returning `null` for unlogged metrics) so all of a user's wearables feed one timeline while Google `disconnect(delete_data=true)` deletes only Google rows.
- **AI providers & n8n (updated 1 Dec):** Both Amazon Bedrock (`ROOTTRACE_AI_PROVIDER=bedrock`, default; shared `backend/ai/bedrock.py` reading `AWS_REGION` default `ap-south-1`, Guardrails + Presidio scrubbing) and Gemini free tier (`ROOTTRACE_AI_PROVIDER=gemini`) are wired; Satwik also built the PostgreSQL Habit Branch + n8n Telegram reminder workflow (`backend/integrations/habits.py`). AWS hosting/S3 remain not live.

## Bugs hit and fixes
- **uvloop won't build on Windows:** added a platform marker.
- **ruptures has no Python 3.14 wheel:** rebuilt the venv on 3.12.
- **Contract checker failed on a nullable `end_date`:** path-based NULLABLE check runs before the type check.
- **Dates came out as `2026-11-03T00:00:00`** (pd.Timestamp is a datetime): `to_date` checks datetime first.
- **A water change event showed on the trunk** (the frontend labels every event "sleep …"): made November water normal except the low days.
- **Sleep delta was −46:** changed 11-06 from 402 to 399, giving **−47**.
- **exp_0 came out not_supported** with a count criterion (10/14): switched to `mean_above` 420.
- **Caffeine effect was 33**, which would read "about 35": set CAFFEINE_COST to 29, giving "about 30".
- **A pattern with k=0 showed only its control claim:** the main claim is always included.
- **Raw-MAD threshold false-alarmed on noise:** added MAD_SCALE 1.4826.
- **Planted-drop test expected −50 but the sample gave −35:** the test compares with the actual median difference.
- **Importer:** an SQLite LIKE pattern with `\_` matched nothing (no ESCAPE clause), so it now uses plain `prefix_%`.
- **PowerShell `git commit -m` broke on quotes:** use `-F file`.
- **Reset button sent advance(0) → 422:** `api.ts` calls `/api/demo/reset` for 0.
- **TestClient without `with` skips lifespan,** so the login tables were missing: the schema is now created lazily in `get_connection`.

## Later
- **Gemini "high demand" 503:** try 3 times (1 s, 2 s waits), then a "Retry question" button.
- **Smooth scroll jumped** with Windows animation effects off (Chrome reports reduced motion): the landing page now always glides.
- **Legacy Fitbit Web API is off:** built on the Google Health API v4 instead.
- **Fitbit in the demo without a watch:** a simulated Google, only for the Judge Demo account, feeding the real import code.
- **Env files:** all git-ignored; no `.env.example` in the repo. Setting names are in [[Environment Setup]].
- **Custom branches overlapped `br_1` twigs and each other on the same date (`layoutengine`):** moved placement into `frontend/src/components/graph/layoutEngine.ts` (`computeBranchLayout`, `computeResolutionPositions`) using exact `nodeOrigin={[0.5, 0.5]}` AABBs, single-tier `alternatingY(side, 1)` (`245`/`695`), uniform `STEM_DX = 160`, `BRANCH_GAP_X = 96`, `COLLAR_STAGGER_X = 56`, and `zIndex: -1` on `cross-mycelium` edges behind `zIndex: 2` cards. Chose horizontal trunk spacing over multi-tier vertical stacking so branch stems never overextend.
- **Long voice titles & zoom floor (`layoutengine`, PR #18):** capped `BranchHubNode` title width with `max-w-[320px] truncate` + `title` tooltip (`CustomNodes.tsx`) and lowered `SmoothZoomControls.tsx` min wheel zoom from `0.28` to `0.16` to match `MIN_GRAPH_ZOOM`.
- **ElevenLabs paid env voice (PR #18):** if `ELEVENLABS_VOICE_ID` returns 402/404, `voice.py` and `weekly.py` fall back to the premade default voice.
- **Data & Help 60-week bar chart bug (PR #19):** `SecondaryViews.tsx` used fixed `bw = slotW - 14`, which went negative on 60-week Apple exports and hid all bars; switched to proportional bar width and label stepping.
- **Bulk Apple Health import speed (PR #19):** switched `_flush_raw` from `executemany` to `psycopg2.extras.execute_values` (~5.5s for 138k XML records).
- **Public pages redesign (PR #20, Mayank) & evidence day chips (PR #21, Satwik):** refreshed landing/auth pages + themed `RootTraceMark`, and added paired day chips via `evidenceMeta.ts` in `InvestigationPanel.tsx`.
- **New-account `GET /api/graph` 500 DDL race:** When a brand-new account loaded `/api/graph` and `/api/insights` in parallel, `to_regclass('observations')` in `backend/data/db.py` could still report `None` after `pg_advisory_xact_lock` released and re-run `CREATE TRIGGER` (`DuplicateObject`). Fixed by checking `pg_class` + `pg_namespace` directly in `current_schema()` inside `db._table_exists()` and switching all triggers in `schema.sql` and `workspace_tests.py` to idempotent `CREATE OR REPLACE TRIGGER`.

## 2026-12-01 landing and signup updates

Keep the opening green hero full-screen with section navigation below it. Both arrows scroll linearly in 340 ms. A text row intercepted clicks near the down arrow's upper rim, so the arrow now sits above it. Account links below the hero return to the top before the form slides in. The 480 ms panel animation slows near the end.

## 2026-12-01 Brownie Challenge 1 (`feat/brownie-challenge`)
- **Pure Python stdlib toolkit (`whackiest/`):** Built with zero third-party runtime dependencies (`urllib.request` for optional Gemini/OpenAI/Anthropic/GitHub Models calls) so both Git hooks and the composite GitHub Action run cleanly in any repository without requiring `pip install`.
- **3-hook Git lifecycle:** Wired `pre-commit` (inspects staged diff, handles ambiguity/mixed splits, interactive review, caches by staged tree SHA) + `prepare-commit-msg` (pre-fills editor/message) + `commit-msg` (enforces `<prefix>: <description>` while allowing Merge/Revert commits).
- **Windows Python alias fix:** Hook shims verify candidate Python binaries (`-c "import sys; assert sys.version_info >= (3, 10)"`) rather than trusting `command -v python3` (which matches Windows' non-working Microsoft Store alias).
- **Host-repo domain isolation in README analyzer:** Embedded `whackiest/` analyzer files are excluded from host-repo keyword scanning when application source files exist, preventing self-referential fintech/AI keyword lists from biasing a host repo's detected category.
- **Preservation-first README safety:** Rich existing READMEs default to `preserve-first` mode (updating only the managed `<!-- whackiest:auto-section:start/end -->` block), while `full` mode adapts section blueprints per project archetype (`ai_ml`, `fintech`, `web_app`, `dev_tool`, hybrids) and enforces a post-generation heading & `<!-- whackiest:preserve:start/end -->` guard.

## 2026-12-01 Graph Branch Framing (PR #25) & Habit Branch + n8n Telegram (PR #27)
- **Viewport framing (`daae5e0`):** Moved branch framing into `BranchViewport` (`ResizeObserver`) + `customBranchBounds` (`layoutEngine.ts`) + `viewportForBranch` (`graphMath.ts`) so newly created branches stay visible on 400+ day timelines when the drawer resizes the canvas.
- **Habit storage split (`habits.py`):** Kept habit config/check-ins/notifications in `rt_workspace` while isolating Fernet-encrypted Telegram/WhatsApp/email targets in `rt_connections.habit_channel_links` so notification audit logs (`sent_payload`) never store raw targets. Enforced unique `idempotency_key` and expiring one-use `done_token`/`skip_token` callbacks, plus biometric `auto_verified` check-ins.

## Bedrock investigation decisions (`155171c`)

Claude (`BEDROCK_MODEL_ID` via shared `backend/ai/bedrock.py`, requiring `BEDROCK_GUARDRAIL_ID`/`BEDROCK_GUARDRAIL_VERSION` and `boto3>=1.40,<2` in root `requirements.txt`) chooses the outcome, candidate metrics, direction, and draft order. Python compares paired days over up to 60 days from `health_connection(user)` and requires at least 10 pairs with at least three observations in each of the 4 comparison cells before scoring. Branch closures fall back in priority order `user_note` → `completed_test` → `status_only` for future account-scoped drafts, and `branches.py:_detail()` clears stale scores if reimports remove cited `record_ids`.

New Branch accepts an empty Claude ranking and shows guidance. Unknown selections are discarded individually, and a recognized question with an untracked outcome does not produce factor cards. The prior-day buffer is used for alignment and excluded from reported coverage.

## 2026-12-02 Usability Audit Fixes (`review/product-usability-dec01`)
- **Habit tracking starts strictly on creation day (`habits.py`, `HabitPanel.tsx`):** Pre-creation readings populate `baseline_snapshot` only; `check_ins_14d` marks earlier dates `before_start` (locked), and `_metric_comparisons` reads strictly `date >= created_day` (starting day 1 inclusive) so new habits never show fake deltas before post-start readings arrive. `target_metric`/`target_op` auto-infer from tracked units (`steps`, `km`, `ml`, `kcal`, exercise `minutes`).
- **Real-user Ask isolation (`ask.py`, `evidence.py`, `routes.py`):** Non-demo users now read strictly from `health_connection(user)` and their own `workspace_branches` across both Bedrock and Gemini paths, and demo branch IDs (`br_0`, `br_1`) return `404` for real accounts.
- **Judge Demo Watch metric parity (`generate_demo.py`):** Added 90 daily rows for 6 modern Watch metrics (`active_energy_kcal`, `resting_hr_bpm`, `hrv_ms`, `heart_rate_bpm`, `exercise_min`, `distance_km`) using an isolated `random.Random(9042)` stream so all existing demo IDs, values, and test assertions remain bit-for-bit identical.
- **Voice Rule 4 & Rule 9 hardening (`voice.py`):** `/api/voice/transcribe` runs `is_red_flag` before calling `translate_text` (and re-checks English output), and `/api/voice/synthesize` verifies numeric tokens survive translation.
- **Noisy-sleep change detection (`change_detection.py`):** Rolling baseline window excludes active same-direction run-flagged days when ≥14 clean baseline days remain, preventing MAD inflation from masking real wearable sleep drops.
- **Weekly report & Insights real-user resilience (`weekly.py`, `insights.py`):** `GET /api/report/weekly` returns HTTP 200 with cited `lines` and `audio_url: null` if TTS is unavailable; `GET /api/insights` extends its sleep window back to `shift_date - 14d` (up to 60d) when a shift is older than 28 days and computes candidate headache drivers from `observations` when no branches exist yet.
- **Full account wipe (`DELETE /api/account/data`) & cross-origin cookies (`auth/router.py`):** Real users can wipe all rows across `rt_user_<hash>`, `rt_workspace`, and `rt_connections` (`403` on Judge Demo). Cookie `SameSite`/`Secure` flags now read `ROOTTRACE_COOKIE_SAMESITE` / `ROOTTRACE_COOKIE_SECURE`.

## Signup tour and dissolve state

The onboarding guide spotlights live import and theme controls. The example question and trend are previews. Branch closure applies the returned graph immediately, and the short dissolve only animates a temporary snapshot while the graph is visible.

## Personal timeline and account export

Keep dated change events outside the zoomable branch graph so the timeline stays legible. Serve the account export as a private ZIP with an offline HTML index, stable links to observation IDs, and spreadsheet-safe CSV files.


## Pre-pull UI restoration

The investigation card prioritizes measured pattern scores and distinguishes Claude tracking priority from observed factor frequency.


## 2026-12-02 Direct Q&A Preflight & `workspace_knowledge` Memory (`feat/direct-claude-qa`)
- **Direct Q&A before creating branches (`direct_qa.py`, `routes.py`, `App.tsx`):** `POST /api/branches/preflight` classifies investigation questions into `direct_answer`, `missing_data`, or `investigate`. Direct factual/trend/extreme/comparison questions and unlogged-metric questions return a cited `Answer` in the Ask drawer instead of spawning empty branches, while open-ended `"Why..."` questions create branches normally.
- **Direct Q&A persisted in `workspace_knowledge` (`knowledge_store.py`, `evidence.py`):** Verified cited answers for real accounts upsert into `workspace_knowledge` under deterministic `qa_<sha256[:12]>` IDs (deduplicating repeated questions) using metric-first topic resolution (`direct_qa_topic`). `resolution_context()` uses `LEFT JOIN workspace_branches` (top 3 per topic, 450-char scrubbed notes) so `bedrock_drafts.py` receives both resolved branches and prior direct answers, and `evidence.py` exposes `prior_knowledge` (top 5, topic-prioritized, scrubbed) to Bedrock Ask.

## 2026-12-02 Deck economics use measured AI cost
- Decision: the deck plans on the 399 INR Pro price; the 718.25 INR blended ARPU is shown as unvalidated upside. Retired the 65 INR baseline, the 36.8% saving and the 2,282 INR trial headline (not reproducible). Trial now modelled at about 2,215 INR with explicit assumptions.
- Open: stay on Sonnet 4.6 or evaluate Haiku 4.5; definition of a "call"; caching refactor; Teams seat rules; CAC breakdown.

## 2026-12-02 Observability is in-memory and single-worker
- Decision: telemetry lives in a per-process ring buffer (2000 requests), not the database, so it adds no tables and no load. Cost: counters reset on restart and `--workers 1` is required.
- Decision: the dashboard shows hashed identities only (`usr_`, `anon_`, `dev_` + 8 hex). No raw cookies, IPs, emails, client device headers, URL parameters, or health values. Unknown routes share one metric label.
- Decision: the dashboard's own routes and `/metrics` are not counted, so it cannot inflate its own numbers.
- Decision: `/api/observability/reset` and every other observability route use one shared gate (`require_observability_access`). Secrets stay in `.env` / host settings, not in notes.
- Fixed: observability routes were public. They now need an admin session (`ROOTTRACE_ADMIN_EMAILS`) or a token (`ROOTTRACE_OBSERVABILITY_TOKEN`); the loopback fallback is limited to development when neither is configured. Production launches with a fresh database namespace and a separate operator onboarding step. See [[Observability]].
