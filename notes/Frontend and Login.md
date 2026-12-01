---
tags: [roottrace, frontend, satwik, auth]
updated: 2026-12-01
---
# Frontend and login (Satwik)

Back to [[00 Home]]

## Satwik's zip (received 24 Nov)
- The file was `RootTraceFrontend.zip` → `roottrace/`. It was built on an **older** repo snapshot (older CLAUDE/AGENTS/CONTEXT) and was not on GitHub.
- New in the zip:
  - Landing page (`pages/LandingPage.tsx`, `components/public/EvidenceGraphPreview.tsx`, `RootlineMark`)
  - Sign-in page (`pages/AuthPage.tsx`) with Sign In / New User and "Continue with Judge Demo Workspace"
  - `auth/AuthContext.tsx` and `auth/ProtectedRoute.tsx`
  - react-router (`/`, `/auth`, `/dashboard/*`, `*` → `/`)
  - Vite `/api` proxy and `credentials: 'include'` on every fetch
  - Sidebar showing the user's name and Sign Out
  - A login backend in `backend/app/` (auth + `protected_dashboard.py`, which served the sample JSON) and `test_auth.py`
- The contract samples in the zip were identical to the repo's. The other UI files differed only in line endings.
- Satwik's message: "this has the landing page along with the entire ui i built but doesnt have the backend that u and mayank has pushed so just ask claude to combine it thats it and change the name to roottrace in landing page". He said he'll send the rest of the landing page later.

## What Claude did (branch `combined-ui`, commit `4e3aeea`)
- Copied the zip's whole `frontend/` into the repo. Kept the repo's newer docs.
- Moved his `backend/app/auth/` to **`backend/auth/`** (our layout) and mounted `auth_router` in `backend/main.py`.
- Made the data routes need a signed-in session (`Depends(get_current_user)`), as his design intended.
- **Dropped `protected_dashboard.py`**: it served the fake sample JSON on the same paths as the real routes.
- Changed `auth/database.py` so tables are also created lazily (TestClient without lifespan) and the DB lives at `backend/data/roottrace_auth.db`.
- Renamed ROOTLINE → RootTrace everywhere:

  | Old | New |
  |---|---|
  | visible text, `<title>` | "RootTrace" |
  | `RootlineMark` component | `RootTraceMark` |
  | `rootline-public.css` | `roottrace-public.css` |
  | cookie `rootline_session` | `roottrace_session` |
  | `ROOTLINE_AUTH_DB_PATH` | `ROOTTRACE_AUTH_DB_PATH` |
  | `demo@rootline.local` | `demo@roottrace.local` |
  | `rootline_export` | `roottrace_export` |

  CSS class prefix `rl-` was left unchanged (internal).
- `api.ts`: `USE_MOCK = false`. The Reset button sends `advanceClock(0)`, which now calls `POST /api/demo/reset` (the backend rejects advance by 0).
- `npm install` adds react-router-dom ^6.28.0 (package-lock updated).
- Checks: 96 pytest pass, `tsc -b` and `vite build` pass. In the browser, landing → sign-in → judge demo → dashboard → panel → +10 days → Reset all work. The ask box shows a 404 banner (Mayank's route is missing).

## Now (1 Dec)
- The hardcoded numbers found on 24 Nov were replaced with real data in PR #5.
- Fonts are bundled with `@fontsource`; nothing loads from Google Fonts.
- `USE_MOCK = false`; the frontend calls `/api/...`, which Vite proxies to port 8000.
- New since 24 Nov:
  - Fitbit card (`GoogleHealthCard.tsx`), voice picker (`VoiceControl.tsx`), daily check-in tests (`WorkspaceTests.tsx`), evidence links (`graph/sharedEvidence.ts`).
  - **PR #18 (Satwik):** Dynamic single-tier graph layout engine (`graph/layoutEngine.ts`), `zIndex: -1` cross-mycelium edges, `BranchHubNode` truncation, `0.16` min wheel zoom.
  - **PR #19 (Parikshit):** Real-account empty state (`App.tsx` loads only branches present in `graph.branches` instead of hard-fetching `br_0`/`br_1`), live refresh after Apple upload & Google sync/disconnect, scaled weekly chart bars for 60+ week exports, demo replay/reset controls gated to `user?.is_demo`.
  - **PR #20 (Mayank):** Redesigned public `LandingPage.tsx`, `AuthPage.tsx`, `roottrace-public.css`, and themed `RootTraceMark` logo.
  - **PR #21 (Satwik):** Evidence day chips (`panel/evidenceMeta.ts`, `InvestigationPanel.tsx`, `frontend/tests/evidenceMeta.test.ts`).
  - **PR #24 (Parikshit):** Adaptive Watch/Google metric charts & Watch-only KPI strip in `InsightsView.tsx` (`metric_series` in `types.ts`), plus `feat/landing-navigation` merged into `main`.
  - **PR #25 (Mayank):** Graph viewport auto-framing (`BranchViewport` with `ResizeObserver` in `GraphCanvas.tsx`, `customBranchBounds` in `layoutEngine.ts`, `viewportForBranch` in `graphMath.ts`, 3 tests in `layoutEngine.test.ts`).
  - **PR #27 (Satwik):** Habit Branch UI (`panel/HabitPanel.tsx`, Habit config/prefill in `NewBranchModal.tsx` and `InvestigationPanel.tsx`, habit methods/types in `api.ts`/`types.ts`, SQLite → PostgreSQL copy fixes in `ProtectedRoute.tsx`, `HistoryReplayView.tsx`, `SecondaryViews.tsx`).
  - **Bedrock New Branch (`155171c`, Mayank):** `Claude drafts` / `Gemini drafts` provider header, `draft_summary` card, structured `comparison` + `paired_days` in `MathExplainerPanel` & `evidenceMeta.ts`, collapsible citations, optional resolution notes, unscored/linked-reading labels in `GraphCanvas.tsx`, and 7th `evidenceMeta.test.ts` test.
  - **Quiet-span trunk compression (`polish/compress-empty-trunk`):** Added `buildTimelineScale` in `graphMath.ts`, wired through `layoutEngine.ts`, `GraphCanvas.tsx`, and `CustomEdges.tsx` (`TrunkEdge` quiet-span pill `··· X mo quiet ···`) so multi-month imports (`> 120` days) compress empty gaps (`> 21` days) into compact `220–320px` segments while keeping the 90-day Judge Demo 100% linear (**11/11** frontend unit tests pass). See [[Latest Changes]].

## 2026-12-01 landing and signup updates

Merged into `main` in PR #24 (`feat/landing-navigation` through `a48838d`): the down arrow opens Evidence Graph and the up arrow returns to the hero. Desktop sign-in places the cream panel on the left and signup places it on the right. Signup immediately shows optional source buttons for Apple Health, Fitbit, Garmin, Oura and Manual CSV. Clicking the selected source clears it. Skipping the field omits `data_source` from registration. Selecting Fitbit saves a profile preference and does not initiate Google authorization.

## First signup walkthrough

Successful signup opens the RootTrace welcome screen, then the five guided stops from the supplied design. The tour ends on the dashboard and can be skipped from any guide screen. Returning sessions open the normal workspace unless a tour is still in progress in that browser tab.

The walkthrough stays on the right and uses a rounded spotlight. The finish screen can import an Apple Health export or open Google Health sign-in. Editorial Cream is the default, and the dashboard shows the timeline grid and flow automatically.

Personal workspaces show health changes in a fixed chronological strip. Branches start at the left of a compact graph and display their original opening dates. Data & help shows Apple Health readings already stored on the account, including imports made during onboarding.

Investigation cards show concise proposed check-ins. Linked readings, the branch evidence summary, and the score breakdown open in dialogs. Branch cards show evidence availability, and missing scores read “No score yet.”


## Pre-pull UI restoration

Graph factor selection opens the corresponding investigation card. Score breakdowns and evidence readings are available on demand.
