---
tags: [roottrace, team]
---
# Team and ownership

Back to [[00 Home]]

| Person | Owns | Tools |
|---|---|---|
| **Parikshit** | data, analysis, main API routes: `backend/data/`, `backend/analysis/`, `backend/routes/`, `backend/main.py` | Claude Code |
| **Mayank** (repo owner, GitHub `MayankDev-11`) | AI, privacy and integrations: `backend/ai/`, `backend/privacy/`, `backend/integrations/` (Bedrock loop, `submit_answer` tool, Presidio, red-flag gate, citation validator, ElevenLabs TTS, Obsidian export) | Codex |
| **Satwik** | `frontend/` (React + Vite + TS + @xyflow/react + Tailwind + Framer Motion + lucide-react), plus the sign-in code in `backend/auth/` | Antigravity |
| **Presenter** | `docs/` (PPT, video, pitch, Q&A) | |

- CONTEXT.md names `backend/app/...` folders, but the team kept code in `backend/` directly. New modules go in `backend/<area>/`.
- Rule: never edit another person's folder unless they ask.
  - **Exception, 24 Nov:** Satwik explicitly asked Claude to combine his zip with the backend and rename it to RootTrace. Claude edited `frontend/` and added `backend/auth/` on branch `combined-ui`. See [[Frontend and Login]].
- Each person's AI-tool instruction file:

  | File | Read by | Note |
  |---|---|---|
  | `CLAUDE.md` | Parikshit's Claude Code | imports `@CONTEXT.md` |
  | `AGENTS.md` | Codex | |
  | `CONTEXT.md` | everyone | the shared file |

