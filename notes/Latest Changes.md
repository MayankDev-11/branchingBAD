---
tags: [roottrace, changes]
updated: 2026-12-01
---
# Latest changes: PRs 14-27 & Bedrock New Branch (through 1 Dec)

Back to [[00 Home]]. Combined codebase verified on 1 Dec (`merge/bedrock-and-notes` / `155171c`): **10/10 frontend tests pass** (`layoutEngine.test.ts` + `evidenceMeta.test.ts`), `tsc -b` and `vite build` pass, **24/24 `whackiest/tests`** pass, and backend PostgreSQL tests (`test_insights.py`, `test_habits.py`, `test_bedrock_drafts.py`, etc.) cover all new integrations.

## Voice (PR #14 UI, PR #15 backend, Satwik)
- New defaults: speech-to-text `scribe_v3`, text-to-speech `eleven_v4_turbo` (override with `ELEVENLABS_STT_MODEL` / `ELEVENLABS_TTS_MODEL`). Tests mock ElevenLabs; **these models were not tried live in this check**.
- `GET /api/voice/presets`: 4 voices (Sarah is the default preset; Laura, George, Charlie), quick languages English / Hindi / Kannada, "90+" total.
- `POST /api/voice/synthesize` takes optional `voice_key`, `language_code`, `translate`. With no `voice_key` it uses `ELEVENLABS_VOICE_ID`.
- `POST /api/voice/transcribe` takes an optional `language_code` and returns `text`, `transcript`, `language_code`, `english_text`. Non-English speech is translated to English by the configured AI provider (`translate_text` in `backend/ai/gemini.py`).
- Hindi and Kannada red-flag phrases (`MULTILINGUAL_RED_FLAGS` in `backend/privacy/questions.py`). They apply wherever `is_red_flag` is called.
- Frontend: `VoiceControl.tsx` (voice and language picker), language pills in New Branch, "90+ languages" on the landing page.

## Workflows (PR #16, Mayank)
### Daily check-in tests on user-created branches
New `backend/integrations/workspace_tests.py` and UI `WorkspaceTests.tsx`.
- **Review proposed test**, then lock a plan with two yes/no questions (factor, outcome), then one check-in per day, then **finish** or **cancel**.
- To compare: at least **7 days**, at least **3 in each group**. A difference under **10 percentage points** is inconclusive. Other results: pattern observed, or opposite pattern. It states association only.
- Database triggers lock the plan, the result and every saved check-in.
- Routes: `GET /api/branches/{id}/tests/protocol`, `GET|POST /api/branches/{id}/tests`, `POST .../{test_id}/check-ins`, `/finish`, `/cancel`. Samples: `contracts/sample_workspace_test*.json`.
- **Demo limit:** check-in dates run from the test's start to today by the **real calendar**, not the demo clock. A test started during a demo **cannot be finished in that demo**. Show the locked plan and one check-in only.

### Ask and branch creation are stricter
- Off-topic questions and outcomes we don't track return **422** with a helpful message. Medicine and dose questions do too.
- An unknown `branch_id` returns 404.
- "What next" and "summarize the evidence" on a user-created branch are answered locally, with no AI call.
- The "Retry question" button appears only for errors worth retrying (network, 429, 5xx).
- Creating an investigation with an off-topic title (and no factors picked) returns 422.
- New topics: focus, stress, sleep quality, digestive discomfort, exercise recovery. They have no demo readings, so they get tracking plans, not scores.
- Comparisons need at least 3 days in each group; scores look back 21 days, then 60. Factors named in the question come first. If Gemini fails, the local suggestions stay on screen.

### Dashboard and graph
- The demo clock button is now **Run to experiment result** (under "Experiment replay"), then **Reset replay**. The "+10 days" wording in `README.md` is out of date.
- The graph is reframed on load (zoom 0.52-0.74). **Evidence Links** (was "Shared Link") is **off** by default; it links factors that share records or a name.
- Resolving or dissolving a branch is animated. Clicking a factor opens the panel on that explanation.

### Presentation mode (not in the README)
`ROOTTRACE_CAFFEINE_PRESENTATION=1` shows **only the caffeine investigation** (`br_0`): no change events, no experiment, and a separate workspace database. **Leave it unset** for the normal headache demo.

### Graph layout engine & voice fallback (PR #18, Satwik)
- **What changed:** Replaced hardcoded `workspaceBranchX` and `timelineNotes` placement in `frontend/src/components/graph/GraphCanvas.tsx` with a pure-frontend layout module `frontend/src/components/graph/layoutEngine.ts` (`computeBranchLayout`, `computeResolutionPositions`).
- **Why:** With 3+ custom branches on the same date and `Evidence Twigs` / `Evidence Links` on, `cb-hub-*` overlapped `br1-exp-*` / `ev-dew-*`, floating `BranchHubNode` title cards overlapped `br0-knowledge`, and `cb-sub-*` extended past `trunkEndX`.
- **Approach (single-tier horizontal spacing):** Every branch stays on Tier 0 (`alternatingY(side, 1)` = `245` above / `695` below `TRUNK_Y = 470`) with uniform `STEM_DX = 160` on custom branches (`hubX = startX + 160`). `br_0` (`-1`) and `br_1` (`+1`) seed each side's `rightmost` X; each open custom branch picks the side with smaller `rightmost` X, clears it by `BRANCH_GAP_X = 96` using exact `nodeOrigin={[0.5, 0.5]}` AABB envelopes (including `BranchHubNode` title width `clamp(180, len*8.2+48, 320)`), staggers trunk collars by `>= 56px` from existing branch starts and `ce_*` nodes, and extends `trunkEndX = Math.max(1960, maxPlacedRightX + 200)`. `timelineResolution` (`kn_br_custom_*`) notes also clear `ce_*` nodes on `TRUNK_Y`.
- **Visual & edge polish:** Fixed `subList.slice(0, 3)` vertical spread calculation; routed `cross-mycelium` edges (`e-mycelium-shared` and `sharedEvidenceEdges` in `sharedEvidence.ts`) at `zIndex: -1` behind `zIndex: 2` card/pill nodes; added `max-w-[320px] truncate` + `title` tooltip on `BranchHubNode` (`CustomNodes.tsx`); lowered `SmoothZoomControls.tsx` minimum wheel zoom from `0.28` to `0.16` to match `MIN_GRAPH_ZOOM`.
- **ElevenLabs paid-voice fallback:** In `voice.py` and `weekly.py`, if an env-configured `ELEVENLABS_VOICE_ID` returns 402/404, synthesis falls back to the premade default voice instead of failing.

### PostgreSQL storage, per-user isolation & Apple Health expansion (PR #19, Parikshit)
- **PostgreSQL migration (Phase 1):** Replaced all SQLite stores and disk MP3 audio cache with isolated PostgreSQL schemas (`rt_auth`, `rt_demo`, `rt_workspace`, `rt_connections`, `rt_audio`, `pg_temp`) preserving Rules 5 & 6 via PL/pgSQL triggers (`rt_reject()`). Added read-only offline transfer CLI (`backend/data/migrate_legacy.py`) and removed legacy local SQLite files.
- **Per-user health isolation (Phase 2):** Unified Apple Health and Google Health into one private schema per user (`rt_user_<sha256(user_id)[:32]>`). New/real accounts (`is_demo = false`) start with 0 observations and zero demo data; `build_graph()` returns `null` for unlogged metrics on partial days; Apple upload runs `refresh_change_events()` and refreshes Data & Help, Insights, and Graph live; Google `disconnect(delete_data=true)` deletes only Google rows while keeping Apple rows; demo clock/reset controls are gated to Judge Demo (`is_demo = true`, `403` otherwise).
- **Apple Health expansion:** Added 12 Watch/iPhone metrics (`active_energy_kcal`, `basal_energy_kcal`, `distance_km`, `exercise_min`, `stand_min`, `flights_climbed`, `heart_rate_bpm`, `resting_hr_bpm`, `hrv_ms`, `audio_db`, `vo2_max`, `body_mass_kg`), switched raw inserts to `psycopg2.extras.execute_values`, and fixed Data & Help weekly SVG bar width scaling for 60+ week exports.

### Public pages & themed logo redesign (PR #20, Mayank)
- Redesigned `LandingPage.tsx`, `AuthPage.tsx`, `roottrace-public.css`, `index.css`, `Sidebar.tsx`, and `RootTraceMark.tsx` with a themed logo and refreshed public styling.

### Evidence day chips (PR #21, Satwik)
- Added `frontend/src/components/panel/evidenceMeta.ts` and updated `InvestigationPanel.tsx` + `App.tsx` (`rangeStart`, `insightDays`) to pair related daily record IDs (e.g., `sl_0071` + `hd_0071`) into readable day chips and structured confidence breakdowns. Added 6 unit tests in `frontend/tests/evidenceMeta.test.ts` (all passing).

### Google Health vitals & activity scopes (`feat/google-health-vitals-scopes`, Parikshit)
- Added `googlehealth.health_metrics_and_measurements.readonly` to Google Health OAuth scopes alongside `sleep` and `activity_and_fitness`.
- Extended `backend/integrations/google_health.py` and `backend/integrations/google_health_sim.py` to import 6 additional daily metrics (`distance_km`, `active_energy_kcal`, `exercise_min`, `heart_rate_bpm`, `resting_hr_bpm`, `hrv_ms`) using 14-day chunking for high-frequency `dailyRollUp` endpoints (`heart-rate`, `active-minutes`, `calories-in-heart-rate-zone`) and graceful 403/404 fallback. Updated README OAuth scope instructions and frontend card copy.

### Adaptive Insights metric charts & landing/signup updates (PR #24, Parikshit & Mayank)
- Added Python-computed `metric_series` to `GET /api/insights` (`backend/analysis/insights.py`): latest 30 recorded days, median/min/max, MAD normal range, latest PELT change event, and clickable provenance IDs for every continuous tracked metric.
- Updated `InsightsView.tsx` with an interactive featured metric chart, metric selector pills, sparkline cards grid, Watch-only adaptive KPI strip, and PELT change-event findings across all tracked metrics.
- Merged `feat/landing-navigation` (full-screen hero, smooth section arrows, optional signup wearable buttons) and fixed the concurrent new-account `GET /api/graph` DDL race (`CREATE OR REPLACE TRIGGER` + `pg_class`/`pg_namespace` check).

### Graph viewport auto-framing (PR #25, Mayank)
- Added `BranchViewport` (`ResizeObserver`), `customBranchBounds` (`layoutEngine.ts`), and `viewportForBranch` (`graphMath.ts`) so newly created or selected investigation branches stay centered on 400+ day timelines when the drawer opens (+1 `layoutEngine.test.ts` test).

### Brownie Challenge 1 & Habit Branch + n8n Telegram Engine (PR #27, Parikshit & Satwik)
- **wHACKiest Toolkit (`whackiest/`, `.githooks/`, `.github/actions/personalized-readme/`, `.github/workflows/personalized-readme.yml`):** Zero-dependency Python 3 pre-commit/prepare-commit-msg/commit-msg Git hooks classifying staged diffs into all 9 wHACKiest prefixes (`whack`, `unbreak`, `polish`, `brainwave`, `experiment`, `blueprint`, `scribble`, `tune`, `checkpoint`) with ambiguity/split handling + reusable GitHub Action that generates/maintains category-adaptive READMEs while preserving human docs (24/24 tests; fired automatically on PR #27 merge as `6530e09`).
- **Habit Branch Engine & n8n Telegram (`backend/integrations/habits.py`, `HabitPanel.tsx`, `NewBranchModal.tsx`, `InvestigationPanel.tsx`):** PostgreSQL habit tables (`workspace_habits`, `workspace_habit_check_ins`, `workspace_habit_notifications`) + Fernet-encrypted `habit_channel_links` in `rt_connections`, biometric auto-verification, idempotent n8n Telegram reminder dispatch with expiring one-use callback tokens, and SQLite → PostgreSQL UI copy fixes (4/4 `test_habits.py` pass).

### Bedrock evidence-backed New Branch drafts (`155171c`, Mayank)
- Added `backend/ai/bedrock.py` (`new_bedrock_client`, `AWS_REGION` default `ap-south-1`), `backend/integrations/bedrock_drafts.py` (two-step Bedrock Converse with `interpret_investigation` and `submit_drafts` forced tools, Presidio scrubbing, Bedrock Guardrails, 60-day account-scoped paired-day comparisons via `health_connection(user)`, up to 3 same-account prior resolutions), optional `resolution` notes (`user_note` → `completed_test` → `status_only`), and `backend/integrations/tests/test_bedrock_drafts.py`.
- Updated `contracts/api.md`, `InvestigationPanel.tsx` (`Claude drafts`/`Gemini drafts`, `Investigation summary`, structured `comparison` & `paired_days`, collapsible citations, optional resolution note), `evidenceMeta.ts` (+7th test in `evidenceMeta.test.ts` → **10/10** frontend tests), `GraphCanvas.tsx`, `types.ts`, and `api.ts`.

## Repo housekeeping (1 Dec)
All env files are git-ignored, and `.env.example` is no longer in the repo. Setting names are in [[Environment Setup]]. **Never put a real key in any committed file.**
