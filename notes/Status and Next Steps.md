---
tags: [roottrace, status]
updated: 2026-12-02
---
# Status and next steps (2 Dec 2026)

Back to [[00 Home]]. Details of the newest work: [[Latest Changes]]. Current goal and priorities: [[Hackathon Plan]].

## Works (on `main`)
- Dashboard graph, investigation panel (with evidence day chips from `evidenceMeta.ts`), redesigned landing/auth pages & themed logo (PR #20), record provenance, Insights, History, Profile, Data & help, with numbers computed in Python.
- **PostgreSQL storage** with triggers for rules 5 and 6 (`rt_auth`, `rt_demo`, `rt_workspace`, `rt_connections`, `rt_audio`, plus unified per-user `rt_user_<hash>` for raw health records); change detection; pattern finder; locked experiments; demo clock (Judge Demo only).
- **Per-user isolation (Phase 2):** Real accounts start with 0 readings and no demo data; Apple Health and Google Health write into the account's own `rt_user_<hash>` schema (missing metrics stay `null`), trigger change detection, and refresh Data & Help / Insights / Graph live. Judge Demo stays on `rt_demo`.
- Ask (Gemini path), red-flag gate, citation validator, "What the AI saw", retry on a busy Gemini.
- New Branch (manual and voice), drafts, resolve / dissolve, daily check-in tests on those branches.
- ElevenLabs voice (4 voices, multilingual), weekly report audio (cached in PostgreSQL), Obsidian ZIP.
- Apple Health import (upload and command line): now imports 18 metrics (sleep, lights out, steps, water, caffeine, headache, active/resting energy, distance, exercise/stand time, flights climbed, heart rate, resting HR, HRV, environmental audio, VO2 Max, body weight) using fast `execute_values` bulk inserts.
- Fitbit / Pixel Watch through the Google Health API (`sleep`, `activity_and_fitness`, `health_metrics_and_measurements` read-only scopes — importing sleep, lights out, steps, distance, active energy, exercise minutes, heart rate, resting HR, and HRV, with 14-day chunking for high-frequency rollups). **Judge Demo uses a built-in simulated Google** (no Google keys needed), labelled SIMULATED. Real accounts use real Google; disconnecting with `delete_data=true` deletes only Google rows and preserves Apple Health records in the same user schema.
- **Habit Branch + Hypothesis Experiment Gating (`feat/universal-habit-parser-and-hypothesis-tracker`, 2 Dec):**
  - `frontend/src/utils/habitIntentParser.ts` + `NewBranchModal.tsx` parse any typed/spoken NL habit (fitness or behavioral) into schedule, time, target, freeform unit (up to 32 chars in `habits.py`), and optional wearable verification.
  - `HypothesisExperimentTracker.tsx` embeds per-hypothesis N=1 tracking inside every Hypothesis Card in `InvestigationPanel.tsx`; premature branch-level promotion is replaced with strict experiment-gated `Sprout Habit Branch →` (only on `supported` hypotheses, with active-habit deduplication via `App.tsx`).
- **Dynamic graph layout engine (Satwik, merged in PR #18):** single-tier dynamic graph layout (`frontend/src/components/graph/layoutEngine.ts`) with exact AABB spacing, trunk collar stagger (`>= 56px`), `zIndex: -1` `Evidence Links` behind `zIndex: 2` cards, `BranchHubNode` title truncation (`max-w-[320px]`), `0.16` min wheel zoom, and ElevenLabs paid-voice fallback to premade defaults.
- Checks on 1 Dec: backend PostgreSQL tests (including concurrent first-load DDL race check, Watch-only Insights `metric_series`, 19 Google Health vitals tests, 4 Habit + n8n tests, and Bedrock draft unit tests), 10/10 frontend tests (`layoutEngine.test.ts` + `evidenceMeta.test.ts`), `tsc -b`, `vite build`, and 24/24 `whackiest/tests` pass. Planned next: first-login onboarding page, natural-language manual logging, replacing Judge Demo data with Parikshit's custom dataset, and switching local PostgreSQL to Neon (direct URL + connection pool) for online deployment.

## Brownie Challenge 3 and hosting

Observability includes live request telemetry, server-sent events, and a Prometheus endpoint. A shared access check protects every endpoint, including Reset. Production telemetry uses route templates and hashed device labels. EC2 uses one Uvicorn worker and Caddy serves the frontend and proxies the API on the same origin. The first public test deployment uses a fresh PostgreSQL schema prefix. See [[Observability]] for configuration and verification.

## Demo questions
Re-checked 1 Dec with the AI stubbed. See [[Mayank AI Integration]].

## Open problems
| Problem | Area / owner |
|---|---|
| **Rule 4 & Rule 9 voice gaps (FIXED 2 Dec):** `/api/voice/transcribe` now checks `is_red_flag` before `translate_text` (returning `red_flag: true` and skipping AI translation) and after translation; `/api/voice/synthesize` checks numeric preservation after translation and falls back to scrubbed source text if any number changes. | voice (done) |
| Presidio is optional for voice. Without it, voice text is scrubbed only by pattern rules plus the user's own name and email, so **other people's names can reach the AI** during translation. (Bedrock Ask and Bedrock New Branch require Presidio + spaCy `en_core_web_sm`.) | privacy (Mayank) |
| **Noisy-sleep change detection (FIXED 2 Dec):** `change_detection.py` now excludes active same-direction run-flagged days from the rolling baseline window when ≥14 clean baseline days remain, verified with 70-min drop / 18-min noise regression tests. | analysis (done) |
| `README.md` still says "+10 days" and doesn't mention presentation mode. | docs |
| Real Google Health sign-in has **never been tested against real Google** (needs OAuth keys). | Parikshit |
| Complete the external HTTPS smoke test and verify the Google OAuth callback in a real test-user session. | team |
| `HistoryReplayView.tsx` still uses static layout coordinates (empty `Records cited:` header fixed 2 Dec). | frontend (Mayank / Satwik) |
| **Ask real-user isolation (FIXED 2 Dec):** `POST /api/ask` now reads strictly `health_connection(user)` and the user's own `workspace_branches` for real accounts (zero demo data leakage across both Bedrock and Gemini paths); demo branch IDs (`br_0`, `br_1`) 404 for real users. | AI (done) |
| **Evidence chip date/value resolution on real imports:** `evidenceMeta.ts` still derives dates from sequential ID integers (`_0070`), which mislabels dates/values when real imports have missing days. Needs Python `record_meta` from `GET /api/branches/{id}` once approved. | frontend + backend |
| **Obsidian ZIP export & Minimal Dashboard UI redesign:** Assigned to Mayank (include `workspace_branches` in `/api/export/obsidian` + Section 3 minimal UI redesign). | Mayank |
| The universal importer accepts Apple Health, Health Connect and CSV. Production Google sign-in and real Google Health provider access still need a separate end-to-end check. | Parikshit / team |

## 2026-12-01 landing, Insights charts, and signup updates

The revised landing navigation and optional signup source buttons (`feat/landing-navigation` through `a48838d`), Google Health vitals scopes, adaptive Insights metric charts, and the new-account `GET /api/graph` concurrency fix are all merged into `main`. Desktop signup testing (selecting/clearing Fitbit, omitting `data_source`, first-load `/dashboard` with zero 500s, empty-state Insights, and Judge Demo Insights charts) passed; a mobile viewport check is still pending.

## 2026-12-01 Brownie Challenge 1 (`feat/brownie-challenge`)
- Implemented the reusable **wHACKiest Intelligent Commit Classification & Personalized README Generator** toolkit in `whackiest/` (pure Python 3 stdlib, zero external runtime dependencies), `.githooks/` (`pre-commit`, `prepare-commit-msg`, `commit-msg`), `.pre-commit-hooks.yaml`, `.whackiest.json`, `.github/actions/personalized-readme/action.yml`, and `.github/workflows/personalized-readme.yml`.
- **Part 1 (Commit Hooks):** Analyzes staged diffs, classifies into all 9 wHACKiest prefixes (`whack`, `unbreak`, `polish`, `brainwave`, `experiment`, `blueprint`, `scribble`, `tune`, `checkpoint`), handles companion tests/docs vs truly mixed/ambiguous commits (alternatives + split commands), lets developers review/edit/switch categories interactively, and validates format in `commit-msg`. Uses Gemini hybrid refinement on secret-scrubbed diffs when `GEMINI_API_KEY` (or OpenAI/Anthropic/GitHub Models) is configured, with full offline fallback.
- **Part 2 (Personalized README GitHub Action):** Reusable composite action + auto-push workflow that inspects repository contents + hackathon problem statement, classifies project type (`ai_ml`, `fintech`, `web_app`, `dev_tool` + hybrids like `health_tech`), adapts section structure per category, preserves human-written sections and `<!-- whackiest:preserve:start/end -->` blocks, and writes a GitHub Actions Job Summary.
- Verified with 24 automated tests (`pytest whackiest/tests`) covering all 9 prefixes, real Git hook E2E execution on Windows, 4 synthetic project categories, preservation guards, and live RootTrace runs. Installed hooks locally (`core.hooksPath = .githooks`).

## 2026-12-01 Graph Branch Framing (PR #25, Mayank) & Habit Branch + n8n Telegram Engine (PR #27, Satwik)
- **Graph viewport auto-framing (Mayank, PR #25 `daae5e0`):** Added `BranchViewport` (`ResizeObserver`), `customBranchBounds` (`layoutEngine.ts`), and `viewportForBranch` (`graphMath.ts`) so newly created or selected investigation branches stay centered in view even on 400+ day imported timelines and when the investigation drawer opens.
- **Habit Branch Engine & n8n Telegram workflow (Satwik, `feat/habit-branch-n8n` merged in PR #27 `0bc7d9b` + CI README sync `6530e09`):**
  - Backend (`backend/integrations/habits.py`, mounted in `backend/main.py`): PostgreSQL tables (`workspace_habits`, `workspace_habit_check_ins`, `workspace_habit_notifications` in `rt_workspace`; Fernet-encrypted `habit_channel_links` in `rt_connections`), biometric auto-verification, idempotent n8n Telegram reminder dispatch with one-use expiring `done_token`/`skip_token` callbacks, and PII-scrubbed audit payloads.
  - Frontend (`HabitPanel.tsx`, `NewBranchModal.tsx`, `InvestigationPanel.tsx`, `api.ts`, `types.ts`, `App.tsx`, plus SQLite → PostgreSQL copy fixes in `ProtectedRoute.tsx`, `HistoryReplayView.tsx`, `SecondaryViews.tsx`).
  - Verified: 4/4 `backend/integrations/tests/test_habits.py`, 10/10 frontend unit tests, `tsc -b`, `vite build`, and 24/24 `whackiest/tests` all pass.

## 2026-12-01 Bedrock New Branch Drafts (`155171c`, Mayank — integrated on `merge/bedrock-and-notes`)
- **Backend:** Added `backend/ai/bedrock.py` (`new_bedrock_client` reading `AWS_REGION`/`AWS_DEFAULT_REGION`, default `ap-south-1`), `backend/integrations/bedrock_drafts.py` (two-step Bedrock Converse with `interpret_investigation` and `submit_drafts` forced tool schemas, Presidio scrubbing, Bedrock Guardrails, 60-day account-scoped `health_connection(user)` paired-day comparison requiring `>= 10` paired days and `>= 3` in each cell, up to 3 same-account prior resolutions), stale `record_ids` cleanup on reimport in `branches.py`, optional `resolution` notes (`user_note` → `completed_test` → `status_only`), and `backend/integrations/tests/test_bedrock_drafts.py` (12 mock-Bedrock cases). Added `boto3>=1.40,<2` to root `requirements.txt`.
- **Frontend & Contract:** Updated `contracts/api.md`, `InvestigationPanel.tsx` (`Claude drafts`/`Gemini drafts`, `Investigation summary`, `MathExplainerPanel` structured `comparison` + `paired_days`, collapsible citations, optional resolution note), `evidenceMeta.ts` (structured `comparison` parsing + 7th test in `evidenceMeta.test.ts`), `GraphCanvas.tsx`, `types.ts`, and `api.ts`. The Ask flow keeps its own evidence path.
- **Quiet-span trunk compression (`polish/compress-empty-trunk`):** Long imported timelines (`> 120` days) now compress empty stretches (`> 21` days) into compact `220–320px` segments with subtle `··· quiet ···` pills on the trunk (`graphMath.ts`, `layoutEngine.ts`, `CustomEdges.tsx`, `GraphCanvas.tsx`), keeping 90-day Judge Demo identical (**11/11** frontend tests + `tsc -b` + `vite build` + **12/12** `test_bedrock_drafts.py` pass).

## 2026-12-02 Product Usability Audit & Parallel Fixes (`review/product-usability-dec01`)
- **Backend P0/P1/P2 fixes:** Isolated Habit tracking to start strictly on `created_day` (`before_start` for prior dates, post-start deltas only, auto-inferred `target_metric`/`target_op`), removed all demo data leakage from real users in `POST /api/ask` (Bedrock + Gemini), expanded Judge Demo (`generate_demo.py`) with 6 modern Watch metrics (`active_energy_kcal`, `resting_hr_bpm`, `hrv_ms`, `heart_rate_bpm`, `exercise_min`, `distance_km`) without altering the original demo RNG stream, added Rule 4 red-flag pre-translation check + Rule 9 numeric preservation in `voice.py`, expanded `branch_evidence.py` paired lookback from 14d → 60d and removed `"demo readings"` copy, made `GET /api/report/weekly` gracefully return cited text lines with `audio_url: null` on TTS failures, extended `insights.py` sleep-shift window + added real-account auto headache drivers, added & mounted real-user `DELETE /api/account/data`, fixed noisy-sleep change detection in `change_detection.py`, removed unused `SQLAlchemy` from `requirements.txt`, and added env-configurable `SameSite`/`Secure` cookie flags in `backend/auth/router.py`.
- **Frontend targeted bug fixes (no redesign — Mayank owns Section 3 UI & Obsidian ZIP):** Fixed Insights shift badge clipping, x-axis end-label overlap, 6h counterexample dot coloring, and scatter quadrant shading; added `"Investigate this shift"` popover on real-account change events; fixed `Future Growth` trunk label collision, 1280px `Topbar` clipping, and `<768px` mobile sidebar auto-collapse; opened first `open` branch from `Investigations` nav, moved `HabitPanel` above baseline readings in habit drawers, added `before_start` check-in styling, hid empty `Records cited:` in History Replay, fixed empty-account `"NO DATA YET"` badge + copy nits, and wired real-user Danger Zone to `DELETE /api/account/data`.
- **Verification:** **265/265** backend `pytest` tests pass, **11/11** frontend unit tests pass, `tsc -b` and `vite build` pass.

## Signup onboarding and branch closure

New accounts receive the guided tour before settling on the dashboard. The tour can resume after reload during the same browser session. Simulated charts and questions stay in the walkthrough. The dissolve animation no longer controls when the closed branch leaves the live timeline.

## Personal timeline and account export

Data & help shows prior Apple Health uploads after reload and offers a downloadable account archive. Build, browser flow, and PostgreSQL export regression passed.


## Pre-pull UI restoration

The pre-pull branch contains the restored UI for local review before merging.


## 2026-12-02 Direct Claude Q&A, Branch Preflight & Context Persistence (`feat/direct-claude-qa`)
- Added universal Python-grounded direct Q&A (`backend/ai/direct_qa.py`) across all 21 tracked metrics (Watch + lifestyle/symptom signals) supporting 6 direct question types (paired factor-vs-outcome comparison, readings/averages/totals/dates, extremes, trends, change events, account overview) plus honest missing-data answers with tailored suggested questions.
- Added `POST /api/branches/preflight` and wired `+ New Branch` (`App.tsx` + `InvestigationPanel.tsx`) to intercept directly answerable or missing-data investigation questions and display the verified Claude/Python answer in the Ask drawer instead of spawning empty/dead branches (with a `"Create Branch anyway →"` escape hatch).
- Persisted verified direct Claude answers into `workspace_knowledge` (`qa_<hash>` upsert, deduplicated per user+question) and updated `resolution_context()` (`LEFT JOIN` on `workspace_branches`) plus added a `prior_knowledge` tool in `evidence.py` so both future Bedrock branch drafts and Ask calls recall prior direct Q&As alongside resolved branches.
- Verified: **39/39** backend integration tests (`test_direct_qa.py`, `test_knowledge.py`, `test_bedrock_drafts.py`, `test_features.py`), **33/33** frontend unit tests, `tsc -b`, and `vite build` pass.
- **Additional polish & integrations (`feat/direct-claude-qa`):**
  - Centered onboarding tour spotlights on exact target `(cx, cy)` with `ResizeObserver` + `Range` glyph-box measurement (`OnboardingTour.tsx`, `onboarding.css`), moved `Health Changes` right-aligned directly beneath `+ New Branch` / `Speak` (`GraphCanvas.tsx`), removed `Grid` button from `HistoryReplayView.tsx`, and animated only the 3 connected dots during Claude branch submission (`index.css`).
  - Added universal health importer (`backend/data/import_universal.py`, `POST /api/import/health-data`) supporting Apple Health (`.xml`/`.zip`), Android Health Connect (`.zip` SQLite/CSV/JSON), and generic CSV (`.csv`) with smart `auto` continuation-vs-replacement detection (`mode=auto|merge|replace`), PII column stripping, and updated `SecondaryViews.tsx` / `OnboardingTour.tsx` (removed `"coming soon"`).
  - Added PKCE Google Sign-In OAuth 2.0 (`backend/auth/google_oauth.py`, `/api/auth/google/*`, `"Continue with Google"` on `AuthPage.tsx`) without altering existing email/password/demo auth, and allowed `google_health.py` to fall back to `GOOGLE_AUTH_CLIENT_ID`/`SECRET`.
  - Verified: `test_universal_import.py` (2/2), `test_google_signin.py` (4/4), `test_google_health.py` (15/15), `test_apple_health.py` + `test_insights_real_user.py` (25/25), frontend `tsc -b`, `vite build`, and 33/33 unit tests all pass.
