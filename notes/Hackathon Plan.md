---
tags: [roottrace, hackathon, plan]
updated: 2026-12-01
---
# Hackathon plan (24-hour sprint, 1-2 Dec 2026)

Back to [[00 Home]]. **We got selected.** This replaces any older note that says we are only building a demo.

Sources: the team's "RootTrace — Build Plan, Architecture & Pitch" PDF (the **target** design, not stored in the repo) and the code at `cc3c343` (what is **built**). "Built" here means present in the code. The latest test run was 189 passing on 1 Dec ([[Latest Changes]]); the newest screens were not clicked through.

> [!warning] Check the rules first
> The build plan lists a risk: **pre-building before 1 Dec may not be allowed**. Its fallback: keep the older code as the Round 1 prototype and **rebuild the six MVP items** in the sprint. The actual organiser rule is not recorded here. **Ask the organisers before building on the existing code**, and be open about what was built earlier.

**Goal:** a working product for the six MVP items. It is **not** ready for real users' health data. Keep demo and simulated parts clearly labelled.

## The six MVP items
| # | Item (from the plan) | Built today | Missing or open |
|---|---|---|---|
| 1 | Import: Apple Health `export.xml` upload (streamed, personal details stripped) plus the demo dataset. Health Connect ZIP and CSV if time allows | Apple Health `.xml` / `.zip` upload; demo dataset | Health Connect ZIP and CSV |
| 2 | Graph homepage: stream view, branch status colours, a knowledge node on the trunk when a branch concludes | Built, on demo data | Imported data isn't shown (see below) |
| 3 | Investigation flow: question, 2-3 ranked hypotheses, locked experiment, demo-clock fast-forward, outcome decided in Python, knowledge merged | Full flow on the demo investigation. User-created branches get daily check-in tests | Check-in tests need 7 real days; the demo clock doesn't move them |
| 4 | Provenance: AI claim to evidence to observation to raw record | Built | |
| 5 | Privacy: Presidio scrubbing, Bedrock Guardrail, red-flag rules, "What the AI saw" | Red-flag rules, pattern scrubbing, "What the AI saw" | Presidio is optional (not installed on Parikshit's PC); Guardrail not live; voice red-flag gap ([[Status and Next Steps]]) |
| 6 | Spoken nudges (ElevenLabs), Connect with Google, Obsidian export (ZIP, one file per knowledge record and branch) | ElevenLabs voice and weekly report audio; Google Health connect (Judge Demo simulated); ZIP route `/api/export/obsidian` | Real Google never tested; the UI exports a single note and has no button for the ZIP; check that the voice features match "nudges" |

**Stretch, only after all six work:** cross-branch dotted lines, confidence rings, a "what I was wrong about" list, merge animation, lab-report upload. (Some evidence links and branch animation already exist.)

## Biggest product gap
Imported Apple Health data goes to `apple_health.db` and Google Health data to a per-user database. **The graph, investigations and Ask do not read either one**; they run on the demo store. Connecting a user's own data safely (one store per user, never mixed with demo data) is the main step from demo to product.

## Plan vs built
| Plan | Today |
|---|---|
| Claude Haiku 4.5 on Amazon Bedrock | Gemini ranks Python's explanations; Bedrock path coded, not live |
| Bedrock Guardrail as a second privacy layer | Not live |
| Hosted on AWS | Runs on one laptop |
| Presidio scrubbing | Used only if installed |

## Sprint hours in the plan
| Hours | Work |
|---|---|
| 0-6 | Each person builds their layer on demo data, no integration |
| 6 (gate) | Frontend shows real backend data. If missed by 2 hours, drop voice and export |
| 6-14 | Investigation flow end to end, question to knowledge on the trunk |
| 14-18 | Privacy layer, voice check-in, Obsidian export |
| 18-22 | Polish the one demo story; fix bugs only |
| 22-24 | Rehearse the demo five times; add nothing |

Working habits in the plan: one branch per person, merge to `main` at least twice a day, commit often with a message saying what now works, short check-ins on what works and what's blocked.

## Fallbacks from the plan
- Venue Wi-Fi fails: run the full stack on one laptop and record a backup video. (Gemini and ElevenLabs still need internet.)
- Large or broken Apple export: for the demo, upload a small trimmed export that has been tested.
- ElevenLabs limit or noise: browser speech recognition, then typing.
- Cluttered graph: show at most 8 branches; collapse older concluded ones.

## Suggested order (a suggestion, not agreed by the team)
1. Get the organisers' rule on existing code.
2. Fix the voice red-flag gap (Satwik / Mayank). It breaks a trust rule.
3. Let imported data drive the graph and investigations (Parikshit, with Satwik).
4. Obsidian ZIP button; Health Connect / CSV only if time is left.
5. Say honestly what is simulated or not live.
