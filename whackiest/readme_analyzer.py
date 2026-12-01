"""Deep multi-language repository analyzer for Personalized README Generation.

Inspects any repository + optional hackathon problem statement to extract:
- Project identity, purpose, and problem statement
- Primary & secondary project categories (AI/ML, Fintech, Web App, Developer Tool,
  plus domain overlays like Health-Tech and Data Pipeline)
- Real technologies, dependencies, and language breakdown
- Concrete functionalities extracted from source code:
  * API endpoints (FastAPI / Flask / Express / Next.js)
  * CLI commands, Git hooks, and GitHub Actions
  * Database tables & triggers
  * AI/ML models, datasets, and evaluation/guardrail components
  * Fintech workflows & security controls
  * UI views/components, test commands, and environment variable names (never values)
"""

from __future__ import annotations

import json
import os
import re
from collections import Counter
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

SKIP_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "env",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".vite",
    "coverage",
    "target",
    ".obsidian",
    ".claude",
    ".idea",
    ".vscode",
}

SKIP_FILES = {
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "poetry.lock",
    "cargo.lock",
    "uv.lock",
}

LANGUAGE_EXTS = {
    ".py": "Python",
    ".ts": "TypeScript",
    ".tsx": "TypeScript (React)",
    ".js": "JavaScript",
    ".jsx": "JavaScript (React)",
    ".go": "Go",
    ".rs": "Rust",
    ".java": "Java",
    ".kt": "Kotlin",
    ".cpp": "C++",
    ".c": "C",
    ".cs": "C#",
    ".rb": "Ruby",
    ".php": "PHP",
    ".sql": "SQL",
    ".sh": "Shell",
    ".ipynb": "Jupyter Notebook",
    ".sol": "Solidity",
}

CATEGORY_DISPLAY = {
    "ai_ml": "AI / Machine Learning",
    "fintech": "Fintech / Financial Systems",
    "web_app": "Web Application",
    "dev_tool": "Developer Tool & Automation",
    "health_tech": "Health-Tech & Personal Analytics",
    "data_pipeline": "Data Engineering & Analytics",
}

_ROUTE_PATTERNS = (
    re.compile(r"@(?:router|app)\.(get|post|put|patch|delete)\(\s*['\"]([^'\"]+)['\"]", re.I),
    re.compile(r"@(?:app|bp)\.route\(\s*['\"]([^'\"]+)['\"](?:[^)]*methods\s*=\s*\[([^\]]+)\])?", re.I),
    re.compile(r"\b(?:app|router)\.(get|post|put|patch|delete)\(\s*['\"]([^'\"]+)['\"]", re.I),
)
_ROUTER_PREFIX_RE = re.compile(r"APIRouter\(\s*[^)]*prefix\s*=\s*['\"]([^'\"]+)['\"]")
_TABLE_RE = re.compile(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:[\w]+\.)?([A-Za-z_][\w]*)", re.I)
_TRIGGER_RE = re.compile(r"CREATE\s+(?:OR\s+REPLACE\s+)?TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][\w]*)", re.I)
_ENV_VAR_RE = re.compile(
    r"(?:os\.getenv|os\.environ\.get|get_env_setting)\(\s*['\"]([A-Z][A-Z0-9_]{2,})['\"]|"
    r"os\.environ\[\s*['\"]([A-Z][A-Z0-9_]{2,})['\"]\s*\]|"
    r"process\.env\.([A-Z][A-Z0-9_]{2,})"
)
_CLI_SUBCMD_RE = re.compile(r"add_parser\(\s*['\"]([a-z0-9_-]+)['\"]|@click\.command\(\s*(?:name\s*=\s*)?['\"]?([a-z0-9_-]+)?")
_MODEL_ID_RE = re.compile(
    r"['\"]((?:gemini-[0-9a-z.-]+|gpt-[0-9a-z.-]+|claude-[0-9a-z.-]+|in\.anthropic\.claude-[0-9a-z.:-]+|"
    r"llama-[0-9a-z.-]+|mistral-[0-9a-z.-]+|eleven_[0-9a-z_]+|scribe_[0-9a-z_]+|whisper-[0-9a-z.-]+|"
    r"bert-[0-9a-z.-]+|resnet[0-9]+|xgboost|lightgbm))['\"]",
    re.I,
)


@dataclass
class RepoConfig:
    project_name: str = ""
    problem_statement: str = ""
    category_override: str = ""
    readme_mode: str = "auto"  # auto | preserve-first | full
    preserve_sections: list[str] = field(default_factory=list)
    extra_ignore: list[str] = field(default_factory=list)


@dataclass
class ProjectProfile:
    name: str
    repo_root: str
    problem_statement: str
    summary_blurb: str
    primary_category: str
    secondary_categories: list[str]
    category_label: str
    category_scores: dict[str, float]
    languages: dict[str, int]
    technologies: dict[str, list[str]]
    api_endpoints: list[dict[str, str]]
    cli_commands: list[str]
    git_hooks: list[str]
    github_workflows: list[str]
    github_actions: list[str]
    db_tables: list[str]
    db_triggers: list[str]
    ai_models: list[str]
    datasets_and_generators: list[str]
    evaluation_signals: list[str]
    fintech_workflows: list[str]
    security_controls: list[str]
    ui_views: list[str]
    env_vars: list[str]
    test_files: list[str]
    test_commands: list[str]
    install_commands: list[str]
    run_commands: list[str]
    top_level_dirs: list[dict[str, str]]
    total_files: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def load_repo_config(repo_root: Path, config_path: Path | None = None) -> RepoConfig:
    path = config_path or (repo_root / ".whackiest.json")
    if not path.is_file():
        return RepoConfig()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return RepoConfig()
    if not isinstance(raw, dict):
        return RepoConfig()

    ps = str(raw.get("problem_statement", "")).strip()
    ps_file = str(raw.get("problem_statement_file", "")).strip()
    if not ps and ps_file:
        candidate = (repo_root / ps_file).resolve()
        if candidate.is_file():
            ps = candidate.read_text(encoding="utf-8", errors="replace").strip()

    return RepoConfig(
        project_name=str(raw.get("project_name", "")).strip(),
        problem_statement=ps,
        category_override=str(raw.get("category", "")).strip().lower(),
        readme_mode=str(raw.get("readme_mode", "auto")).strip().lower() or "auto",
        preserve_sections=[str(s).strip() for s in raw.get("preserve_sections", []) if str(s).strip()],
        extra_ignore=[str(s).strip() for s in raw.get("ignore", []) if str(s).strip()],
    )


def _iter_repo_files(repo_root: Path, extra_ignore: list[str] | None = None) -> list[Path]:
    ignored_names = set(SKIP_DIRS) | set(extra_ignore or [])
    results: list[Path] = []
    for root, dirs, files in os.walk(repo_root):
        rel_root = Path(root).relative_to(repo_root)
        # Prune ignored directories in place
        dirs[:] = sorted(
            d
            for d in dirs
            if d not in ignored_names
            and not d.endswith(".egg-info")
            and f"{rel_root.as_posix()}/{d}".lstrip("./") not in ignored_names
        )
        for fname in sorted(files):
            low = fname.lower()
            if low in SKIP_FILES or low.startswith(".env") or low.endswith((".db", ".sqlite", ".sqlite3", ".pyc", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".mp4", ".mp3", ".zip", ".woff", ".woff2", ".ttf")):
                continue
            results.append(Path(root) / fname)
    return results


def _safe_read_text(path: Path, max_bytes: int = 80_000) -> str:
    try:
        if path.stat().st_size > max_bytes * 3:
            with path.open("r", encoding="utf-8", errors="replace") as fh:
                return fh.read(max_bytes)
        return path.read_text(encoding="utf-8", errors="replace")[:max_bytes]
    except OSError:
        return ""


def _parse_python_requirements(repo_root: Path) -> list[str]:
    deps: list[str] = []
    for req_file in (repo_root / "requirements.txt", repo_root / "backend" / "requirements.txt"):
        if not req_file.is_file():
            continue
        for line in _safe_read_text(req_file).splitlines():
            clean = line.split("#", 1)[0].split(";", 1)[0].strip()
            if not clean or clean.startswith("-"):
                continue
            pkg = re.split(r"[=<>!~\[\s]", clean, maxsplit=1)[0].strip().lower()
            if pkg and pkg not in deps:
                deps.append(pkg)
    pyproject = repo_root / "pyproject.toml"
    if pyproject.is_file():
        text = _safe_read_text(pyproject)
        for m in re.finditer(r"['\"]([A-Za-z0-9_.-]+)(?:[=<>!~\[][^'\"]*)?['\"]", text):
            pkg = m.group(1).lower()
            if len(pkg) >= 2 and pkg not in deps and "." not in pkg:
                deps.append(pkg)
    return deps


def _parse_package_json(repo_root: Path) -> tuple[list[str], dict[str, str], dict[str, str], str]:
    deps: list[str] = []
    scripts: dict[str, str] = {}
    bins: dict[str, str] = {}
    description = ""
    candidates = [repo_root / "package.json", repo_root / "frontend" / "package.json", repo_root / "web" / "package.json"]
    for pj in candidates:
        if not pj.is_file():
            continue
        try:
            data = json.loads(_safe_read_text(pj))
        except json.JSONDecodeError:
            continue
        if not isinstance(data, dict):
            continue
        if not description and isinstance(data.get("description"), str):
            description = data["description"].strip()
        for sec in ("dependencies", "devDependencies"):
            block = data.get(sec)
            if isinstance(block, dict):
                for k in block:
                    if k.lower() not in deps:
                        deps.append(k.lower())
        if isinstance(data.get("scripts"), dict):
            prefix = f"{pj.parent.name}:" if pj.parent != repo_root else ""
            for k, v in data["scripts"].items():
                scripts[f"{prefix}{k}"] = str(v)
        if isinstance(data.get("bin"), dict):
            for k, v in data["bin"].items():
                bins[str(k)] = str(v)
        elif isinstance(data.get("bin"), str) and isinstance(data.get("name"), str):
            bins[data["name"]] = data["bin"]
    return deps, scripts, bins, description


def _discover_problem_statement(
    repo_root: Path,
    cfg: RepoConfig,
    explicit_problem_statement: str | None,
    pkg_desc: str,
) -> tuple[str, str]:
    """Return `(problem_statement, summary_blurb)` from explicit input, config, or repo docs."""
    ps = ""
    if explicit_problem_statement:
        candidate = Path(explicit_problem_statement)
        if not candidate.is_absolute():
            candidate = repo_root / explicit_problem_statement
        if candidate.is_file():
            ps = _safe_read_text(candidate, 8000).strip()
        else:
            ps = explicit_problem_statement.strip()
    elif cfg.problem_statement:
        ps = cfg.problem_statement

    if not ps:
        for fname in ("PROBLEM_STATEMENT.md", "PROBLEM.md", "HACKATHON.md", "docs/problem_statement.md"):
            p = repo_root / fname
            if p.is_file():
                ps = _safe_read_text(p, 8000).strip()
                break

    summary_blurb = ""
    context_md = repo_root / "CONTEXT.md"
    if context_md.is_file():
        ctx = _safe_read_text(context_md, 6000)
        m = re.search(r"##\s+Product Summary\s*\n([\s\S]*?)(?:\n##\s|\Z)", ctx, re.I)
        if m:
            summary_blurb = re.sub(r"\s+", " ", m.group(1).strip())[:500]
            if not ps:
                ps = m.group(1).strip()[:1200]

    readme_md = repo_root / "README.md"
    if not summary_blurb and readme_md.is_file():
        rm = _safe_read_text(readme_md, 4000)
        paras = [
            p.strip()
            for p in re.split(r"\n\s*\n", rm)
            if p.strip() and not p.strip().startswith(("#", ">", "!", "[", "---", "```", "<"))
        ]
        if paras:
            summary_blurb = re.sub(r"\s+", " ", paras[0])[:450]

    if not summary_blurb:
        summary_blurb = pkg_desc or (ps.splitlines()[0][:300] if ps else "")
    if not ps:
        ps = summary_blurb

    return ps, summary_blurb


def _discover_project_name(repo_root: Path, cfg: RepoConfig) -> str:
    if cfg.project_name:
        return cfg.project_name
    readme = repo_root / "README.md"
    if readme.is_file():
        first_h1 = re.search(r"^#\s+(.+)$", _safe_read_text(readme, 1500), re.M)
        if first_h1:
            return first_h1.group(1).strip()
    pj = repo_root / "package.json"
    if pj.is_file():
        try:
            name = json.loads(_safe_read_text(pj)).get("name", "")
            if name:
                return str(name)
        except json.JSONDecodeError:
            pass
    pyproject = repo_root / "pyproject.toml"
    if pyproject.is_file():
        m = re.search(r'^name\s*=\s*["\']([^"\']+)["\']', _safe_read_text(pyproject, 2000), re.M)
        if m:
            return m.group(1).strip()
    return repo_root.name


def _categorize_technologies(py_deps: list[str], js_deps: list[str], rel_paths: list[str], code_corpus: str) -> dict[str, list[str]]:
    tech: dict[str, list[str]] = {
        "Frontend": [],
        "Backend & APIs": [],
        "Database & Storage": [],
        "AI / ML & Data": [],
        "Security & Privacy": [],
        "Developer & CI Automation": [],
        "Testing": [],
    }
    all_deps = set(py_deps) | set(js_deps)

    def _add(bucket: str, label: str) -> None:
        if label not in tech[bucket]:
            tech[bucket].append(label)

    # Frontend
    if "react" in all_deps:
        _add("Frontend", "React")
    if "next" in all_deps:
        _add("Frontend", "Next.js")
    if "vue" in all_deps:
        _add("Frontend", "Vue")
    if "svelte" in all_deps:
        _add("Frontend", "Svelte")
    if "vite" in all_deps:
        _add("Frontend", "Vite")
    if "tailwindcss" in all_deps:
        _add("Frontend", "Tailwind CSS")
    if "typescript" in all_deps or any(p.endswith((".ts", ".tsx")) for p in rel_paths):
        _add("Frontend", "TypeScript")
    if "@xyflow/react" in all_deps:
        _add("Frontend", "React Flow (@xyflow/react)")
    if "framer-motion" in all_deps:
        _add("Frontend", "Framer Motion")

    # Backend
    if "fastapi" in all_deps:
        _add("Backend & APIs", "FastAPI")
    if "uvicorn" in all_deps:
        _add("Backend & APIs", "Uvicorn")
    if "flask" in all_deps:
        _add("Backend & APIs", "Flask")
    if "django" in all_deps:
        _add("Backend & APIs", "Django")
    if "express" in all_deps:
        _add("Backend & APIs", "Express.js")
    if "pydantic" in all_deps:
        _add("Backend & APIs", "Pydantic")
    if "httpx" in all_deps:
        _add("Backend & APIs", "HTTPX")
    if any(p.endswith("go.mod") for p in rel_paths):
        _add("Backend & APIs", "Go")
    if any(p.endswith("cargo.toml") for p in rel_paths):
        _add("Backend & APIs", "Rust")

    # Database
    if "psycopg2-binary" in all_deps or "psycopg2" in all_deps or "psycopg" in all_deps or "pg" in all_deps:
        _add("Database & Storage", "PostgreSQL")
    if "sqlalchemy" in all_deps:
        _add("Database & Storage", "SQLAlchemy")
    if "prisma" in all_deps or "@prisma/client" in all_deps:
        _add("Database & Storage", "Prisma")
    if "redis" in all_deps or "ioredis" in all_deps:
        _add("Database & Storage", "Redis")
    if "pymongo" in all_deps or "mongoose" in all_deps:
        _add("Database & Storage", "MongoDB")
    if "sqlite3" in code_corpus and "PostgreSQL" not in tech["Database & Storage"]:
        _add("Database & Storage", "SQLite")

    # AI / ML & Data
    if "torch" in all_deps or "pytorch" in all_deps:
        _add("AI / ML & Data", "PyTorch")
    if "tensorflow" in all_deps or "keras" in all_deps:
        _add("AI / ML & Data", "TensorFlow / Keras")
    if "scikit-learn" in all_deps or "sklearn" in all_deps:
        _add("AI / ML & Data", "scikit-learn")
    if "transformers" in all_deps:
        _add("AI / ML & Data", "Hugging Face Transformers")
    if "xgboost" in all_deps:
        _add("AI / ML & Data", "XGBoost")
    if "pandas" in all_deps:
        _add("AI / ML & Data", "pandas")
    if "numpy" in all_deps:
        _add("AI / ML & Data", "NumPy")
    if "scipy" in all_deps:
        _add("AI / ML & Data", "SciPy")
    if "ruptures" in all_deps:
        _add("AI / ML & Data", "ruptures (PELT change-point detection)")
    if "langchain" in all_deps:
        _add("AI / ML & Data", "LangChain")
    if "openai" in all_deps or "openai" in code_corpus.lower():
        if "api.openai.com" in code_corpus or "openai" in all_deps:
            _add("AI / ML & Data", "OpenAI API")
    if "generativelanguage.googleapis.com" in code_corpus or "google-genai" in all_deps:
        _add("AI / ML & Data", "Google Gemini API")
    if "bedrock" in code_corpus.lower() or "boto3" in all_deps:
        _add("AI / ML & Data", "Amazon Bedrock")
    if "elevenlabs" in code_corpus.lower():
        _add("AI / ML & Data", "ElevenLabs Voice AI")

    # Security & Privacy
    if "argon2-cffi" in all_deps or "bcrypt" in all_deps:
        _add("Security & Privacy", "Argon2id / Password Hashing")
    if "cryptography" in all_deps:
        _add("Security & Privacy", "Fernet / Cryptography")
    if "presidio" in code_corpus.lower():
        _add("Security & Privacy", "PII Scrubbing (Presidio / Pattern Redaction)")
    if "defusedxml" in all_deps:
        _add("Security & Privacy", "defusedxml (Safe XML Parsing)")
    if "jsonwebtoken" in all_deps or "pyjwt" in all_deps:
        _add("Security & Privacy", "JWT Authentication")
    if "stripe" in all_deps or "razorpay" in all_deps:
        _add("Security & Privacy", "Payment Gateway Integration")

    # Dev / CI
    if any(p.startswith(".github/workflows/") for p in rel_paths):
        _add("Developer & CI Automation", "GitHub Actions")
    if any(p.startswith(".githooks/") or p == ".pre-commit-hooks.yaml" for p in rel_paths):
        _add("Developer & CI Automation", "Git Hooks (pre-commit / commit-msg)")
    if any(Path(p).name.lower() == "dockerfile" for p in rel_paths):
        _add("Developer & CI Automation", "Docker")
    if "click" in all_deps or "typer" in all_deps or "argparse" in code_corpus:
        _add("Developer & CI Automation", "CLI Tooling")

    # Testing
    if "pytest" in all_deps:
        _add("Testing", "pytest")
    if "vitest" in all_deps:
        _add("Testing", "Vitest")
    if "jest" in all_deps:
        _add("Testing", "Jest")
    if "playwright" in all_deps or "@playwright/test" in all_deps:
        _add("Testing", "Playwright")

    return {k: v for k, v in tech.items() if v}


def _describe_directory(name: str, files_in_dir: list[str]) -> str:
    low = name.lower()
    hints = {
        "backend": "Server-side APIs, data layer, analysis, and integrations",
        "frontend": "Client web application UI, components, and state",
        "src": "Core application source code",
        "app": "Application entrypoints, routes, and services",
        "api": "HTTP API endpoints and handlers",
        "models": "Model definitions, weights, or ML pipelines",
        "data": "Datasets, generators, schemas, or storage scripts",
        "datasets": "Training/evaluation datasets and loaders",
        "notebooks": "Exploratory and experimental notebooks",
        "tests": "Automated test suite and fixtures",
        "contracts": "API contracts and canonical JSON schemas",
        "docs": "Architecture guides and project documentation",
        "scripts": "Utility, setup, and automation scripts",
        "whackiest": "wHACKiest Git commit classifier and adaptive README toolkit",
        ".githooks": "Shareable Git hooks for wHACKiest commit classification",
        ".github": "GitHub Actions workflows and reusable actions",
    }
    if low in hints:
        return hints[low]
    return f"Contains {len(files_in_dir)} source/project files"


def analyze_repository(
    repo_root: Path,
    *,
    problem_statement: str | None = None,
    config_path: Path | None = None,
) -> ProjectProfile:
    """Analyze any repository and return a comprehensive, grounded ProjectProfile."""
    root = repo_root.resolve()
    cfg = load_repo_config(root, config_path)
    files = _iter_repo_files(root, cfg.extra_ignore)
    rel_paths = [f.relative_to(root).as_posix() for f in files]

    py_deps = _parse_python_requirements(root)
    js_deps, js_scripts, js_bins, pkg_desc = _parse_package_json(root)
    ps, summary_blurb = _discover_problem_statement(root, cfg, problem_statement, pkg_desc)
    project_name = _discover_project_name(root, cfg)

    languages: Counter[str] = Counter()
    api_endpoints: list[dict[str, str]] = []
    seen_endpoints: set[tuple[str, str]] = set()
    cli_commands: list[str] = list(js_bins.keys())
    git_hooks: list[str] = []
    github_workflows: list[str] = []
    github_actions: list[str] = []
    db_tables: list[str] = []
    db_triggers: list[str] = []
    ai_models: list[str] = []
    datasets_and_generators: list[str] = []
    evaluation_signals: list[str] = []
    fintech_workflows: list[str] = []
    security_controls: list[str] = []
    ui_views: list[str] = []
    env_vars: list[str] = []
    test_files: list[str] = []

    corpus_parts: list[str] = [ps]
    dir_files: dict[str, list[str]] = {}

    # Detect whether this repository has main application code outside `whackiest/`
    # so embedding the toolkit inside a host repo doesn't bias its domain detection.
    has_host_app_code = any(
        not p.startswith(("whackiest/", ".githooks/", ".github/", "notes/"))
        and Path(p).suffix.lower() in (".py", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs", ".java", ".sql")
        for p in rel_paths
    )

    for fpath, rel in zip(files, rel_paths):
        ext = fpath.suffix.lower()
        if ext in LANGUAGE_EXTS:
            languages[LANGUAGE_EXTS[ext]] += 1

        top = rel.split("/", 1)[0] if "/" in rel else "."
        if top != "." and top != "notes":
            dir_files.setdefault(top, []).append(rel)

        # Skip notes/ and test files from runtime code extraction
        is_note = rel.startswith("notes/")
        is_test = bool(re.search(r"(^|/)(tests?|__tests__|specs?)/|test_[^/]+\.py$|\.(test|spec)\.[jt]sx?$", rel, re.I))
        if is_test:
            test_files.append(rel)

        if rel.startswith(".githooks/"):
            git_hooks.append(Path(rel).name)
        elif rel.startswith(".github/workflows/") and ext in (".yml", ".yaml"):
            github_workflows.append(rel)
        elif rel.startswith(".github/actions/") and Path(rel).name in ("action.yml", "action.yaml"):
            github_actions.append(rel)

        if re.search(r"(^|/)(datasets?|data)/.*\.(csv|parquet|jsonl|json|tsv)$|generate_[^/]+\.py$|dataset[^/]*\.py$", rel, re.I):
            if not rel.startswith("contracts/") and len(datasets_and_generators) < 12:
                datasets_and_generators.append(rel)

        if re.search(r"(^|/)(pages?|views?|screens?)/.*\.(tsx|jsx|vue|svelte)$", rel, re.I) or re.search(r"(View|Page|Dashboard|Canvas)\.(tsx|jsx)$", rel):
            name = Path(rel).stem
            if name not in ui_views and len(ui_views) < 14:
                ui_views.append(name)

        if is_note:
            continue

        # Only inspect source/config files for code extraction
        if ext not in (".py", ".ts", ".tsx", ".js", ".jsx", ".sql", ".yml", ".yaml", ".go", ".rs", ".java", ".sol", ".ipynb", ".md"):
            continue
        if rel.startswith("whackiest/tests/"):
            continue

        text = _safe_read_text(fpath, 45_000)
        if not text:
            continue

        # Embedded whackiest toolkit files contribute CLI commands only, not host-domain keywords
        is_embedded_toolkit = has_host_app_code and rel.startswith("whackiest/")
        if is_embedded_toolkit:
            for cm in _CLI_SUBCMD_RE.finditer(text):
                cmd = (cm.group(1) or cm.group(2) or "").strip()
                if cmd and cmd not in cli_commands and len(cli_commands) < 20:
                    cli_commands.append(cmd)
            continue

        if len(corpus_parts) < 120:
            corpus_parts.append(text[:3000])

        # SQL schema extraction
        if ext == ".sql" or ("CREATE TABLE" in text.upper() and not is_test):
            for tm in _TABLE_RE.finditer(text):
                tname = tm.group(1)
                if tname not in db_tables:
                    db_tables.append(tname)
            for tr in _TRIGGER_RE.finditer(text):
                trname = tr.group(1)
                if trname not in db_triggers:
                    db_triggers.append(trname)

        if is_test or ext == ".md":
            continue

        # API endpoints
        router_prefix = ""
        pm = _ROUTER_PREFIX_RE.search(text)
        if pm:
            router_prefix = pm.group(1).rstrip("/")
        for pat in _ROUTE_PATTERNS:
            for m in pat.finditer(text):
                if pat is _ROUTE_PATTERNS[1]:
                    route_path = m.group(1)
                    method = (m.group(2) or "GET").replace("'", "").replace('"', "").strip()
                else:
                    method = m.group(1).upper()
                    route_path = m.group(2)
                full_path = f"{router_prefix}{route_path}" if router_prefix and not route_path.startswith(router_prefix) else route_path
                key = (method, full_path)
                if key not in seen_endpoints and len(api_endpoints) < 35:
                    seen_endpoints.add(key)
                    api_endpoints.append({"method": method, "path": full_path, "source": rel})

        # CLI subcommands
        for cm in _CLI_SUBCMD_RE.finditer(text):
            cmd = (cm.group(1) or cm.group(2) or "").strip()
            if cmd and cmd not in cli_commands and len(cli_commands) < 20:
                cli_commands.append(cmd)

        # AI Models
        for mm in _MODEL_ID_RE.finditer(text):
            mid = mm.group(1)
            if mid not in ai_models and len(ai_models) < 15:
                ai_models.append(mid)

        # Environment variable names (NEVER values!)
        for em in _ENV_VAR_RE.finditer(text):
            var = em.group(1) or em.group(2) or em.group(3)
            if var and var not in env_vars and not var.startswith("WHACKIEST_PREAPPROVED") and len(env_vars) < 30:
                env_vars.append(var)

        # Evaluation / validation / guardrail signals
        low_text = text.lower()
        for kw, label in (
            ("f1_score", "F1 score evaluation"),
            ("accuracy_score", "Classification accuracy metrics"),
            ("roc_auc", "ROC-AUC evaluation"),
            ("confusion_matrix", "Confusion matrix validation"),
            ("rmse", "RMSE regression evaluation"),
            ("dropped_claims", "Citation provenance verifier (drops uncited AI claims)"),
            ("is_red_flag", "Safety red-flag bypass gate"),
            ("presidio", "PII scrubbing before external AI calls"),
            ("guardrail", "LLM guardrails"),
            ("ruptures", "Statistical PELT change-point detection"),
        ):
            if kw in low_text and label not in evaluation_signals:
                evaluation_signals.append(label)

        # Fintech workflows & security controls
        for kw, label in (
            ("idempotency", "Idempotent transaction processing"),
            ("double_entry", "Double-entry ledger accounting"),
            ("ledger", "Ledger balance & journal tracking"),
            ("ledger_reconcil", "Automated ledger reconciliation workflow"),
            ("settlement", "Payment settlement pipeline"),
            ("fraud", "Fraud detection & anomaly scoring"),
            ("kyc", "KYC / identity verification flow"),
            ("escrow", "Escrow hold & release workflow"),
            ("stripe", "Stripe payment integration"),
            ("razorpay", "Razorpay payment integration"),
            ("upi_id", "UPI payment rails"),
        ):
            if kw in low_text and label not in fintech_workflows:
                fintech_workflows.append(label)

        for kw, label in (
            ("argon2", "Argon2id password hashing"),
            ("fernet", "Encrypted token storage (Fernet)"),
            ("hmac", "HMAC webhook/request signature verification"),
            ("rate_limit", "Request / login rate limiting"),
            ("httponly", "HttpOnly session cookie isolation"),
            ("scrub_secrets", "Automated secret redaction prior to external calls"),
            ("audit_log", "Immutable audit trail logging"),
            ("rbac", "Role-based access control (RBAC)"),
            ("oauth", "OAuth 2.0 / PKCE authorization flow"),
            ("2fa", "Two-factor authentication"),
        ):
            if kw in low_text and label not in security_controls:
                security_controls.append(label)

    corpus = "\n".join(corpus_parts)
    technologies = _categorize_technologies(py_deps, js_deps, rel_paths, corpus)

    # Category scoring across the 4 primary archetypes + domain overlays
    cat_scores = _score_project_categories(
        ps=ps,
        corpus=corpus,
        rel_paths=rel_paths,
        py_deps=py_deps,
        js_deps=js_deps,
        api_endpoints=api_endpoints,
        ui_views=ui_views,
        ai_models=ai_models,
        datasets=datasets_and_generators,
        cli_commands=cli_commands,
        git_hooks=git_hooks,
        github_actions=github_actions,
        fintech_workflows=fintech_workflows,
    )

    core_cats = ("ai_ml", "fintech", "web_app", "dev_tool")
    if cfg.category_override in CATEGORY_DISPLAY:
        primary_category = cfg.category_override
    else:
        primary_category = max(core_cats, key=lambda c: cat_scores[c])

    secondary_categories: list[str] = []
    primary_val = max(cat_scores.get(primary_category, 1.0), 1.0)
    for cat, sc in sorted(cat_scores.items(), key=lambda kv: kv[1], reverse=True):
        if cat == primary_category:
            continue
        if sc >= max(4.5, primary_val * 0.42) and len(secondary_categories) < 2:
            secondary_categories.append(cat)

    label_parts = [CATEGORY_DISPLAY.get(primary_category, primary_category)]
    for sec in secondary_categories:
        label_parts.append(CATEGORY_DISPLAY.get(sec, sec))
    category_label = " + ".join(label_parts)

    install_commands, run_commands, test_commands = _infer_commands(root, rel_paths, js_scripts, py_deps, cli_commands, git_hooks)
    top_level_dirs = [
        {"name": d, "description": _describe_directory(d, dfiles)}
        for d, dfiles in sorted(dir_files.items())
    ]

    return ProjectProfile(
        name=project_name,
        repo_root=str(root),
        problem_statement=ps,
        summary_blurb=summary_blurb,
        primary_category=primary_category,
        secondary_categories=secondary_categories,
        category_label=category_label,
        category_scores={k: round(v, 2) for k, v in cat_scores.items()},
        languages=dict(languages.most_common(10)),
        technologies=technologies,
        api_endpoints=api_endpoints,
        cli_commands=cli_commands,
        git_hooks=git_hooks,
        github_workflows=github_workflows,
        github_actions=github_actions,
        db_tables=db_tables,
        db_triggers=db_triggers,
        ai_models=ai_models,
        datasets_and_generators=datasets_and_generators,
        evaluation_signals=evaluation_signals,
        fintech_workflows=fintech_workflows,
        security_controls=security_controls,
        ui_views=ui_views,
        env_vars=env_vars,
        test_files=test_files,
        test_commands=test_commands,
        install_commands=install_commands,
        run_commands=run_commands,
        top_level_dirs=top_level_dirs,
        total_files=len(files),
    )


def _score_project_categories(
    *,
    ps: str,
    corpus: str,
    rel_paths: list[str],
    py_deps: list[str],
    js_deps: list[str],
    api_endpoints: list[dict[str, str]],
    ui_views: list[str],
    ai_models: list[str],
    datasets: list[str],
    cli_commands: list[str],
    git_hooks: list[str],
    github_actions: list[str],
    fintech_workflows: list[str],
) -> dict[str, float]:
    scores = {
        "ai_ml": 0.0,
        "fintech": 0.0,
        "web_app": 0.0,
        "dev_tool": 0.0,
        "health_tech": 0.0,
        "data_pipeline": 0.0,
    }
    all_deps = set(py_deps) | set(js_deps)
    ps_low = ps.lower()
    corpus_low = corpus.lower()

    # AI / ML
    ml_deps = {"torch", "pytorch", "tensorflow", "keras", "scikit-learn", "sklearn", "transformers", "xgboost", "lightgbm", "langchain", "ruptures", "openai", "anthropic", "google-genai"}
    scores["ai_ml"] += len(all_deps & ml_deps) * 3.0
    scores["ai_ml"] += min(6.0, len(ai_models) * 2.0)
    scores["ai_ml"] += min(4.0, len(datasets) * 1.5)
    scores["ai_ml"] += len(re.findall(r"\b(machine learning|deep learning|neural|llm|model|dataset|training|inference|classification|prediction|embedding|rag|ai)\b", ps_low)) * 1.6
    if any(p.endswith(".ipynb") for p in rel_paths):
        scores["ai_ml"] += 3.5

    # Fintech
    fin_deps = {"stripe", "razorpay", "plaid", "web3", "ccxt", "yfinance"}
    scores["fintech"] += len(all_deps & fin_deps) * 4.5
    scores["fintech"] += len(fintech_workflows) * 2.5
    scores["fintech"] += len(re.findall(r"\b(fintech|payment|transaction|ledger|banking|wallet|fraud|kyc|settlement|invoice|escrow|trading|credit|loan|upi|merchant|currency)\b", ps_low)) * 2.5
    scores["fintech"] += min(6.0, len(re.findall(r"\b(payment|transaction|ledger|wallet|fraud|settlement|escrow|kyc|balance)\b", corpus_low)) * 0.25)

    # Web App
    web_deps = {"react", "next", "vue", "svelte", "vite", "tailwindcss", "fastapi", "flask", "django", "express", "@xyflow/react"}
    scores["web_app"] += len(all_deps & web_deps) * 2.2
    scores["web_app"] += min(6.0, len(api_endpoints) * 0.6)
    scores["web_app"] += min(6.0, len(ui_views) * 1.0)
    if any(p.endswith(("index.html", "vite.config.ts", "next.config.js", "next.config.mjs")) for p in rel_paths):
        scores["web_app"] += 3.5
    scores["web_app"] += len(re.findall(r"\b(web app|dashboard|portal|platform|frontend|backend|user interface|browser|saas)\b", ps_low)) * 1.8

    # Developer Tool
    dev_deps = {"click", "typer", "commander", "yargs", "inquirer", "pre-commit"}
    scores["dev_tool"] += len(all_deps & dev_deps) * 3.5
    scores["dev_tool"] += min(5.0, len(cli_commands) * 1.2)
    if git_hooks:
        scores["dev_tool"] += 3.0
    if github_actions:
        scores["dev_tool"] += 3.0
    if any(p == ".pre-commit-hooks.yaml" for p in rel_paths):
        scores["dev_tool"] += 2.5
    scores["dev_tool"] += len(re.findall(r"\b(cli|developer tool|devtool|sdk|library|linter|pre-commit|git hook|github action|plugin|formatter|compiler|workflow automation)\b", ps_low)) * 2.4
    # If the repo has NO frontend UI and NO HTTP API, CLI/library tools score strongly
    if not ui_views and not api_endpoints and cli_commands:
        scores["dev_tool"] += 4.0

    # Domain overlays
    scores["health_tech"] += len(re.findall(r"\b(health|wearable|sleep|headache|heart rate|hrv|apple health|fitbit|medical|symptom|patient|clinical|wellness)\b", ps_low)) * 2.2
    if any("health" in p.lower() for p in rel_paths):
        scores["health_tech"] += 2.5

    scores["data_pipeline"] += len(re.findall(r"\b(etl|pipeline|ingestion|warehouse|spark|airflow|dbt|streaming|kafka)\b", ps_low)) * 2.2

    return scores


def _infer_commands(
    repo_root: Path,
    rel_paths: list[str],
    js_scripts: dict[str, str],
    py_deps: list[str],
    cli_commands: list[str],
    git_hooks: list[str],
) -> tuple[list[str], list[str], list[str]]:
    install: list[str] = []
    run: list[str] = []
    test: list[str] = []

    has_req = (repo_root / "requirements.txt").is_file()
    has_pyproject = (repo_root / "pyproject.toml").is_file()
    has_root_pkg = (repo_root / "package.json").is_file()
    has_fe_pkg = (repo_root / "frontend" / "package.json").is_file()

    if has_req:
        install.append("python -m venv .venv && pip install -r requirements.txt")
    elif has_pyproject:
        install.append("pip install -e .")
    if has_root_pkg:
        install.append("npm install")
    if has_fe_pkg:
        install.append("cd frontend && npm install")
    if git_hooks and any(p.startswith("whackiest/") for p in rel_paths):
        install.append("python -m whackiest install")

    if (repo_root / "backend" / "main.py").is_file() and "uvicorn" in py_deps:
        run.append("uvicorn backend.main:app --reload --port 8000")
    elif (repo_root / "app.py").is_file():
        run.append("python app.py")
    elif (repo_root / "main.py").is_file():
        run.append("python main.py")

    if "frontend:dev" in js_scripts:
        run.append("cd frontend && npm run dev")
    elif "dev" in js_scripts:
        run.append("npm run dev")
    elif "start" in js_scripts:
        run.append("npm start")

    if any(p == "whackiest/cli.py" for p in rel_paths):
        run.append("python -m whackiest classify")

    if "pytest" in py_deps or any("test_" in p and p.endswith(".py") for p in rel_paths):
        if any(p.startswith("backend/") for p in rel_paths):
            test.append("python -m pytest backend")
        if any(p.startswith("whackiest/tests/") for p in rel_paths):
            test.append("python -m pytest whackiest/tests")
        if not test:
            test.append("pytest")
    if "frontend:build" in js_scripts:
        test.append("cd frontend && npm run build")
    elif "test" in js_scripts:
        test.append("npm test")
    if any(p.endswith("go.mod") for p in rel_paths):
        test.append("go test ./...")
    if any(p.endswith("cargo.toml") for p in rel_paths):
        test.append("cargo test")

    return install, run, test
