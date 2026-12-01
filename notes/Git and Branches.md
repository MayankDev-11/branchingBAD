---
tags: [roottrace, git]
updated: 2026-12-01
---
# Git and branches

Back to [[00 Home]]

Remote: https://github.com/MayankDev-11/branchingBAD (**public**).

## How we work
- Pull `main` before each session. Work on your own branch; merge to `main` through a pull request.
- Enable the wHACKiest Git hooks once per machine (`python -m whackiest install` → `core.hooksPath = .githooks`). Commits follow `<prefix>: <description>` using the 9 wHACKiest prefixes (`whack`, `unbreak`, `polish`, `brainwave`, `experiment`, `blueprint`, `scribble`, `tune`, `checkpoint`).
- Keep `frontend/src/contracts/` identical to `contracts/`.
- **Obsidian `notes/` workflow (this project only):** When editing notes locally, rename in place with your suffix (`_P` Parikshit, `_M` Mayank, `_S` Satwik — no duplicate copies). Before pushing `notes/`, pull latest `notes/` from the repo, merge into the canonical unsuffixed files, remove all `_P`/`_M`/`_S` files, and push. `notes/` will be removed before final judge evaluation.

## Merged PRs
| PR | What |
|---|---|
| #4 | backend (data, analysis, routes) + landing page, sign-in and UI, renamed RootTrace |
| #5, #6 | real data on every page, `/api/insights`, upload, local fonts, smooth scroll |
| #7 | README |
| #8, #9 | AI, privacy and integrations; one app entry point |
| #10 | Gemini retry + "Retry question" |
| #11-#13 | Fitbit / Google Health; simulated Google for Judge Demo (#13 replaces #12's test settings) |
| #14, #15 | multilingual voice UI and backend |
| #16 | graph and investigation workflows, daily check-in tests, caffeine presentation mode |
| #17 | removed `.env.example`, ignored env files, shared `notes/` |
| #18 | Satwik's single-tier dynamic graph layout engine (`layoutEngine.ts`) + ElevenLabs paid-voice fallback |
| #19 | PostgreSQL migration (Phase 1), unified per-user `rt_user_<hash>` schemas & empty real accounts (Phase 2), expanded 18-metric Apple Health importer, agent notes rules |
| #20 | Mayank's redesigned public Landing/Auth pages and themed `RootTraceMark` logo |
| #21 | Satwik's `feat/evidence-day-chips` (`evidenceMeta.ts`, evidence day chips in `InvestigationPanel.tsx`, 6 unit tests) |
| #22 | Synced all Obsidian notes with PRs #18-#21 and PostgreSQL architecture (`cbb6392`) |
| #24 | Parikshit + Mayank: Google Health vitals/activity scopes, adaptive Insights `metric_series` charts, landing/signup updates, and concurrent new-account DDL race fix (`61aa2a3`) |
| #25 | Mayank: graph viewport auto-framing (`BranchViewport`, `customBranchBounds`, `viewportForBranch`, `daae5e0` → `83d3657`) |
| #26, #27 | Parikshit + Satwik: Brownie Challenge 1 (`whackiest/` Git hooks + Personalized README GitHub Action) and Satwik's Habit Branch + n8n Telegram engine (`0bc7d9b`, followed by auto-README `6530e09`) |
| Bedrock PR | Mayank + Parikshit: Bedrock evidence-backed New Branch drafts (`155171c`), `boto3` in root `requirements.txt`, and full notes sync (`merge/bedrock-and-notes`) |

## Never commit
Any `.env` file, keys or tokens, `*.db`, `data/secrets/`, real health exports (`export.zip`, `export.xml`, `export_cda.xml`, `apple_health_export/`), `node_modules/`, `dist/`.
In `notes/`, recordings, screenshots and personal pages are git-ignored.

## Windows tips
- PowerShell 5.1 mangles double quotes inside `git commit -m`; write the message to a file and use `git commit -F`.
- LF/CRLF warnings are noise.
