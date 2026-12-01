---
tags: [roottrace, status]
updated: 2026-12-01
---
# Status and next steps (1 Dec 2026)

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

## Demo questions
Re-checked 1 Dec with the AI stubbed. See [[Mayank AI Integration]].

## Open problems
| Problem | Area / owner |
|---|---|
| **Rule 4 gap:** `/api/voice/transcribe` sends a non-English transcript to the AI for translation **without a red-flag check first**. Suggested fix: call `is_red_flag` on the transcript before `translate_text`, and add a test. | voice (Satwik / Mayank) |
| Presidio is optional for voice. Without it, voice text is scrubbed only by pattern rules plus the user's own name and email, so **other people's names can reach the AI** during translation. (Bedrock Ask and Bedrock New Branch require Presidio + spaCy `en_core_web_sm`.) | privacy (Mayank) |
| With `translate` on, narration is only checked for `[REDACTED]` markers, so **a number could change in translation** (rule 9). | voice |
| Change detection can **miss a real drop on noisy sleep**: the 30-day history fills with post-change nights, so the spread grows. Seen with a 70-min drop and 18-min nightly noise. Matters for real watch data. | analysis (Parikshit) |
| `README.md` still says "+10 days" and doesn't mention presentation mode. | docs |
| Real Google Health sign-in has **never been tested against real Google** (needs OAuth keys). | Parikshit |
| AWS hosting and S3 are **not live** (Bedrock + Guardrails are wired locally when `.env` credentials/guardrail IDs are configured). Don't claim AWS hosting/S3 are live. | team |
| `SQLAlchemy` is in `requirements.txt` but no backend code imports it. | cleanup |
| `HistoryReplayView.tsx` still uses its own separate static layout coordinates (untouched by `layoutEngine.ts`), and the new layout/UI updates haven't been clicked through end-to-end in a live browser yet. | frontend (Satwik) |
| Ask (`backend/ai/ask.py`) still reads synthetic demo evidence instead of `rt_user_<hash>` for real accounts; Bedrock New Branch drafts (`bedrock_drafts.py`) now read account-scoped `rt_user_<hash>` records directly. | AI (Mayank) |
| Apple Health importer currently imports 18 metrics; trim the 7 low-value/redundant Watch metrics (`basal_energy_kcal`, `distance_km`, `flights_climbed`, `stand_min`, `audio_db`, `vo2_max`, `body_mass_kg`) once confirmed. | backend (Parikshit) |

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
