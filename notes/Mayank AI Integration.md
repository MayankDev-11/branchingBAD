---
tags: [roottrace, ai, mayank]
updated: 2026-12-01
---
# Mayank's AI integration (merged 26 Nov, PR #8; Satwik unified the entry point in PR #9)

Back to [[00 Home]]

## What exists now (updated 1 Dec, through Bedrock `155171c` & PR #27)
- **Code:**
  - `backend/ai/`: `ask.py`, `bedrock.py` (`new_bedrock_client`), `gemini.py`, `evidence.py`, `demo_questions.py`, `knowledge_catalog.py`, `requirements.txt` (`boto3`, `presidio-analyzer`)
  - `backend/privacy/questions.py`: red flags (English, Hindi, Kannada) and scrubbing
  - `backend/integrations/`: `branches.py`, `bedrock_drafts.py`, `branch_drafts.py`, `branch_evidence.py`, `workspace_tests.py`, `habits.py`, `routes.py`, `voice.py`, `weekly.py`, `account_export.py`, `knowledge_store.py`, `connect.py`, `google_health.py`, `google_health_sim.py`
- **Entry point:** one app, `uvicorn backend.main:app --port 8000`. Satwik made `backend/integrations/app.py` a thin alias.
- **Routes:**
  - `POST /api/ask`, `GET /api/report/weekly`, `GET /api/report/weekly/audio/{audio_id}`, `GET /api/export/account` (ZIP)
  - `POST /api/branches`, `/api/branches/{id}/drafts|transition|tests...`, `/api/branches/{id}/habit...`, `GET /api/branches/history`, `GET /api/knowledge`
  - `GET /api/automation/habits/due`, `POST /api/automation/habits/callback` (n8n `X-RootTrace-Secret`)
  - `GET /api/voice/presets`, `POST /api/voice/synthesize|transcribe`, `/api/connect/google/...`
- **Tests:** Backend tests mock Bedrock, Gemini, ElevenLabs, and n8n (including `test_bedrock_drafts.py` and `test_habits.py`).
- **Newer work** (voice, stricter Ask, daily check-in tests, habits, Bedrock New Branch): [[Latest Changes]].

## How Ask & Drafts work (`ROOTTRACE_AI_PROVIDER`: default `bedrock`, or `gemini`)
1. **Red-flag regex** (chest pain, fainting, sudden severe headache, breathing, one-sided weakness, self-harm, can't urinate — plus Hindi/Kannada `MULTILINGUAL_RED_FLAGS`): returns "See a doctor now… call 112". No AI call.
2. **Off-topic, untracked, medicine or dose questions:** 422 with a message that suggests what to ask.
3. **Python interprets the question locally** (`demo_questions.py`) into a fixed topic. Reading, change and "next step" questions are answered by Python alone, with no AI.
4. **Pattern questions (Gemini Ask):** Python builds candidate hypotheses (claims + record ids) from the synthetic data. **Gemini (`gemini-3.5-flash-lite`, free tier) only picks ranks.** On this Ask path the typed question and the account never leave the PC. (Voice is different: see Privacy below.)
5. **`validate_answer`:** every claim must match an approved claim (same ids, wording, numbers within 2%), or it's dropped and counted.
6. `sent_to_ai` = the exact JSON sent to the AI, shown in the "What AI saw" / "What the AI saw" views.

The **Bedrock** client (`backend/ai/bedrock.py`) reads `AWS_REGION` / `AWS_DEFAULT_REGION` (default `ap-south-1`), `BEDROCK_MODEL_ID`, `BEDROCK_GUARDRAIL_ID`, `BEDROCK_GUARDRAIL_VERSION`, and `AWS_BEARER_TOKEN_BEDROCK` (or AWS profile). Bedrock Ask uses 6 read-only tools over demo evidence; **Bedrock New Branch** (`bedrock_drafts.py`) queries the signed-in account's own `health_connection(user)` (`rt_demo` or `rt_user_<hash>`) over a 60-day window.

## Privacy: what reaches an outside service
| Path | What leaves the PC |
|---|---|
| Ask, Gemini | a fixed topic and Python's synthetic summaries; **not** your question |
| Ask, Bedrock | scrubbed question and tool results; requires Presidio + spaCy `en_core_web_sm`, otherwise Ask refuses |
| New Branch, Bedrock (`bedrock_drafts.py`) | 2 requests: (1) scrubbed question + measurement coverage, (2) Python-computed comparisons + up to 3 scrubbed same-account resolutions; requires Presidio + spaCy `en_core_web_sm` + Guardrails; record IDs stay local |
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
The weekly report is available at `localhost:5173/api/report/weekly` after sign-in. The account archive is available through **Download my data** in Data & help and Privacy & settings.

## Settings
Keys live only in a local `.env` (git-ignored). Setting names are in [[Environment Setup]]. Never print or commit key values.

## New Branch with Bedrock

The first request sends a scrubbed question, measurement choices, and coverage. The second sends Python-computed comparisons and up to three scrubbed same-account resolutions for the selected outcome. The draft card exposes both requests in What the AI saw. Record identifiers stay local and link back to the readings used in the score.

Unscored factors show a cited summary when the factor has readings of its own. Branch details build these summaries from the account's current records, so existing drafts can show them without another Bedrock request.
