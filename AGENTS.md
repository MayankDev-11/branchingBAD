# Instructions for coding agents

Read `CONTEXT.md` first. It holds the product summary, the rules, folder ownership, the API contract, the demo story and the current status. `contracts/api.md` and `contracts/sample_*.json` are the exact response shapes.

## For Codex (Mayank: AI, privacy, integrations)

- Stay in the AI, privacy and integration code. Don't edit the frontend or Parikshit's data, analysis and route code; ask instead.
- Model: Claude Sonnet 4.6 on Amazon Bedrock via `boto3` `bedrock-runtime` `converse()`, region `ap-southeast-2` (Sydney), model id from `.env` (`BEDROCK_MODEL_ID=au.anthropic.claude-sonnet-4-6`). Haiku 4.5 (`au.anthropic.claude-haiku-4-5-20251001-v1:0`) is the evaluated alternative.
- The India inference profile doesn't support structured outputs. Force the answer format with a `submit_answer` tool whose input schema matches `contracts/sample_ask.json`.
- The model only receives scrubbed text and tool results: never raw rows, names, phone numbers, Aadhaar or PAN. Save the exact text sent as `sent_to_ai`.
- Drop any claim whose record IDs don't exist or whose numbers don't appear in a tool result from the same conversation (2% tolerance); count them in `dropped_claims`.
- Red-flag symptoms return the "see a doctor" response without calling the model.
- Tests must mock Bedrock and ElevenLabs. Read keys from `.env`; never hard-code or print them.
- Show a plan before writing code, and work on a branch, not `main`.

## For Claude Code (Parikshit: data, analysis, main API routes)

- Claude Code also loads `CLAUDE.md`, which imports `CONTEXT.md` and holds Parikshit's ordered task list. Follow it.
- Before any work: `git checkout main`, `git pull`, then work on your own branch (`data`), never directly on `main`.
- Stay in the data, analysis and route code. Don't edit `frontend/` or Mayank's AI, privacy and integration code; ask instead.
- Responses must match `contracts/sample_*.json` exactly. Run the tests after every change.
- Commit after each working step and push the branch; merge into `main` through a pull request.

## For Antigravity (Satwik: frontend)

- Stay in `frontend/`. Keep `src/contracts/` identical to `contracts/`. Load data only through `src/api.ts`.
- The fixes listed under "Status on 24 Nov" in `CONTEXT.md` come first.

## Obsidian Notes Workflow (`notes/`) — All Agents (This Project Only)

- **Refer to `notes/` for missing context:** The team maintains an Obsidian vault in `notes/`. For any reference, history, design decision, or missing context, read `notes/` (start with `notes/00 Home.md`, `notes/Status and Next Steps.md`, `notes/Hackathon Plan.md`, and `notes/Latest Changes.md`). If a note conflicts with the code or `contracts/`, the code and `contracts/` win.
- **Always update notes after a system or big task:** After completing any system, major feature, or big task, always update the relevant notes in `notes/` (`Session Log`, `Status and Next Steps`, `Decisions and Fixes Log`, and any affected topic note). Never put secrets, `.env` values, API keys, or personal data in `notes/` (the repo is public).
- **Rename in place with your author suffix while working locally (`_P`, `_M`, `_S`) — do NOT create copies:** Three people are coding in parallel. When updating an existing note locally, **rename** it to add the author's suffix right before `.md` (e.g., rename `notes/Status and Next Steps.md` → `notes/Status and Next Steps_P.md`) and update only that renamed file locally (never keep duplicate copies of the same note):
  - **Parikshit:** `_P` (e.g., `notes/Status and Next Steps_P.md`)
  - **Mayank:** `_M` (e.g., `notes/Status and Next Steps_M.md`)
  - **Satwik:** `_S` (e.g., `notes/Status and Next Steps_S.md`)
- **Before pushing `notes/` to the repo:** Pull/fetch the latest `notes/` from the repo, merge your local `_P` / `_M` / `_S` changes into the latest unsuffixed canonical note files, remove the `_P` / `_M` / `_S` suffixed files, and then push.
- **Project scope & final evaluation reminder:** These `_P` / `_M` / `_S` rules apply **only to this project (RootTrace / BranchingBAD)**, not other projects. `notes/` is temporary working documentation and will be removed from the repo before final judge evaluation.
