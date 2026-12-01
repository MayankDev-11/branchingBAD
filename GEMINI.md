# Antigravity / Gemini Project Rules

Read `CONTEXT.md` and `AGENTS.md` first for the product summary, non-negotiable rules, folder ownership, API contract (`contracts/api.md` and `contracts/sample_*.json`), and team conventions.

## Team Ownership

- **Satwik (`frontend/`):** React + Vite + TypeScript UI. Keep `frontend/src/contracts/` identical to `contracts/` and load data only through `frontend/src/api.ts`.
- **Parikshit (`backend/data/`, `backend/analysis/`, `backend/routes/`):** PostgreSQL schema/triggers, data pipeline, analysis, and core API routes.
- **Mayank (`backend/ai/`, `backend/privacy/`, `backend/integrations/`):** AI layer, privacy scrubbing/citation verification, and integrations.
- Do not edit another teammate's folder without explicit confirmation from the user.

## Obsidian Notes Workflow (`notes/`) — This Project Only

- **Refer to `notes/` for missing context:** This project keeps an Obsidian vault in `notes/`. Whenever you need reference material, past decisions, history, or missing context, check `notes/` (start with `notes/00 Home.md`, `notes/Status and Next Steps.md`, `notes/Hackathon Plan.md`, and `notes/Latest Changes.md`). If a note disagrees with the code or `contracts/`, the code and `contracts/` win.
- **Always update notes after completing a system or big task:** After finishing any system, major feature, or significant task, always update the relevant notes in `notes/` (`Session Log`, `Status and Next Steps`, `Decisions and Fixes Log`, and any relevant subsystem note). Never write API keys, `.env` values, or personal data into `notes/` (the repo is public).
- **Rename in place with your author suffix while working locally (`_P`, `_M`, `_S`) — do NOT create copies:** Because 3 people are coding in parallel, when updating an existing note locally, **rename** it to add the author's suffix right before `.md` (e.g., rename `notes/Status and Next Steps.md` → `notes/Status and Next Steps_P.md`) and update only that renamed file locally (never keep duplicate copies of the same note):
  - **Parikshit:** `_P` (e.g., `notes/Status and Next Steps_P.md`, `notes/Session Log_P.md`)
  - **Mayank:** `_M` (e.g., `notes/Status and Next Steps_M.md`, `notes/Session Log_M.md`)
  - **Satwik:** `_S` (e.g., `notes/Status and Next Steps_S.md`, `notes/Session Log_S.md`)
- **Before pushing `notes/` to the repo:** Pull/fetch the latest `notes/` from the repo, merge your local `_P` / `_M` / `_S` changes into the latest clean unsuffixed note files, remove the `_P` / `_M` / `_S` suffixed files, and then push.
- **Project scope & final evaluation reminder:** These `_P` / `_M` / `_S` rules apply **only to this project (RootTrace / BranchingBAD)**, not other projects. `notes/` is only for team coordination during the hackathon and will be removed from the repo before final evaluation by the judges.
