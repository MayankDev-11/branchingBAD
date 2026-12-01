---
tags: [roottrace, overview]
---
# Project overview

Back to [[00 Home]]

## Product
- **Name:** RootTrace. Satwik's zip called it "ROOTLINE"; it was renamed to RootTrace everywhere (see [[Frontend and Login]]).
- **Pitch:** turns wearable and phone health logs into honest, falsifiable self-experiments, with an AI layer that can only say what the evidence shows.
- **Core rule:** Python computes baselines, change points and experiment outcomes. Claude Haiku 4.5 on Amazon Bedrock (`ap-south-1`, Mumbai, model `in.anthropic.claude-haiku-4-5-20251001-v1:0`) explains results and drafts 2–3 ranked hypotheses using 6 read-only tools. Python checks every cited record id; uncited claims are dropped.
- **Privacy pitch:**
  - Raw data never goes to the AI.
  - Presidio scrubs personal details locally before anything goes to Bedrock.
  - Bedrock Guardrails run in Mask mode.
  - The UI shows "What the AI saw" beside every answer.
- **UI:** a "git graph" of your health. A trunk line holds the daily metrics. Change events are red dots. Branches are investigations; concluded ones merge back as knowledge nodes.

> **Plan vs live:** the core rule and privacy pitch above are the design. Live today: **Gemini** ranks Python's explanations. Bedrock, Guardrails and AWS are not live, and Presidio runs only if installed. See [[Mayank AI Integration]].

## The 9 rules (from CONTEXT.md, never break)
1. AI suggests, Python decides, user approves. Outcomes are computed in Python against the locked criterion.
2. Every AI claim cites record ids. Python checks each id exists and each number appears in a tool result from the same conversation (2% tolerance). Failing claims are dropped and counted in `dropped_claims`.
3. Raw data never goes to the AI; it gets scrubbed summaries only. Save exactly what was sent as `sent_to_ai`.
4. Red-flag symptoms skip the AI and show "See a doctor now, or call 112 in an emergency". The red flags are chest pain, fainting, sudden severe headache, trouble breathing, one-sided weakness and self-harm.
5. Observations are never edited. A bad reading is excluded with a reason. **Enforced by a SQLite trigger.**
6. A locked success criterion never changes. **Enforced in the DB** (`lock_criterion` trigger).
7. No diagnoses, medicines or doses. If data is thin, say "not enough data yet" and what to log.
8. Only generated demo data goes in the repo. Never commit real health exports, `.env`, `*.db` or `node_modules/`.
9. Every number shown to the user comes from Python. Confidence %, averages and counts are computed from records.

## Conventions
- `contracts/sample_*.json` are the source of truth for response shapes. To change a shape, update the sample, `api.md` and both sides in one PR.
- `frontend/src/contracts/` holds copies of `contracts/` and must stay identical.
- Dates are ISO `YYYY-MM-DD`; times are ISO 8601 with `+05:30`.
- ID prefixes:

  | Prefix | Meaning |
  |---|---|
  | `sl_` | sleep |
  | `hd_` | headache |
  | `wt_` | water |
  | `st_` | steps |
  | `sc_` | late screen |
  | `cf_` | caffeine after 4 PM |
  | `lo_` | lights out |
  | `md_` | mood |
  | `br_` | branch |
  | `ce_` | change event |
  | `exp_` | experiment |
  | `hy_` | hypothesis |
  | `kn_` | knowledge |

- Colours: open branch teal, concluded green, change event red, shared link purple.
- One demo user. Demo range is 2026-08-25 to 2026-11-22; the demo clock starts on 2026-11-20.

## Demo story (the data must show this)
- Sleep is normal until **3 Nov**, then about **47 min** lower and stays there, while late screen time rises.
- 4 of 5 headache days after 3 Nov came after nights under 6 hours. Low water is a weaker second explanation. One headache came after a good night (a counterexample).
- An earlier October investigation is already concluded: "Caffeine after 4 PM cuts my sleep by about 30 min".
- A lights-out experiment runs from mid-November. Advancing the demo clock shows sleep recovering and the headaches stopping.

Exact numbers: [[Demo Story and Numbers]].
