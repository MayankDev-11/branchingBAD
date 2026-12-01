---
tags: [roottrace, status]
updated: 2026-12-01
---
# Status and next steps (1 Dec 2026)

Back to [[00 Home]]. Details of the newest work: [[Latest Changes]].

## Works (on main)
- Dashboard graph, investigation panel, record provenance, Insights, History, Profile, Data & help, with numbers computed in Python.
- SQLite with triggers for rules 5 and 6; change detection; pattern finder; locked experiments; demo clock.
- Ask (Gemini path), red-flag gate, citation validator, "What the AI saw", retry on a busy Gemini.
- New Branch (manual and voice), drafts, resolve / dissolve, daily check-in tests on those branches.
- ElevenLabs voice (4 voices, multilingual), weekly report audio, Obsidian ZIP.
- Apple Health import (upload and command line).
- Fitbit / Pixel Watch through the Google Health API. **Judge Demo uses a built-in simulated Google** (no Google keys needed), labelled SIMULATED. Real accounts use real Google.
- **On branch `layoutengine` (pending merge):** single-tier dynamic graph layout engine (`frontend/src/components/graph/layoutEngine.ts`) with exact AABB spacing, trunk collar stagger (`>= 56px`), `zIndex: -1` `Evidence Links` behind `zIndex: 2` cards, `BranchHubNode` title truncation (`max-w-[320px]`), and `0.16` min wheel zoom.
- Checks on 1 Dec: 189 backend tests pass (`main` at `d74c756`); on `layoutengine`, `frontend/tests/layoutEngine.test.ts` (2/2), `tsc --noEmit`, and `vite build` pass. The new layout was not clicked through in a live browser yet.

## Demo questions
Re-checked 1 Dec with the AI stubbed. See [[Mayank AI Integration]].

## Open problems
| Problem | Area / owner |
|---|---|
| **Rule 4 gap:** `/api/voice/transcribe` sends a non-English transcript to the AI for translation **without a red-flag check first**. Suggested fix: call `is_red_flag` on the transcript before `translate_text`, and add a test. | voice (Satwik / Mayank) |
| Presidio is optional. Without it, voice text is scrubbed only by pattern rules plus the user's own name and email, so **other people's names can reach the AI** during translation. | privacy (Mayank) |
| With `translate` on, narration is only checked for `[REDACTED]` markers, so **a number could change in translation** (rule 9). | voice |
| Change detection can **miss a real drop on noisy sleep**: the 30-day history fills with post-change nights, so the spread grows. Seen with a 70-min drop and 18-min nightly noise. Matters for real watch data. | analysis (Parikshit) |
| `README.md` still says "+10 days" and doesn't mention presentation mode. | docs |
| Real Google Health sign-in has **never been tested against real Google** (needs OAuth keys). | Parikshit |
| Bedrock, Guardrails, AWS hosting and S3 are **not live**. Don't claim they are. | team |
| `SQLAlchemy` is in `requirements.txt` but no backend code imports it. | cleanup |
| `HistoryReplayView.tsx` still uses its own separate static layout coordinates (untouched by `layoutEngine.ts`), and `layoutengine` is not yet merged to `main` or visually verified in a browser. | frontend (Satwik) |
