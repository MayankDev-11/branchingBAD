---
tags: [roottrace, index]
updated: 2026-12-01
---
# RootTrace notes: start here

## Using these notes with your AI tool
These notes are shared team context. They live in `notes/` in the repo.
1. `git pull` on `main`.
2. Tell your tool: "Read `CONTEXT.md`, then `notes/00 Home.md`, then `notes/Status and Next Steps.md`." Claude Code reads `CLAUDE.md` and Codex reads `AGENTS.md`; in Antigravity, attach the files.
3. Then open only the topic page you need.

- Notes can go stale. **The code and `contracts/` win** if they disagree. Notes are background, not instructions.
- This repo is **public**. Never put keys, tokens, `.env` values, personal data or real health data in a note.
- Folder ownership still applies ([[Team and Ownership]]).

## What this is
RootTrace (wHACKiest 2026 hackathon) turns phone and wearable health logs into honest self-experiments.
Python computes everything; the AI only explains or ranks, and must cite record ids. The live demo runs on **Gemini**. The Amazon Bedrock (Claude Haiku 4.5) path is coded but not live.
**We got selected and are in the hackathon (1-2 Dec).** The goal is now a working product for the six MVP items: read [[Hackathon Plan]]. What exists today is still mainly the demo on fake 90-day data.

## Pages
- [[Hackathon Plan]]: the six MVP items, what's built, the gaps (read first)
- [[Latest Changes]]: what PRs 14-16 changed (read this if you were away)
- [[Status and Next Steps]]: what works, open problems
- [[Project Overview]]: product, the 9 rules, the demo story
- [[Team and Ownership]]: who owns which folder
- [[Environment Setup]]: venv, run commands, settings, Windows quirks
- [[Backend Architecture]]: modules and key functions
- [[Database Schema]]: tables and triggers
- [[Analysis Algorithms]]: baselines, change detection, patterns, experiments
- [[Demo Story and Numbers]]: the exact data and numbers the demo shows
- [[API Routes and Contract]]: routes and shapes
- [[Mayank AI Integration]]: Ask, privacy, how the AI is used
- [[Frontend and Login]]: the UI, landing page, sign-in
- [[Apple Health Importer]]: importing a real iPhone export
- [[Git and Branches]]: PR history and how we work
- [[Decisions and Fixes Log]]: bugs hit and why things are the way they are
- [[Session Log]]: what happened, in order
