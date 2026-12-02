---
tags: [roottrace, log]
---
# Session log

Back to [[00 Home]]

## 2026-11-23/24: first Claude Code session
1. Cloned the repo, made the branch `data`, read CLAUDE/CONTEXT/AGENTS/contracts.
2. Task 1: `/api/graph` serves the contract shape plus CORS, with a contract test. Pushed `488d000`.
3. Parikshit shared the build plan PDF, the frontend-conversation PDF, the work-split share link and the frozen contract for 25 Nov.
4. uvloop failed on Windows → platform marker (`d51c245`). ruptures needs Python 3.12.
5. Tasks 2–6: full data layer (`265c4d6`), 78 tests.
6. Connected the frontend to the backend locally (temporary `USE_MOCK=false`) and sent screenshots; then reverted.
7. Explained what's left: Mayank's code isn't on GitHub; Satwik needs to flip USE_MOCK.
8. Parikshit forwarded Satwik's zip ("they'll send code or push"). Analysis: new, unpushed landing page + login.
9. Built the Apple Health importer (`fe06cd1`), 92 tests. Ran the zip version against the real backend in a scratch copy and sent 5 screenshots.
10. Parikshit asked for these Obsidian notes (local, git-ignored) and forwarded Satwik's request to combine his UI with the backend and rename it to RootTrace. Done on `combined-ui` (`6dc25c4` on data for the git-ignore, then `4e3aeea`). 96 tests pass.

11. Confirmed both branches are pushed. Explained to Parikshit that this is demo-only. On his "Yes, open PR", opened PR #4 `combined-ui` → `main`. He then said "merge it": merged as `95ce8de`, pulled `main` locally, and 96 tests + build pass. All other GitHub branches were already in main. Waiting for Mayank/Satwik to send code.
12. Parikshit asked for smooth nav scrolling + a scroll progress bar on the landing page (done without asking, as he said). Branch `landing-polish` (`338bd98`, pushed, no PR yet). Also fixed the sticky navbar (overflow-x hidden → clip). Full site review found issues listed in [[Status and Next Steps]], waiting for his approval before fixing.
13. He said "fix all 10 + 11 (fonts)". Done on branch `site-fixes` (`1a6353a`, pushed, no PR). Added `/api/insights` and the upload route, rewired every page to real data, fixed the landing story, phone navbar and hover, and bundled the fonts. He also asked what's left for all 3 people; Satwik says he's done.
14. On his "Yes, PR + merge": PR #5 `site-fixes` → main merged as `14b8b24`. Local checkout is on main; 102 tests and the build pass. Started the backend (tab "backend") and the website (tab "website") in his Terminal panel at http://localhost:5173.
15. New Branch: he said leave it for hack day. The glide didn't work on his PC because Windows "Animation effects" is OFF, so Chrome reports prefers-reduced-motion and the code jumped. It now always glides: branch `smooth-scroll-always` (`537658a`), merged via PR #6 (`993ff3c`). The local checkout is on main.
16. He asked for a full README that makes the demo / fake data clear. Written on branch `readme` (`adfb8ed`), merged via PR #7 (`814e9b0`, 25 Nov). The local checkout is on main. It covers the demo warning, story, run steps, walkthrough, status table, architecture, API, importer, rules, layout, env vars, tests, team and timeline.

## 2026-11-26
17. Parikshit shared the ideathon presentation guidelines: **5 min presentation + 2 min Q&A, hard cutoff**, all members on camera, PPT and demo pre-opened, no PPT changes. He also shared the env settings and asked for an "interview report" (who says what, what to show). Mayank had made a technical report (4 speakers).
18. Pulled main `2a0cbdd`: Mayank's AI/privacy/integrations (PR #8) and Satwik's unify/audit fix (PR #9). Set up a local `.env`. 140 tests and the build pass. Ran the servers in Terminal tabs "backend" and "website". Tested every feature; see [[Mayank AI Integration]]. Pending from him: the PPT file, who shares the screen, and OK to add a Gemini retry. Then write the playbook + team explainer.
19. He OK'd the Gemini retry. Branch `gemini-retry` (`5d49224`, pushed, no PR yet):
    - **Backend:** up to 3 tries on 5xx, timeouts and network errors (waits 1 s, 2 s); 429 and 4xx are not retried.
    - **Frontend:** an Ask error gets its own banner with "Retry question" (re-asks the same question) and "Dismiss". The old Retry only reloaded the data.
    - **Checks:** 143 tests and the build pass; checked in the browser.
    - **Waiting on him:** PPT + screen sharer, then build the final docs.
20. Merged the retry as PR #10 (`94bebb0`, main). He sent the real deck (8 slides, track "03 · Know Thyself"):
    - The slides claim Bedrock, Presidio, AWS EC2/S3 Mumbai and the Google Health API. **None of these are live**: the demo uses Gemini locally.
    - **Mayank shares the screen** for both the PPT and the demo.
21. Wrote a team guide and a pitch playbook (kept outside the repo), and rehearsed the demo clicks.
    - **Fitbit connect, branch `google-health-connect` (`83a66e2`, pushed, no PR yet):**
        - **Why:** Mayank said the Fitbit button was dead. The legacy Fitbit Web API was turned off on 2 Nov 2026, so it's built on the Google Health API v4 with Google OAuth.
        - **How it works:** PKCE, a one-time state, read-only sleep + activity_and_fitness scopes, and Fernet-encrypted tokens (key in data/secrets/, git-ignored). Sleep comes from reconcile (main sleep, no naps) and steps from dailyRollUp, for 90 days into `backend/data/google_health_<user>.db`, then change detection runs.
        - **Code:** routes are in `backend/integrations/connect.py` (/api/connect/google/*); the UI is `GoogleHealthCard.tsx`.
        - **Checks:** 14 new tests, 157 backend tests pass, build passes. Checked in the browser with a fake Google, then the test link was deleted.
        - **Needs Parikshit:** a Google Cloud OAuth client (`GOOGLE_HEALTH_CLIENT_ID`/`SECRET` in .env, redirect http://localhost:5173/api/connect/google/callback, test users). Steps are in the README "Connecting a Fitbit or Pixel Watch". Not yet tested against the real Google.
    - **Known UI quirk:** after a refresh the demo clock button shows "+10 Days" even if the demo is already concluded (Reset only appears after +10 in the same visit). Not fixed; documented as a workaround.

Add new sessions below with the date.

### 26 Nov — Fitbit connect recording (SIMULATED)
- Recorded a 39 s walkthrough of the Fitbit / Pixel Watch connect flow against a stand-in Google (temporary fake-Google script, Playwright + Edge, ffmpeg). The video is kept locally. Every frame says SIMULATED.
- Backend restored to normal (no GOOGLE_HEALTH_* overrides). Judge Demo left disconnected, no imported Fitbit DB left behind.
- Local, uncommitted: `google_health.py` reads GOOGLE_HEALTH_AUTH_URL / TOKEN_URL / REVOKE_URL / API_URL overrides (needed only for the simulated run). Merged to main in PR #12 (065812b).
- Finding: change detection can miss a real drop on noisy sleep (±18 min nightly noise, 70 min drop → only 4 of the 5-of-7 flags), because the 30-day history fills with post-change nights. Simulated data used ±12 min. Risk for real Fitbit data; not fixed.

### 26 Nov — Judge Demo simulated Fitbit connect
- Merged to main in PR #13. Judge Demo (is_demo) Connect → our own SIMULATED sign-in page (`/api/connect/google/simulated-consent`) → `google_health_sim` answers Google's requests in-process; real import + change detection run on it. No keys/internet needed. Real accounts always use real Google (sim page 404s for them).
- Made-up data: seed 4207, drop on 3 Nov (425 → 378 min, sd 11), ~3% unworn days, some naps. In the browser: 87 nights, "Sleep down 41 min from Nov 3".
- Replaces the #12 GOOGLE_HEALTH_*_URL overrides (removed). 161 tests pass. Frontend card + Profile show SIMULATED (Satwik's folder — tell him).
- Re-recorded from the real Judge Demo after PR #13: a 39.6 s video, kept locally. The older video used a temporary stand-in.

## 2026-12-01
- Pulled `main` `d74c756` (PRs #14-#16). 189 tests, `tsc -b` and `vite build` pass. Wrote [[Latest Changes]] and refreshed these notes.
- Removed `.env.example` from the repo; all env files are ignored.
- Started sharing `notes/` through the repo (recordings, screenshots and personal pages stay local). Merged as PR #17.
- The team got selected for the hackathon. Added [[Hackathon Plan]].
- Branch `layoutengine` (Satwik, merged in PR #18): replaced hardcoded graph placement with `frontend/src/components/graph/layoutEngine.ts` (single-tier `245`/`695` Y, uniform `160px` stems, `96px` side clearance, `56px` trunk collar stagger, `ce_*`-aware `timelineResolution` placement) wired into `GraphCanvas.tsx`, plus `zIndex: -1` `cross-mycelium` edges (`sharedEvidence.ts`), `BranchHubNode` title truncation (`CustomNodes.tsx`), `0.16` min wheel zoom (`SmoothZoomControls.tsx`), and ElevenLabs paid-voice fallback to premade defaults.
- **Phase 1 — PostgreSQL storage (`codex/postgresql-storage`):** Replaced all SQLite stores and weekly audio disk cache with local PostgreSQL schemas (`rt_auth`, `rt_demo`, `rt_workspace`, `rt_connections`, `rt_audio`), preserving rules 5 & 6 via PostgreSQL triggers. Verified read-only legacy transfer of existing SQLite/audio data into PostgreSQL and deleted legacy local SQLite files.
- **Phase 2 — Per-user health data & empty real accounts (`codex/postgresql-storage`):** Unified Apple Health and Google Health imports into one schema per user (`rt_user_<hash>`). New/real accounts (`is_demo = false`) now start with 0 readings and zero demo data; partial-metric days return `null` for unlogged metrics instead of dropping days or writing fake zeros; Apple Health upload runs change detection and immediately refreshes Data & Help, Insights, and Graph. Demo-only controls (replay clock, demo reset) are gated to `is_demo = true`.
- **Expanded Apple Health importer (`codex/postgresql-storage`):** Added support for 12 additional Apple Health / Apple Watch metrics (`active_energy_kcal`, `basal_energy_kcal`, `distance_km`, `exercise_min`, `stand_min`, `flights_climbed`, `heart_rate_bpm`, `resting_hr_bpm`, `hrv_ms`, `audio_db`, `vo2_max`, `body_mass_kg`) alongside sleep/steps/water/caffeine/headache, switched bulk raw inserts to `psycopg2.extras.execute_values` (138k-record real export imports in ~5.5s), and fixed Data & Help weekly SVG bar width scaling for multi-month exports (60+ weeks). Merged as PR #19.
- **Public pages & evidence day chips merged to `main`:** Merged Mayank's PR #20 (`codex/roottrace-demo-workflow`: redesigned public landing/auth pages and themed `RootTraceMark` logo) and Satwik's `feat/evidence-day-chips` (`evidenceMeta.ts`, evidence day chips in `InvestigationPanel.tsx`, 6 new unit tests). Verified 8/8 frontend tests (`layoutEngine.test.ts` + `evidenceMeta.test.ts`) and `tsc -b && vite build` pass cleanly.
- **Agent rules:** Added Obsidian `notes/` workflow (`_P` / `_M` / `_S` rename-in-place locally, pull + merge + strip suffix before push, scoped to this project only) to `CLAUDE.md`, `AGENTS.md`, and `GEMINI.md`.
- **Google Health vitals & activity scopes (`feat/google-health-vitals-scopes`):** Added `googlehealth.health_metrics_and_measurements.readonly` scope alongside `sleep` and `activity_and_fitness` in `backend/integrations/google_health.py` and `google_health_sim.py`, importing 6 additional daily metrics (`distance_km`, `active_energy_kcal`, `exercise_min`, `heart_rate_bpm`, `resting_hr_bpm`, `hrv_ms`) with 14-day chunking for high-frequency `dailyRollUp` endpoints and graceful 403/404 fallback. Updated README OAuth scope instructions, `GoogleHealthCard.tsx` / `SecondaryViews.tsx` copy, and added unit tests covering 14-day chunking, all 6 new metrics, re-sync deduplication, and Judge Demo simulation (19/19 Google Health tests pass).
- **Adaptive metric charts on Insights tab (`feat/insights-metric-charts`):** Added Python-computed `metric_series` (latest 30 recorded days, median/min/max, MAD normal range, PELT change event, and provenance record IDs for all continuous tracked metrics) to `GET /api/insights` (`backend/analysis/insights.py`). Updated `InsightsView.tsx` with an interactive featured metric chart + metric selector pills + sparkline grid for all imported Apple Health / Google Health signals, adaptive KPI strip for Watch-only accounts without sleep/water/headache, and PELT change-event findings across all metrics.
- **New-account `GET /api/graph` 500 race fix (`feat/insights-metric-charts`):** Fixed concurrent first-load DDL race (`DuplicateObject: trigger "source_records_immutable" already exists`) by checking `pg_class`/`pg_namespace` directly in `db.py` and making all triggers in `schema.sql` and `workspace_tests.py` `CREATE OR REPLACE TRIGGER`. Added 4-thread concurrency test in `test_insights.py`.

## 2026-12-01 landing and signup updates

On `feat/landing-navigation` (merged into `feat/insights-metric-charts`), commits `7386867`, `49ef6d5`, `e8917f8` and `a48838d` updated the landing page and signup form (`LandingPage.tsx`, `AuthPage.tsx`, `roottrace-public.css`). Desktop browser checks covered the section links, arrow hit areas, return-to-top sequence and panel directions. The frontend production build passed after the wearable selector change.

## 2026-12-01 — wHACKiest Brownie Challenge 1 (`feat/brownie-challenge`)
- Verified `main` was already up to date with `origin/main` at `61aa2a3` (PR #24; no new pushes from Mayank or Satwik, zero open PRs). Branched `feat/brownie-challenge` from `main`.
- Built zero-dependency Python 3 package `whackiest/` (`commit_classifier.py`, `hooks_runner.py`, `readme_analyzer.py`, `readme_generator.py`, `llm.py`, `cli.py`), shareable Git hooks in `.githooks/` (`pre-commit`, `prepare-commit-msg`, `commit-msg`), `.pre-commit-hooks.yaml`, `.whackiest.json`, reusable Composite GitHub Action (`.github/actions/personalized-readme/action.yml`), and automatic workflow (`.github/workflows/personalized-readme.yml`).
- Added 24 unit + real-Git E2E + multi-category README tests in `whackiest/tests/` (all passing), verified YAML syntax, ran live hybrid Gemini classification against real repo commits (`c80255d` → `unbreak`, `e80f80d` → `whack`), installed `.githooks` locally via `python -m whackiest install`, and verified `preserve-first` README update keeps all 15 existing RootTrace sections intact.
- Pulled Mayank's merged PR #25 (`daae5e0` — graph viewport branch auto-framing in `GraphCanvas.tsx`, `graphMath.ts`, `layoutEngine.ts`, `layoutEngine.test.ts`) and merged Satwik's `origin/feat/habit-branch-n8n` (PostgreSQL habit engine + n8n Telegram endpoints in `backend/integrations/habits.py` and `HabitPanel.tsx` / `NewBranchModal.tsx` UI) cleanly into `feat/brownie-challenge`. Verified 4/4 `test_habits.py`, 9/9 frontend unit tests, `tsc -b` + `vite build`, and 24/24 `whackiest/tests`, refreshed the `README.md` snapshot, and merged PR #27 (`0bc7d9b`) into `main`, triggering the first live GitHub Actions README sync (`6530e09`).

## 2026-12-01 Bedrock workspace drafts (`155171c`, integrated on `merge/bedrock-and-notes`)

Implemented support for Bedrock (`BEDROCK_MODEL_ID`, e.g. Claude Sonnet 4.6 / Haiku 4.5 via `backend/ai/bedrock.py`) in New Branch and draft regeneration (`backend/integrations/bedrock_drafts.py`). Added account-scoped evidence over `health_connection(user)`, reviewable pattern scores, and optional resolution notes with completed-test context.

Added mocked New Branch scenarios (`backend/integrations/tests/test_bedrock_drafts.py`) covering one- and two-factor rankings, thin evidence, unsupported measurements, counterevidence, and local guidance. Fixed empty-rank fallback, invalid metric handling, and lookback coverage reporting. Updated frontend (`InvestigationPanel.tsx`, `evidenceMeta.ts`, `GraphCanvas.tsx`, `types.ts`, `api.ts`, 10/10 frontend tests passing + `tsc -b` + `vite build`), added `boto3>=1.40,<2` to root `requirements.txt`, and synced all Obsidian notes across the combined Parikshit + Satwik + Mayank codebase. Merged as PR #28 (`5fb3cc3`, followed by auto-README `63ae1d3`).

## 2026-12-01 Quiet-span trunk compression (`polish/compress-empty-trunk`)
- Added `buildTimelineScale` in `frontend/src/components/graph/graphMath.ts` and wired it into `layoutEngine.ts`, `GraphCanvas.tsx`, and `CustomEdges.tsx` so long multi-month imports (`> 120` days) compress empty gaps (`> 21` days) into compact `220–320px` segments with a subtle `··· X mo quiet ···` pill while keeping the 90-day Judge Demo 100% unchanged. Verified 11/11 frontend unit tests, `tsc -b`, and `vite build`, plus installed `presidio-analyzer` + `en_core_web_sm` locally (12/12 `test_bedrock_drafts.py` pass).

## 2026-12-02 Product Usability Audit & Parallel Bug-Fix Sprint (`review/product-usability-dec01`)
- Tested a 92-day simulated Apple Health XML (`18,223` records → `1,389` normalized observations across 18 signals, 0 duplicates on re-import) in an isolated PostgreSQL sandbox (`review_c55badca_*`, dropped after testing).
- Dispatched 4 parallel subagents on disjoint files to fix P0/P1/P2 findings while leaving Obsidian ZIP export and the Minimal Dashboard UI redesign for Mayank:
  - **Habits, Demo & Change Detection:** Isolated habit check-ins/deltas to start on `created_day` (`before_start` for prior dates, auto-inferred `target_metric`/`target_op`), added 6 modern Watch metrics to `generate_demo.py` via a separate RNG stream so original demo numbers/IDs remain identical, fixed noisy-sleep MAD dilution in `change_detection.py`, removed unused `SQLAlchemy` from `requirements.txt`, and added env-based `SameSite`/`Secure` cookie config in `backend/auth/router.py`.
  - **AI, Voice, Evidence & Weekly:** Removed all demo data leakage from real users in `POST /api/ask` (Bedrock + Gemini), added pre- and post-translation `is_red_flag` checks in `/api/voice/transcribe` + numeric preservation guard in `/api/voice/synthesize`, increased `branch_evidence.py` paired lookback from 14d → 60d and removed `"demo readings"` strings, and made `GET /api/report/weekly` gracefully return cited text lines with `audio_url: null` when TTS is unavailable.
  - **Insights & Account Wipe:** Extended `insights.py` sleep-shift window to include pre-shift baseline when a shift is >28 days old, added real-account auto headache drivers from `observations`, and added + mounted `DELETE /api/account/data` for real users (`403` for Judge Demo).
  - **Frontend Targeted Bug Fixes:** Fixed Insights shift badge clipping, x-axis tick collision, counterexample colors, and scatter quadrant; added change-event `"Investigate this shift"` popover + fixed `Future Growth` collision; fixed 1280px `Topbar` clipping and `<768px` mobile sidebar auto-collapse; opened first `open` branch from `Investigations`, placed `HabitPanel` first in habit drawers, added `before_start` check-in styling, hid empty `Records cited:` in History Replay, fixed misleading copy, and wired Danger Zone to `DELETE /api/account/data`.
- **Verified:** **265/265** backend `pytest` tests, **11/11** frontend unit tests, `tsc -b`, and `vite build` all pass.

## 2026-12-02 Signup guide and dissolve

Added the seven-screen signup walkthrough from the onboarding design. The five stops spotlight data import, branch links, Insights, question setup, and workspace themes. Finishing or skipping the guide opens the dashboard. Dissolve commits the closed state when the server responds and drops the animation if the graph or browser tab is left.

## 2026-12-02 Personal timeline and account export

Moved health change events to an independently scrollable timeline. Personal branches grow from the left, and their original dates stay visible. Centered the Insights heading and used persisted source counts to show Apple Health imports in Data & help. Added an authenticated account download with linked HTML and source and observation CSVs.

## 2026-12-02 Privacy and download cleanup

Removed the Obsidian export UI, API, and generators. Download my data now provides the only product export. Updated the privacy screen to describe configured AI providers, redaction, evidence checks, and voice and health connections without deployment-specific claims.

## Investigation test copy and evidence dialogs

Proposed tests use the structured factor and outcome questions for Bedrock and short local prompts for fallback branches. Review shows the check-in questions and scoring rule once. Evidence and score details open in keyboard-accessible dialogs with links to raw records.


## Pre-pull UI restoration

Restored the saved investigation, graph and replay UI to the pre-pull branch.


## 2026-12-02 Direct Claude Q&A, Branch Preflight & `workspace_knowledge` Context (`feat/direct-claude-qa`)
- Built `backend/ai/direct_qa.py` covering all 21 tracked metrics (including Watch-only exports) for 6 direct question types (factor-vs-outcome comparisons, readings/averages/totals, extremes, trends, change events, overview) and honest missing-data responses listing what is actually tracked + clickable suggested questions.
- Added `POST /api/branches/preflight` and intercepted `+ New Branch` investigation submissions in `App.tsx` / `InvestigationPanel.tsx` so direct or unlogged-metric questions answer cleanly in the Ask drawer instead of creating dead branches (`"Create Branch anyway →"` still available).
- Extended `backend/integrations/knowledge_store.py` (`remember_direct_answer`, `LEFT JOIN` in `resolution_context`, `recent_knowledge_context`) and `backend/ai/evidence.py` (`prior_knowledge` tool + dynamic `recent_summary` / `personal_baseline`) so verified direct Claude answers are persisted in `workspace_knowledge` and recalled in future Bedrock calls.
- Verified with `test_direct_qa.py` (including mocked Bedrock Converse + `workspace_knowledge` deduplication & recall), `test_knowledge.py`, `test_bedrock_drafts.py`, `test_features.py` (**39/39** pass) and frontend **33/33** tests + `tsc -b` + `vite build`.

## 2026-12-02 Investor deck revision and Bedrock cost audit
- Deck lives in `docs/investor-deck/` (`index.html`, `appendix.html`, `evidence/`). The deck and its synthetic benchmark evidence are in the release branch.
- Verified the running AI config: Claude Sonnet 4.6, profile `au.anthropic.claude-sonnet-4-6`, region `ap-southeast-2`. CONTEXT.md, AGENTS.md and README.md still said Haiku 4.5 / Mumbai; corrected.
- No token-usage logging, no prompt caching and no batch calls exist in the code. Ran a synthetic benchmark (8 Asks, 4 branch drafts, generated demo data only) through the real code: about 0.89 INR per call; Pro 55 calls about 49.08 INR vs the earlier 41.07 estimate. Haiku 4.5 on the AU profile measured at about 0.30 INR per call (quality not compared).
- One Ask makes 3 Bedrock calls and a new-branch draft makes 2, so the plan's "55 calls" is roughly 18 Asks a month. Decide what "call" means and add fair-use caps.
- No billing, seat, organisation or role code exists; Teams is planned. Account export exists, deletion does not.
- All six features (locked criteria, baselines, branching UI, Apple Health import, citation checks, privacy scrubbing) are marked Working in the deck. Working does not mean validated or legally certified.

## 2026-12-02 Brownie Challenge 3 and EC2 hosting
- Added the Observability dashboard, summary API, live event stream, protected Reset, and Prometheus metrics. Production access requires an operator session or the scrape token. Telemetry uses route templates and hashes device labels.
- Verified 49 focused backend tests, 33 frontend tests, the production frontend build, and a live local Uvicorn smoke test covering demo cookies, Graph, Insights, stream updates, metrics, authorization and reset. Provider tests use mocks.
- Installed and validated the EC2 one-worker service and Caddy proxy config. Provisioned a restricted production environment and a fresh Neon schema prefix for first-run testing. See [[Observability]].

## 2026-12-02 Universal Habit Parser & Per-Hypothesis Tracker (`feat/universal-habit-parser-and-hypothesis-tracker`, Satwik)
- Added zero-dependency `frontend/src/utils/habitIntentParser.ts` (`parseHabitIntent`) supporting arbitrary natural-language habit goals, freeform units (`1–32` chars sanitized in `backend/integrations/habits.py`), clock/daypart time extraction, weekday/frequency spreads, negative cutoffs, and strictly optional biometric auto-verify linking (`steps`, `exercise_min`, `distance_km`, `water_ml`, `caffeine_pm`, `sleep_min`, `screen_late_min`), plus 12 new unit tests in `frontend/tests/habitIntentParser.test.ts`.
- Upgraded `NewBranchModal.tsx` with live auto-parsed pill strip, `dirtyFields` protection, `Re-parse from text`, ElevenLabs voice habit hydration, freeform unit input, clearable biometric metrics, and `provenanceSummary` banner; updated `HabitPanel.tsx` unit selector and empty `monitored_metrics` handling.
- Added `frontend/src/components/panel/HypothesisExperimentTracker.tsx` embedded inside every `HypothesisCard` in `InvestigationPanel.tsx` covering all 4 lifecycle states (Untested + Protocol Lock Card, Active Dual-Arm Progress + Daily Evidence Matrix + One-Tap Check-In Studio, Concluded Not Supported/Insufficient/Cancelled with sprout lock, and Experiment Succeeded -> `Sprout Habit Branch →` with duplicate habit detection in `App.tsx`). Removed premature branch-level promotion from untested investigations.
- Verified: `23/23` frontend unit tests (`habitIntentParser.test.ts` + `evidenceMeta.test.ts` + `layoutEngine.test.ts`), `tsc --noEmit`, `tsc -b && vite build`, and `19/19` backend PostgreSQL tests (`test_habits.py`, `test_workspace_tests.py`, `test_workspace_branches.py`).
