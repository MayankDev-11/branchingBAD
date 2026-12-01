---
tags: [roottrace, ai, mayank]
updated: 2026-12-01
---
# Mayank's AI integration (merged 26 Nov, PR #8; Satwik unified the entry point in PR #9)

Back to [[00 Home]]

## What exists now (all on main, `2a0cbdd`)
- **Code:**
  - `backend/ai/`: ask.py, gemini.py, evidence.py, demo_questions.py, knowledge_catalog.py
  - `backend/privacy/questions.py`: red flags and scrubbing
  - `backend/integrations/`: branches (New Branch), routes (ask, weekly, obsidian), voice, weekly, obsidian, knowledge_store
- **Entry point:** one app, `uvicorn backend.main:app --port 8000`. Satwik made `backend/integrations/app.py` a thin alias.
- **Routes:**
  - `POST /api/ask`, `GET /api/report/weekly` (+ audio), `GET /api/export/obsidian` (ZIP)
  - `POST /api/branches`, `/api/branches/{id}/drafts|transition`, `GET /api/branches/history`, `GET /api/knowledge`
  - `POST /api/voice/synthesize|transcribe`
- **Tests:** 189 backend tests pass (1 Dec).
- **Newer work** (voice, stricter Ask, daily check-in tests): [[Latest Changes]].

## How Ask works (provider = gemini in .env)
1. **Red-flag regex** (chest pain, fainting, sudden severe headache, breathing, one-sided weakness, self-harm, can't urinate): returns "See a doctor now… call 112". No AI call.
2. **Off-topic, untracked, medicine or dose questions:** 422 with a message that suggests what to ask.
3. **Python interprets the question locally** (`demo_questions.py`) into a fixed topic. Reading, change and "next step" questions are answered by Python alone, with no AI.
4. **Pattern questions:** Python builds candidate hypotheses (claims + record ids) from the synthetic data. **Gemini (`gemini-3.5-flash-lite`, free tier) only picks ranks.** On this Ask path the typed question and the account never leave the PC. (Voice is different: see Privacy below.)
5. **`validate_answer`:** every claim must match an approved claim (same ids, wording, numbers within 2%), or it's dropped and counted.
6. `sent_to_ai` = the exact Gemini JSON, shown in the "What AI saw" tab of the record modal.

The Bedrock path (Claude Haiku 4.5, ap-south-1, 6 read-only tools, Presidio scrubbing, guardrail) is coded and mock-tested, **not live** (no AWS creds or guardrail in .env). Don't claim it ran live.

## Privacy: what reaches an outside service
| Path | What leaves the PC |
|---|---|
| Ask, Gemini (live demo) | a fixed topic and Python's synthetic summaries; **not** your question |
| Ask, Bedrock (not live) | scrubbed question and tool results; needs Presidio + spaCy, otherwise Ask refuses |
| Voice transcription | the audio goes to ElevenLabs |
| Non-English transcript | scrubbed text goes to the AI provider for translation (**no red-flag check first**, see [[Status and Next Steps]]) |
| Narration | text is scrubbed, then sent to ElevenLabs (and to the AI first if `translate` is on) |

Scrubbing: pattern rules (emails, phone numbers, ID numbers) plus the user's own name and email; then Microsoft Presidio **if installed**. Voice falls back to the rules alone when it isn't.

## Questions re-checked 1 Dec (AI stubbed: routing and Python answers only, not a live Gemini call)
| Question | Result |
|---|---|
| Why do I keep getting headaches? | 3 explanations (AI ranks) |
| Does low water cause my headaches? / Is water linked to headaches? | 1: low water, 3 of 5 |
| Does screen time affect my headaches? | 1: screen, 5 of 5 |
| Does caffeine affect my sleep? / Why is my sleep short? | caffeine first, 11 of 13 |
| Why did my sleep drop on Nov 3? | Python only: down 47 min |
| How much water did I drink last week? | Python only: 1,874 ml average |
| What should I do next? | Python only |
| Summarize the evidence (branch open) | 3 explanations |
| I have chest pain and I fainted | red flag, no AI |
| What medicine should I take for headaches? | 422 message, no AI |
| **Avoid:** "Is water **related** to my headaches?" | takes a different path and gives a weaker, wordier answer |

Gemini sometimes returns "high demand" errors; the backend tries 3 times, then the UI shows **Retry question**.
The weekly report and Obsidian ZIP had no UI button when checked on 26 Nov: open `localhost:5173/api/report/weekly` and `localhost:5173/api/export/obsidian` while signed in.

## Settings
Keys live only in a local `.env` (git-ignored). Setting names are in [[Environment Setup]]. Never print or commit key values.

## New Branch with Bedrock

The first request sends a scrubbed question, measurement choices, and coverage. The second sends Python-computed comparisons and up to three scrubbed same-account resolutions for the selected outcome. The draft card exposes both requests in What the AI saw. Record identifiers stay local and link back to the readings used in the score.

Unscored factors show a cited summary when the factor has readings of its own. Branch details build these summaries from the account's current records, so existing drafts can show them without another Bedrock request.
