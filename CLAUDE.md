@CONTEXT.md

## For Claude Code (Parikshit: data, analysis and the main API routes)

- Read `contracts/api.md` and every `contracts/sample_*.json` before changing a route. Responses must match those shapes exactly; the frontend depends on them.
- Stay in the data, analysis and route code. Don't edit `frontend/`, or Mayank's AI, privacy and integration code; ask instead.
- Use SQLite with plain `sqlite3` and pandas for analysis. Put the schema in a `.sql` file with the triggers that enforce rules 5 and 6.
- Run the tests after every change and add tests for change detection, the lock trigger and experiment evaluation.
- Show a plan before writing code, and work on a branch, not `main`.

## Obsidian Notes Workflow (`notes/`) — This Project Only

- **Refer to `notes/` first for missing context:** The project keeps an Obsidian vault in `notes/`. For any reference, architecture background, past decisions, or missing context, check `notes/` (start with `notes/00 Home.md`, `notes/Status and Next Steps.md`, `notes/Hackathon Plan.md`, and `notes/Latest Changes.md`). If a note disagrees with the code or `contracts/`, the code and `contracts/` win.
- **Update notes after every system or big task:** Whenever you finish a system, major feature, or significant task, always update the relevant notes in `notes/` (such as `Session Log`, `Status and Next Steps`, `Decisions and Fixes Log`, and the relevant subsystem note). Never write keys, `.env` values, or real personal data into `notes/` (the repo is public).
- **Rename in place with your author suffix while working locally (`_P`, `_M`, `_S`) — do NOT create copies:** Because 3 teammates edit notes in parallel, when updating an existing note locally, **rename** it to add your suffix right before `.md` (e.g., rename `notes/Status and Next Steps.md` → `notes/Status and Next Steps_P.md`) and update only that renamed file locally (never keep two copies of the same note):
  - **Parikshit:** `_P` (e.g., `notes/Status and Next Steps_P.md`)
  - **Mayank:** `_M` (e.g., `notes/Status and Next Steps_M.md`)
  - **Satwik:** `_S` (e.g., `notes/Status and Next Steps_S.md`)
- **Before pushing `notes/` to the repo:** Pull/fetch the latest `notes/` from the repo, merge your local `_P` / `_M` / `_S` edits into the latest unsuffixed canonical note files, remove the `_P` / `_M` / `_S` suffixed files (so only the merged unsuffixed files remain), and then push.
- **Project scope & final evaluation reminder:** These `_P` / `_M` / `_S` rules apply **only to this project (RootTrace / BranchingBAD)**, not other projects. `notes/` is temporary team documentation and will be removed from the repo before final evaluation by the judges.

### Status (24 Nov): tasks 1-6 done on branch `data`

Layout (kept in `backend/`, not `backend/app/`): `backend/data/` (schema.sql, generate_demo.py, store.py, queries.py, metrics.py), `backend/analysis/` (baselines, change_detection, patterns, experiments, state), `backend/routes/` (graph, branches, experiments). The demo DB is rebuilt from seed 42 on first request; the demo clock starts on 2026-11-20. Windows: build `.venv` with Python 3.12 (ruptures has no 3.14 wheel).

Functions for Mayank's six AI tools: `queries.build_branch` (get_branch), `patterns.summarize_metric`, `patterns.compare_periods`, `patterns.find_patterns` (via `state.branch_patterns`), `baselines.get_baseline`, `queries.get_records`.

Apple Health importer done: `python -m backend.data.import_apple_health export.zip --db backend/data/apple_health.db --detect` (writes its own git-ignored DB, never the demo one).

### Next tasks, in order

1. Help Mayank wire his tools to the functions above; help Satwik flip `USE_MOCK` to false.
2. Done on branch `combined-ui` (24 Nov): Satwik's landing page, sign-in and UI merged with the backend, renamed ROOTLINE -> RootTrace. Sign-in code lives in `backend/auth/` (Satwik's); `backend/main.py` mounts it and the data routes need a session cookie. `USE_MOCK = false`; the frontend calls `/api/...`, which Vite proxies to :8000. His `protected_dashboard.py` (sample JSON on the real paths) was left out. `/api/ask` shows a 404 banner until Mayank's code is merged.
