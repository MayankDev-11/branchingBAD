"""Category-adaptive Personalized README Generator with existing-documentation preservation.

Design goals:
- Adapts documentation structure to the project's actual identity and category
  (AI/ML, Fintech, Web App, Developer Tool, and hybrids such as Health-Tech AI Web Apps).
- Never drops human-authored unique sections (e.g. demo stories, custom OAuth guides,
  rules, team tables, timelines) or `<!-- whackiest:preserve:start/end -->` blocks.
- Supports both:
  * `full`: generates a complete, tailored README for new/minimal repos (or on demand)
    while retaining marked and uniquely human-authored existing sections.
  * `preserve-first`: preserves rich existing READMEs verbatim and keeps a structured,
    category-aware live snapshot section in sync with the repository.
  * `auto`: picks `full` for missing/minimal READMEs and `preserve-first` for rich existing ones.
- Works with optional LLM synthesis (Gemini / OpenAI / Anthropic / GitHub Models) AND a
  rich deterministic engine offline so GitHub Actions succeeds even with zero API keys.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from .llm import call_llm_text, scrub_secrets
from .readme_analyzer import ProjectProfile, analyze_repository, load_repo_config

PRESERVE_START_RE = re.compile(r"<!--\s*whackiest:preserve:start(?:\s+([^>]*?))?\s*-->")
PRESERVE_END_RE = re.compile(r"<!--\s*whackiest:preserve:end\s*-->")

AUTO_START_MARKER = "<!-- whackiest:auto-section:start -->"
AUTO_END_MARKER = "<!-- whackiest:auto-section:end -->"

# Headings considered uniquely human-curated that should always be preserved in full mode.
HUMAN_CURATED_HEADING_KEYWORDS = (
    "demo story",
    "try the demo",
    "rules that keep it honest",
    "connecting a",
    "using your own",
    "team",
    "contributors",
    "hackathon timeline",
    "timeline",
    "roadmap",
    "screenshots",
    "demo video",
    "acknowledgements",
    "license",
    "what works",
    "known limitations",
    "disclaimer",
)


@dataclass
class ReadmeSection:
    heading: str
    level: int
    body: str

    @property
    def markdown(self) -> str:
        prefix = "#" * self.level
        return f"{prefix} {self.heading}\n\n{self.body.strip()}".strip()


@dataclass
class ParsedReadme:
    preamble: str
    sections: list[ReadmeSection]
    preserved_blocks: list[str]


@dataclass
class GenerationReport:
    readme_path: str
    changed: bool
    mode_used: str
    method: str
    primary_category: str
    secondary_categories: list[str]
    category_label: str
    technologies: dict[str, list[str]]
    sections_generated: list[str] = field(default_factory=list)
    sections_preserved: list[str] = field(default_factory=list)
    summary_markdown: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def parse_existing_readme(text: str) -> ParsedReadme:
    """Split an existing README into preamble, H2 sections, and explicit preserve blocks."""
    preserved_blocks: list[str] = []
    pos = 0
    while True:
        sm = PRESERVE_START_RE.search(text, pos)
        if not sm:
            break
        em = PRESERVE_END_RE.search(text, sm.end())
        if not em:
            break
        preserved_blocks.append(text[sm.start() : em.end()])
        pos = em.end()

    lines = text.splitlines()
    preamble_lines: list[str] = []
    sections: list[ReadmeSection] = []
    current_heading: str | None = None
    current_level = 2
    current_body: list[str] = []
    in_code_fence = False

    for line in lines:
        if line.strip().startswith("```"):
            in_code_fence = not in_code_fence
        if not in_code_fence:
            hm = re.match(r"^(##)\s+(.+?)\s*$", line)
            if hm:
                if current_heading is not None:
                    sections.append(ReadmeSection(current_heading, current_level, "\n".join(current_body).strip()))
                current_heading = hm.group(2).strip()
                current_level = len(hm.group(1))
                current_body = []
                continue
        if current_heading is None:
            preamble_lines.append(line)
        else:
            current_body.append(line)

    if current_heading is not None:
        sections.append(ReadmeSection(current_heading, current_level, "\n".join(current_body).strip()))

    return ParsedReadme(
        preamble="\n".join(preamble_lines).strip(),
        sections=sections,
        preserved_blocks=preserved_blocks,
    )


def _is_human_curated_section(heading: str, extra_preserve: list[str]) -> bool:
    low = heading.lower().strip()
    if any(low == p.lower().strip() or p.lower().strip() in low for p in extra_preserve):
        return True
    return any(kw in low for kw in HUMAN_CURATED_HEADING_KEYWORDS)


def plan_sections_for_profile(profile: ProjectProfile) -> list[str]:
    """Return an ordered, tailored section blueprint adapted to the project's category & traits."""
    cat = profile.primary_category
    secs = set(profile.secondary_categories)

    if cat == "ai_ml":
        plan = [
            "Problem Statement & Overview",
            "Models & AI Pipeline",
            "Datasets & Data Processing",
            "Evaluation Metrics & Safeguards",
            "System Architecture",
            "Installation & Reproduction",
            "Project Structure",
        ]
    elif cat == "fintech":
        plan = [
            "Financial Use Case & Problem Statement",
            "Transaction Workflows & Guarantees",
            "Security, Privacy & Risk Controls",
            "Architecture & Tech Stack",
            "API & Integration Reference",
            "Setup & Verification",
            "Project Structure",
        ]
    elif cat == "dev_tool":
        plan = [
            "Why This Tool Exists",
            "Installation & Quickstart",
            "Commands, Hooks & Workflows",
            "Integrations & Automation",
            "Configuration",
            "Testing & Verification",
            "Project Structure",
        ]
    else:  # web_app (default)
        plan = [
            "Overview & Problem Statement",
            "Key Features",
            "System Architecture",
            "Tech Stack",
            "Installation & Usage",
            "Testing & Verification",
            "Project Structure",
        ]

    # Adaptive hybrid enrichments based on secondary traits & real repository artifacts
    if "ai_ml" in secs and "Models & AI Pipeline" not in plan:
        insert_at = min(3, len(plan))
        plan.insert(insert_at, "Models, Datasets & Evaluation")
    if "fintech" in secs and "Transaction Workflows & Guarantees" not in plan:
        insert_at = min(3, len(plan))
        plan.insert(insert_at, "Financial Workflows & Security Controls")
    if "health_tech" in secs and "Privacy & Safety Safeguards" not in plan:
        insert_at = min(4, len(plan))
        plan.insert(insert_at, "Privacy & Safety Safeguards")
    if profile.api_endpoints and not any("API" in s for s in plan):
        insert_at = max(1, len(plan) - 2)
        plan.insert(insert_at, "API Reference")
    if (profile.git_hooks or profile.github_actions) and "Commands, Hooks & Workflows" not in plan:
        insert_at = max(1, len(plan) - 1)
        plan.insert(insert_at, "Developer Automation & Workflows")

    return plan


def _render_section_deterministic(title: str, profile: ProjectProfile) -> str:
    """Render a concrete, data-grounded section tailored to the project profile (no boilerplate)."""
    low = title.lower()

    if "problem statement" in low or "why this tool" in low or "overview" in low:
        lines: list[str] = []
        if profile.problem_statement:
            lines.append(profile.problem_statement.strip())
        elif profile.summary_blurb:
            lines.append(profile.summary_blurb.strip())
        else:
            lines.append(f"**{profile.name}** is a {profile.category_label} repository.")
        lines.append("")
        lines.append(f"- **Detected Project Category:** {profile.category_label}")
        if profile.languages:
            top_langs = ", ".join(f"{lang} ({cnt} files)" for lang, cnt in list(profile.languages.items())[:5])
            lines.append(f"- **Primary Languages:** {top_langs}")
        if profile.technologies:
            flat_tech = [t for vals in profile.technologies.values() for t in vals][:10]
            lines.append(f"- **Core Technologies:** {', '.join(flat_tech)}")
        return "\n".join(lines)

    if "models" in low and ("ai" in low or "datasets" in low):
        lines = []
        if profile.ai_models:
            lines.append("### Models & Providers")
            for m in profile.ai_models:
                lines.append(f"- `{m}`")
            lines.append("")
        ai_tech = profile.technologies.get("AI / ML & Data", [])
        if ai_tech:
            lines.append("### ML / Analytical Stack")
            lines.append("- " + ", ".join(ai_tech))
            lines.append("")
        if "datasets" in low and profile.datasets_and_generators:
            lines.append("### Datasets & Data Sources")
            for ds in profile.datasets_and_generators:
                lines.append(f"- `{ds}`")
            lines.append("")
        if "evaluation" in low and profile.evaluation_signals:
            lines.append("### Evaluation & Guardrails")
            for ev in profile.evaluation_signals:
                lines.append(f"- {ev}")
        if not lines:
            lines.append("Model definitions and inference logic are organized across the repository's AI modules.")
        return "\n".join(lines).strip()

    if "datasets" in low:
        lines = []
        if profile.datasets_and_generators:
            lines.append("Detected data artifacts, generators, and loaders:")
            for ds in profile.datasets_and_generators:
                lines.append(f"- `{ds}`")
        else:
            lines.append("Data ingestion and feature preparation scripts live in the repository's data/pipeline modules.")
        if profile.db_tables:
            lines.append("")
            lines.append(f"**Structured Data Tables ({len(profile.db_tables)}):** " + ", ".join(f"`{t}`" for t in profile.db_tables[:12]))
        return "\n".join(lines)

    if "evaluation" in low:
        lines = []
        if profile.evaluation_signals:
            for sig in profile.evaluation_signals:
                lines.append(f"- {sig}")
        if profile.test_files:
            lines.append(f"- Automated validation suite: **{len(profile.test_files)}** test files")
        if profile.test_commands:
            lines.append("")
            lines.append("```bash")
            lines.extend(profile.test_commands)
            lines.append("```")
        return "\n".join(lines) or "Evaluation and validation routines run through the repository's test suite."

    if "transaction workflows" in low or "financial workflows" in low:
        lines = []
        if profile.fintech_workflows:
            lines.append("Identified financial and transaction capabilities:")
            for wf in profile.fintech_workflows:
                lines.append(f"- {wf}")
        if profile.db_tables:
            lines.append("")
            lines.append(f"**Transactional Data Model:** " + ", ".join(f"`{t}`" for t in profile.db_tables[:12]))
        if profile.db_triggers:
            lines.append(f"**Database Integrity Triggers:** " + ", ".join(f"`{t}`" for t in profile.db_triggers[:8]))
        if profile.api_endpoints:
            lines.append("")
            lines.append("**Key Financial Endpoints:**")
            for ep in profile.api_endpoints[:8]:
                lines.append(f"- `{ep['method']} {ep['path']}` (`{ep['source']}`)")
        return "\n".join(lines) or "Transaction flows and ledger invariants are implemented across the core backend services."

    if "security" in low or "privacy" in low:
        lines = []
        if profile.security_controls:
            for ctrl in profile.security_controls:
                lines.append(f"- {ctrl}")
        if profile.evaluation_signals:
            for sig in profile.evaluation_signals:
                if any(k in sig.lower() for k in ("pii", "red-flag", "citation", "guardrail")):
                    lines.append(f"- {sig}")
        if profile.db_triggers:
            lines.append(f"- Database-enforced immutability / rule triggers: " + ", ".join(f"`{t}`" for t in profile.db_triggers[:6]))
        if "health_tech" in profile.secondary_categories or profile.primary_category == "health_tech":
            lines.append("- **Non-medical notice:** Outputs support personal analysis and do not constitute medical advice or diagnosis.")
        return "\n".join(lines) or "Secrets and credentials are loaded from environment variables and kept out of version control."

    if "key features" in low:
        lines = []
        if profile.ui_views:
            lines.append(f"- **Interactive Views ({len(profile.ui_views)}):** " + ", ".join(f"`{v}`" for v in profile.ui_views[:10]))
        if profile.api_endpoints:
            lines.append(f"- **Backend API Surface:** {len(profile.api_endpoints)} endpoints covering core application workflows")
        if profile.db_tables:
            lines.append(f"- **Persistent Storage:** {len(profile.db_tables)} schema tables" + (f" with {len(profile.db_triggers)} database triggers" if profile.db_triggers else ""))
        if profile.ai_models:
            lines.append(f"- **AI Capabilities:** powered by " + ", ".join(f"`{m}`" for m in profile.ai_models[:4]))
        if profile.fintech_workflows:
            lines.append("- **Financial Operations:** " + ", ".join(profile.fintech_workflows[:5]))
        if profile.git_hooks or profile.github_actions:
            lines.append("- **Repository Automation:** automated Git commit classification hooks and GitHub Actions README sync")
        return "\n".join(lines) or "Core application features are organized across the frontend and backend modules."

    if "commands, hooks" in low or "developer automation" in low:
        lines = []
        if profile.cli_commands:
            lines.append("### CLI Commands")
            for cmd in profile.cli_commands:
                lines.append(f"- `{cmd}`")
            lines.append("")
        if profile.git_hooks:
            lines.append("### Git Hooks (`.githooks/`)")
            for hook in profile.git_hooks:
                lines.append(f"- `{hook}` — automated commit analysis, suggestion, and format enforcement")
            lines.append("")
        if profile.github_workflows or profile.github_actions:
            lines.append("### GitHub Actions & Workflows")
            for wf in profile.github_workflows:
                lines.append(f"- Workflow: `{wf}`")
            for act in profile.github_actions:
                lines.append(f"- Reusable Action: `{act}`")
        return "\n".join(lines).strip() or "CLI commands and workflow scripts are exposed via the package entrypoint."

    if "integrations" in low:
        lines = []
        if profile.github_actions:
            lines.append("Use the reusable composite GitHub Action in any repository:")
            lines.append("```yaml")
            lines.append("- uses: ./" + str(Path(profile.github_actions[0]).parent.as_posix()))
            lines.append("  with:")
            lines.append("    mode: auto")
            lines.append("```")
        if profile.git_hooks:
            lines.append("")
            lines.append("Install the Git hooks locally into any repository:")
            lines.append("```bash")
            lines.append("python -m whackiest install")
            lines.append("```")
        return "\n".join(lines).strip() or "Integrates cleanly with Git, CI pipelines, and existing developer workflows."

    if "architecture" in low or "tech stack" in low:
        lines = []
        if profile.technologies:
            lines.append("| Layer | Technologies |")
            lines.append("|---|---|")
            for layer, items in profile.technologies.items():
                lines.append(f"| **{layer}** | {', '.join(items)} |")
        if profile.db_tables:
            lines.append("")
            lines.append(f"**Data Layer:** {len(profile.db_tables)} tables (`" + "`, `".join(profile.db_tables[:8]) + "`)")
        return "\n".join(lines) or "Modular architecture organized by domain responsibility."

    if "api" in low:
        if not profile.api_endpoints:
            return "Internal modules communicate through typed Python/TypeScript interfaces."
        lines = ["| Method | Endpoint | Source |", "|---|---|---|"]
        for ep in profile.api_endpoints[:20]:
            lines.append(f"| `{ep['method']}` | `{ep['path']}` | `{ep['source']}` |")
        if len(profile.api_endpoints) > 20:
            lines.append(f"\n*…and {len(profile.api_endpoints) - 20} additional endpoints.*")
        return "\n".join(lines)

    if "configuration" in low:
        lines = []
        if profile.env_vars:
            lines.append("Environment variables referenced in source code (store values in a git-ignored `.env` or repository secrets):")
            lines.append("")
            for var in profile.env_vars[:18]:
                lines.append(f"- `{var}`")
        else:
            lines.append("Works out of the box with zero mandatory environment variables; optional settings can live in `.whackiest.json`.")
        return "\n".join(lines)

    if "installation" in low or "setup" in low:
        lines = []
        if profile.install_commands:
            lines.append("### Install")
            lines.append("```bash")
            lines.extend(profile.install_commands)
            lines.append("```")
            lines.append("")
        if profile.run_commands:
            lines.append("### Run")
            lines.append("```bash")
            lines.extend(profile.run_commands)
            lines.append("```")
            lines.append("")
        if profile.env_vars:
            lines.append("### Environment Variables")
            lines.append("Configure as needed (never commit secrets): " + ", ".join(f"`{v}`" for v in profile.env_vars[:12]))
        return "\n".join(lines).strip() or "Clone the repository and follow the package manifest to install dependencies."

    if "testing" in low:
        lines = [f"Automated test suite spans **{len(profile.test_files)}** test files."]
        if profile.test_commands:
            lines.append("")
            lines.append("```bash")
            lines.extend(profile.test_commands)
            lines.append("```")
        return "\n".join(lines)

    if "project structure" in low:
        lines = ["| Directory | Purpose |", "|---|---|"]
        for d in profile.top_level_dirs[:14]:
            lines.append(f"| `{d['name']}/` | {d['description']} |")
        return "\n".join(lines)

    return profile.summary_blurb or ""


def _render_preserve_first_snapshot(profile: ProjectProfile) -> str:
    """Render the auto-maintained, category-aware section injected into a rich existing README."""
    section_plan = plan_sections_for_profile(profile)
    lines: list[str] = [
        AUTO_START_MARKER,
        "## Automated Project Profile & Developer Workflow",
        "",
        f"> Auto-maintained by the **wHACKiest Personalized README Action** · Detected category: **{profile.category_label}**",
        "",
        "### Repository Snapshot",
        f"- **Category Profile:** {profile.category_label}",
        f"- **Analyzed Footprint:** {profile.total_files} tracked files across {len(profile.top_level_dirs)} top-level modules",
    ]
    if profile.languages:
        lang_str = ", ".join(f"{k} ({v})" for k, v in list(profile.languages.items())[:5])
        lines.append(f"- **Languages:** {lang_str}")
    if profile.api_endpoints:
        lines.append(f"- **API Surface:** {len(profile.api_endpoints)} discovered HTTP endpoints")
    if profile.db_tables:
        lines.append(f"- **Schema & Safeguards:** {len(profile.db_tables)} tables, {len(profile.db_triggers)} database triggers")
    if profile.ai_models:
        lines.append(f"- **AI & Voice Models:** " + ", ".join(f"`{m}`" for m in profile.ai_models[:6]))
    if profile.evaluation_signals:
        lines.append(f"- **Verification & Guardrails:** " + "; ".join(profile.evaluation_signals[:5]))
    if profile.test_files:
        lines.append(f"- **Automated Tests:** {len(profile.test_files)} test files")

    if profile.git_hooks or profile.github_workflows or profile.github_actions:
        lines.extend(["", "### wHACKiest Repository Automation"])
        if profile.git_hooks:
            lines.append(
                "- **Intelligent Commit Hooks (`.githooks/`):** "
                + ", ".join(f"`{h}`" for h in profile.git_hooks)
                + " — analyzes staged diffs, classifies commits into the 9 wHACKiest categories (`whack`, `unbreak`, `polish`, `brainwave`, `experiment`, `blueprint`, `scribble`, `tune`, `checkpoint`), handles mixed/ambiguous changes with split suggestions, and lets developers review/edit before committing."
            )
            lines.append("  - Enable locally: `python -m whackiest install` (or `python -m whackiest commit` for guided commits).")
        if profile.github_actions:
            lines.append(
                "- **Reusable Personalized README Action:** `"
                + "`, `".join(profile.github_actions)
                + "`"
            )
        if profile.github_workflows:
            lines.append(
                "- **Automated README Workflow:** `"
                + "`, `".join(profile.github_workflows)
                + "` (runs on relevant pushes and manual dispatch while preserving existing hand-written documentation)."
            )

    lines.extend([
        "",
        f"<sub>Tailored section blueprint for this repository: {' · '.join(section_plan)}</sub>",
        AUTO_END_MARKER,
    ])
    return "\n".join(lines)


def _synthesize_full_with_llm(
    profile: ProjectProfile,
    section_plan: list[str],
    preserved_sections: list[ReadmeSection],
    preserved_blocks: list[str],
    *,
    repo_root: Path,
    provider: str,
) -> tuple[str | None, str]:
    system_prompt = (
        "You are an expert technical writer generating a personalized, authentic GitHub README.md.\n"
        "Strict rules:\n"
        "1. Tailor structure and prose specifically to the detected project category and problem statement.\n"
        "2. Avoid generic template filler. Reference ONLY real files, models, endpoints, commands, and facts present in the dossier.\n"
        "3. Follow the provided tailored section blueprint.\n"
        "4. Preserve every provided human-curated section and every `<!-- whackiest:preserve:start/end -->` block verbatim.\n"
        "5. Never output API keys, credentials, or secrets.\n"
        "6. Output clean GitHub-flavored Markdown only (no wrapping code fences around the whole README)."
    )

    dossier = {
        "name": profile.name,
        "category_label": profile.category_label,
        "primary_category": profile.primary_category,
        "secondary_categories": profile.secondary_categories,
        "problem_statement": profile.problem_statement[:1800],
        "languages": profile.languages,
        "technologies": profile.technologies,
        "api_endpoints": profile.api_endpoints[:20],
        "cli_commands": profile.cli_commands,
        "git_hooks": profile.git_hooks,
        "github_workflows": profile.github_workflows,
        "github_actions": profile.github_actions,
        "db_tables": profile.db_tables,
        "db_triggers": profile.db_triggers,
        "ai_models": profile.ai_models,
        "datasets_and_generators": profile.datasets_and_generators,
        "evaluation_signals": profile.evaluation_signals,
        "fintech_workflows": profile.fintech_workflows,
        "security_controls": profile.security_controls,
        "ui_views": profile.ui_views,
        "env_vars": profile.env_vars,
        "install_commands": profile.install_commands,
        "run_commands": profile.run_commands,
        "test_commands": profile.test_commands,
        "top_level_dirs": profile.top_level_dirs,
    }

    preserved_text = "\n\n".join(s.markdown for s in preserved_sections[:6])
    blocks_text = "\n\n".join(preserved_blocks[:4])

    user_prompt = (
        f"Tailored section blueprint:\n{json.dumps(section_plan, indent=2)}\n\n"
        f"Repository Dossier:\n{json.dumps(dossier, indent=2)}\n\n"
        + (f"Existing human-curated sections to preserve:\n{preserved_text}\n\n" if preserved_text else "")
        + (f"Explicit preserved marker blocks (must appear verbatim):\n{blocks_text}\n\n" if blocks_text else "")
        + "Write the complete personalized README.md now."
    )

    text, used = call_llm_text(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        repo_root=repo_root,
        provider=provider,
        expect_json=False,
        timeout=25.0,
        max_tokens=3000,
    )
    if not text or "# " not in text:
        return (None, "offline")

    cleaned = scrub_secrets(text.strip())
    # Post-generation preservation guard: ensure every explicit preserve block & curated heading survived intact.
    for blk in preserved_blocks:
        if blk not in cleaned:
            cleaned += "\n\n" + blk
    for sec in preserved_sections:
        heading_re = re.compile(rf"^#{{2,3}}\s+{re.escape(sec.heading)}\s*$", re.I | re.M)
        if not heading_re.search(cleaned):
            cleaned += "\n\n" + sec.markdown
    return (cleaned + "\n", f"llm:{used}")


def _build_full_deterministic(
    profile: ProjectProfile,
    section_plan: list[str],
    parsed_existing: ParsedReadme | None,
    preserved_sections: list[ReadmeSection],
) -> str:
    parts: list[str] = [f"# {profile.name}"]

    # Preserve top-level callout alerts (`> [!IMPORTANT]`, `> [!WARNING]`) from existing preamble
    if parsed_existing and parsed_existing.preamble:
        callout_lines = [ln for ln in parsed_existing.preamble.splitlines() if ln.strip().startswith(">")]
        if callout_lines:
            parts.append("\n".join(callout_lines))

    # Preserved blocks inside preamble
    preamble_blocks = [
        b for b in (parsed_existing.preserved_blocks if parsed_existing else [])
        if parsed_existing and b in parsed_existing.preamble
    ]
    for blk in preamble_blocks:
        parts.append(blk)

    # Category-tailored generated sections
    generated_lower = set()
    for sec_title in section_plan:
        body = _render_section_deterministic(sec_title, profile)
        if body.strip():
            parts.append(f"## {sec_title}\n\n{body.strip()}")
            generated_lower.add(sec_title.lower())

    # Append preserved human-curated existing sections not duplicated
    for sec in preserved_sections:
        if sec.heading.lower() not in generated_lower:
            parts.append(sec.markdown)

    # Ensure any remaining explicit preserve blocks are retained verbatim
    assembled = "\n\n".join(parts)
    if parsed_existing:
        for blk in parsed_existing.preserved_blocks:
            if blk not in assembled:
                assembled += "\n\n" + blk

    assembled += (
        f"\n\n---\n\n<sub>Generated & maintained by **wHACKiest Personalized README Generator** · "
        f"Category: {profile.category_label}</sub>\n"
    )
    return scrub_secrets(assembled)


def _merge_preserve_first(existing_text: str, snapshot_block: str) -> str:
    """Insert or update the managed snapshot block without altering existing human prose."""
    if AUTO_START_MARKER in existing_text and AUTO_END_MARKER in existing_text:
        pattern = re.compile(
            re.escape(AUTO_START_MARKER) + r"[\s\S]*?" + re.escape(AUTO_END_MARKER),
            re.MULTILINE,
        )
        updated = pattern.sub(lambda _m: snapshot_block, existing_text, count=1)
        return updated if updated.endswith("\n") else updated + "\n"

    # Insert cleanly right before a trailing footer (`---` + `<sub>...`) if present, else append
    footer_match = re.search(r"\n---\s*\n<sub>[^\n]+</sub>\s*$", existing_text.rstrip())
    if footer_match:
        before = existing_text[: footer_match.start()].rstrip()
        footer = existing_text[footer_match.start() :].strip()
        return f"{before}\n\n{snapshot_block}\n\n{footer}\n"

    return existing_text.rstrip() + "\n\n" + snapshot_block + "\n"


def generate_readme(
    repo_root: Path,
    *,
    readme_rel_path: str = "README.md",
    problem_statement: str | None = None,
    config_path: Path | None = None,
    mode: str = "auto",
    use_llm: bool = True,
    llm_provider: str = "auto",
    write: bool = False,
) -> tuple[str, GenerationReport, ProjectProfile]:
    """Analyze a repository and synthesize or update its personalized README."""
    root = repo_root.resolve()
    cfg = load_repo_config(root, config_path)
    profile = analyze_repository(root, problem_statement=problem_statement, config_path=config_path)

    readme_path = (root / readme_rel_path).resolve()
    existing_text = readme_path.read_text(encoding="utf-8", errors="replace") if readme_path.is_file() else ""
    parsed_existing = parse_existing_readme(existing_text) if existing_text.strip() else None

    effective_mode = (mode or cfg.readme_mode or "auto").lower().strip()
    if effective_mode == "auto":
        # Rich existing README (>= 45 lines and >= 4 H2 sections) defaults to preserve-first
        if parsed_existing and len(existing_text.splitlines()) >= 45 and len(parsed_existing.sections) >= 4:
            effective_mode = "preserve-first"
        else:
            effective_mode = "full"

    section_plan = plan_sections_for_profile(profile)
    preserved_sections: list[ReadmeSection] = []
    if parsed_existing:
        for sec in parsed_existing.sections:
            if _is_human_curated_section(sec.heading, cfg.preserve_sections):
                preserved_sections.append(sec)

    method = "deterministic"
    if effective_mode == "preserve-first" and existing_text.strip():
        snapshot = _render_preserve_first_snapshot(profile)
        new_content = _merge_preserve_first(existing_text, snapshot)
        sections_preserved = [s.heading for s in (parsed_existing.sections if parsed_existing else []) if "Automated Project Profile" not in s.heading]
        sections_generated = ["Automated Project Profile & Developer Workflow"]
    else:
        effective_mode = "full"
        new_content = ""
        if use_llm:
            llm_out, used = _synthesize_full_with_llm(
                profile,
                section_plan,
                preserved_sections,
                parsed_existing.preserved_blocks if parsed_existing else [],
                repo_root=root,
                provider=llm_provider,
            )
            if llm_out:
                new_content = llm_out
                method = used
        if not new_content:
            new_content = _build_full_deterministic(profile, section_plan, parsed_existing, preserved_sections)
            method = "deterministic"
        sections_generated = list(section_plan)
        sections_preserved = [s.heading for s in preserved_sections]

    # Normalize line endings consistently
    normalized_existing = existing_text.replace("\r\n", "\n")
    normalized_new = new_content.replace("\r\n", "\n")
    changed = normalized_existing != normalized_new

    if write and changed:
        readme_path.parent.mkdir(parents=True, exist_ok=True)
        readme_path.write_text(normalized_new, encoding="utf-8", newline="\n")

    summary_lines = [
        f"### wHACKiest Personalized README Report — `{profile.name}`",
        "",
        f"- **Detected Category:** {profile.category_label}",
        f"- **Update Mode:** `{effective_mode}` (`{method}`)",
        f"- **README Changed:** `{'yes' if changed else 'no'}` (`{readme_rel_path}`)",
        f"- **Technologies Found:** {', '.join(t for vals in profile.technologies.values() for t in vals) or 'None detected'}",
        f"- **Sections Generated / Updated:** {', '.join(sections_generated) or 'None'}",
        f"- **Existing Sections Preserved:** {len(sections_preserved)} ({', '.join(sections_preserved[:8])}{'...' if len(sections_preserved) > 8 else ''})"
        if sections_preserved
        else "- **Existing Sections Preserved:** 0 (fresh README)",
    ]

    report = GenerationReport(
        readme_path=str(readme_path),
        changed=changed,
        mode_used=effective_mode,
        method=method,
        primary_category=profile.primary_category,
        secondary_categories=profile.secondary_categories,
        category_label=profile.category_label,
        technologies=profile.technologies,
        sections_generated=sections_generated,
        sections_preserved=sections_preserved,
        summary_markdown="\n".join(summary_lines),
    )
    return normalized_new, report, profile
