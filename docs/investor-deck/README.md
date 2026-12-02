# RootTrace investor deck (wHACKiest 2026, Track 3)

A standalone, 18-slide HTML deck. No build step, no server, no network needed. Revised 2 December 2026 after the founder clarifications.

## Open it

1. Double-click `index.html` (Chrome, Edge or Firefox). Keep `appendix.html` in the same folder.
2. Press **F** for full screen.

Slides are fixed at 1280 × 720 and scale to any window without distortion.

## Controls

| Key | Action |
|---|---|
| → / Space / PageDown | Next slide |
| ← / Shift+Space / PageUp | Previous slide |
| Home / End | First / last slide |
| **O** | Slide overview (click a thumbnail, Esc to close) |
| **N** | Presenter notes (talk track, timing, figures, likely questions) |
| **F** | Full screen |
| Buttons | Prev, Next, Overview, Notes, Full screen, Appendix |

`index.html#9` opens slide 9. `index.html?audit` runs a layout overflow check and prints the result at the top-left.

## Print or save as PDF

Ctrl+P → Save as PDF, margins **None**, **Background graphics** on. Page size is 1280 × 720: 18 pages, one slide each. Notes and controls are not printed.

## Timing

About 8 minutes (per-slide times are in the notes). For 7 minutes, skip slides 11 and 13 and summarise 12 and 15 in a sentence each.

## What the deck says is true (status vocabulary)

- **Working**: runs in the current app (locked criteria, personal baselines, branching UI, Apple Health import, citation checks, privacy scrubbing). Not the same as validated, production-hardened, clinically validated or legally certified.
- **Planned**: not built (prompt caching, batch digests, live wearable sync, N-of-1 templates, Teams seats and billing, account deletion).
- **Modelled**: financial assumptions (conversion, churn, CAC, blended ARPU, infrastructure and gateway costs).
- **Validated**: tested with real users. Nothing yet.

The AI cost on slides 12–16 is **measured** on the real code against AWS Bedrock (Claude Sonnet 4.6, `ap-southeast-2`, profile `au.anthropic.claude-sonnet-4-6`) on generated demo data. It replaces the earlier ₹41.07 estimate with ₹49.08 per Pro user per month. See `appendix.html`.

## Suggested demo run-of-show (all Working, generated demo data only)

1. Import an Apple Health export. 2. Show the personal baseline and the detected change. 3. Open a branch (original history untouched). 4. Set and lock the success criterion; try to edit it. 5. Advance the demo clock; show the Python-computed outcome. 6. Ask a question; show the citation checks and “What the AI saw” (scrubbed).

## Files

- `RootTrace_Investor_Deck.pptx`: the same 18-slide deck as an editable PowerPoint (native charts and tables, speaker notes on every slide, theme colours). Built from the same content as `index.html`.
- `index.html`: the deck, with presenter notes on every slide.
- `appendix.html`: repository audit, cost simulation and formulas, plan economics, M12 and Year-1 model, LTV/CAC, trial formula, Teams seat definition, privacy wording, open founder decisions, sources.
- `evidence/`: `bench.py` (synthetic benchmark), `usage_sonnet.json` and `usage_haiku.json` (token usage per call, no content), `cost_model.py` (reproduces every number: `python evidence/cost_model.py`), `model_output.json`.

## Before presenting

Read `appendix.html` section 9 (open founder decisions). The biggest: whether to stay on Sonnet 4.6 or evaluate Haiku 4.5, what a “call” means for usage caps, whether ₹718.25 blended ARPU can be defined, and the Teams seat rules. The deck states no funding amount; its ask is for design partners.
