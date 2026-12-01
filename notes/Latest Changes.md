---
tags: [roottrace, changes]
updated: 2026-12-01
---
# Latest changes: PRs 14-16 (merged 26-27 Nov)

Back to [[00 Home]]. Code checked at `d74c756` on 1 Dec: **189 backend tests pass**, `tsc -b` and `vite build` pass.

## Voice (PR #14 UI, PR #15 backend, Satwik)
- New defaults: speech-to-text `scribe_v3`, text-to-speech `eleven_v4_turbo` (override with `ELEVENLABS_STT_MODEL` / `ELEVENLABS_TTS_MODEL`). Tests mock ElevenLabs; **these models were not tried live in this check**.
- `GET /api/voice/presets`: 4 voices (Sarah is the default preset; Laura, George, Charlie), quick languages English / Hindi / Kannada, "90+" total.
- `POST /api/voice/synthesize` takes optional `voice_key`, `language_code`, `translate`. With no `voice_key` it uses `ELEVENLABS_VOICE_ID`.
- `POST /api/voice/transcribe` takes an optional `language_code` and returns `text`, `transcript`, `language_code`, `english_text`. Non-English speech is translated to English by the configured AI provider (`translate_text` in `backend/ai/gemini.py`).
- Hindi and Kannada red-flag phrases (`MULTILINGUAL_RED_FLAGS` in `backend/privacy/questions.py`). They apply wherever `is_red_flag` is called.
- Frontend: `VoiceControl.tsx` (voice and language picker), language pills in New Branch, "90+ languages" on the landing page.

## Workflows (PR #16, Mayank)
### Daily check-in tests on user-created branches
New `backend/integrations/workspace_tests.py` and UI `WorkspaceTests.tsx`.
- **Review proposed test**, then lock a plan with two yes/no questions (factor, outcome), then one check-in per day, then **finish** or **cancel**.
- To compare: at least **7 days**, at least **3 in each group**. A difference under **10 percentage points** is inconclusive. Other results: pattern observed, or opposite pattern. It states association only.
- Database triggers lock the plan, the result and every saved check-in.
- Routes: `GET /api/branches/{id}/tests/protocol`, `GET|POST /api/branches/{id}/tests`, `POST .../{test_id}/check-ins`, `/finish`, `/cancel`. Samples: `contracts/sample_workspace_test*.json`.
- **Demo limit:** check-in dates run from the test's start to today by the **real calendar**, not the demo clock. A test started during a demo **cannot be finished in that demo**. Show the locked plan and one check-in only.

### Ask and branch creation are stricter
- Off-topic questions and outcomes we don't track return **422** with a helpful message. Medicine and dose questions do too.
- An unknown `branch_id` returns 404.
- "What next" and "summarize the evidence" on a user-created branch are answered locally, with no AI call.
- The "Retry question" button appears only for errors worth retrying (network, 429, 5xx).
- Creating an investigation with an off-topic title (and no factors picked) returns 422.
- New topics: focus, stress, sleep quality, digestive discomfort, exercise recovery. They have no demo readings, so they get tracking plans, not scores.
- Comparisons need at least 3 days in each group; scores look back 21 days, then 60. Factors named in the question come first. If Gemini fails, the local suggestions stay on screen.

### Dashboard and graph
- The demo clock button is now **Run to experiment result** (under "Experiment replay"), then **Reset replay**. The "+10 days" wording in `README.md` is out of date.
- The graph is reframed on load (zoom 0.52-0.74). **Evidence Links** (was "Shared Link") is **off** by default; it links factors that share records or a name.
- Resolving or dissolving a branch is animated. Clicking a factor opens the panel on that explanation.

### Presentation mode (not in the README)
`ROOTTRACE_CAFFEINE_PRESENTATION=1` shows **only the caffeine investigation** (`br_0`): no change events, no experiment, and a separate workspace database. **Leave it unset** for the normal headache demo.

### Graph layout engine (branch `layoutengine`, Satwik)
- **What changed:** Replaced hardcoded `workspaceBranchX` and `timelineNotes` placement in `frontend/src/components/graph/GraphCanvas.tsx` with a pure-frontend layout module `frontend/src/components/graph/layoutEngine.ts` (`computeBranchLayout`, `computeResolutionPositions`).
- **Why:** With 3+ custom branches on the same date and `Evidence Twigs` / `Evidence Links` on, `cb-hub-*` overlapped `br1-exp-*` / `ev-dew-*`, floating `BranchHubNode` title cards overlapped `br0-knowledge`, and `cb-sub-*` extended past `trunkEndX`.
- **Approach (single-tier horizontal spacing):** Every branch stays on Tier 0 (`alternatingY(side, 1)` = `245` above / `695` below `TRUNK_Y = 470`) with uniform `STEM_DX = 160` on custom branches (`hubX = startX + 160`). `br_0` (`-1`) and `br_1` (`+1`) seed each side's `rightmost` X; each open custom branch picks the side with smaller `rightmost` X, clears it by `BRANCH_GAP_X = 96` using exact `nodeOrigin={[0.5, 0.5]}` AABB envelopes (including `BranchHubNode` title width `clamp(180, len*8.2+48, 320)`), staggers trunk collars by `>= 56px` from existing branch starts and `ce_*` nodes, and extends `trunkEndX = Math.max(1960, maxPlacedRightX + 200)`. `timelineResolution` (`kn_br_custom_*`) notes also clear `ce_*` nodes on `TRUNK_Y`.
- **Visual & edge polish:** Fixed `subList.slice(0, 3)` vertical spread calculation; routed `cross-mycelium` edges (`e-mycelium-shared` and `sharedEvidenceEdges` in `sharedEvidence.ts`) at `zIndex: -1` behind `zIndex: 2` card/pill nodes; added `max-w-[320px] truncate` + `title` tooltip on `BranchHubNode` (`CustomNodes.tsx`); lowered `SmoothZoomControls.tsx` minimum wheel zoom from `0.28` to `0.16` to match `MIN_GRAPH_ZOOM`.
- **Preserved:** All node IDs (`ElevenLabsBriefingDock` spotlight, `BranchClosure` merge animation), `backend/`, `contracts/`, and `HistoryReplayView.tsx` are untouched.
- **Checks:** `node --test frontend/tests/layoutEngine.test.ts` (2/2 pass for 5-branch 36-node and 8-branch stress cases), `tsc --noEmit`, and `vite build` pass on `layoutengine`. Live browser click-through and merge to `main` are pending.

## Repo housekeeping (1 Dec)
All env files are git-ignored, and `.env.example` is no longer in the repo. Setting names are in [[Environment Setup]]. **Never put a real key in any committed file.**
