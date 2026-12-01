"""Intelligent staged-diff analyzer, wHACKiest commit classifier, and message generator.

Combines:
1. Fast, transparent multi-signal static diff analysis across all 9 wHACKiest categories
   (works 100% offline with zero external dependencies).
2. Explicit ambiguity & multi-category detection with companion-file awareness (e.g.
   feature + its unit tests stays `whack`) and actionable split suggestions when
   unrelated categories are mixed together.
3. Optional LLM refinement (Gemini / OpenAI / Anthropic / GitHub Models) on
   secret-scrubbed diffs with strict JSON validation and automatic fallback.
"""

from __future__ import annotations

import json
import math
import re
import subprocess
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from . import CATEGORY_MAP, COMMIT_CATEGORIES, COMMIT_MESSAGE_PATTERN, COMPANION_PREFIXES, VALID_PREFIXES
from .llm import call_llm_json, scrub_secrets

_LOCKFILES = {
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "poetry.lock",
    "cargo.lock",
    "composer.lock",
    "gemfile.lock",
    "uv.lock",
}

_SENSITIVE_FILENAMES = (".env", ".pem", ".key", ".p12", ".pfx", "id_rsa", "id_ed25519")

_TEST_PATH_RE = re.compile(
    r"(^|/)(tests?|__tests__|spec|specs|cypress|playwright|e2e)/|"
    r"(^|/)(test_[^/]+|[^/]+_test\.[^/]+|[^/]+\.(test|spec)\.[^/]+|conftest\.py|pytest\.ini|vitest\.config\.[^/]+|jest\.config\.[^/]+)$",
    re.IGNORECASE,
)
_DOC_PATH_RE = re.compile(
    r"(^|/)(docs?|notes|wiki)/|"
    r"(^|/)(readme|changelog|contributing|license|architecture|context|agents|claude|gemini)([^/]*)\.(md|rst|txt)$|"
    r"\.(md|mdx|rst|adoc)$",
    re.IGNORECASE,
)
_STYLE_PATH_RE = re.compile(
    r"\.(css|scss|sass|less|styl|svg)$|"
    r"(^|/)(styles?|themes?|fonts?|icons?|assets)/|"
    r"tailwind\.config\.[^/]+$|postcss\.config\.[^/]+$",
    re.IGNORECASE,
)
_UI_CODE_PATH_RE = re.compile(
    r"\.(tsx|jsx|vue|svelte|html)$|(^|/)(components?|pages?|views?|layouts?|ui)/",
    re.IGNORECASE,
)
_AI_PATH_RE = re.compile(
    r"(^|/)(ai|ml|llm|models?|prompts?|embeddings?|rag|inference|training|agents?|nlp|vision|predictors?|classifiers?)/|"
    r"(^|/)[^/]*(gemini|openai|anthropic|bedrock|claude|llm|prompt|model|embed|predict|classify|train|inference|guardrail|rag)[^/]*\.(py|ts|js|ipynb)$",
    re.IGNORECASE,
)
_EXPERIMENT_PATH_RE = re.compile(
    r"(^|/)(experiments?|prototypes?|poc|sandbox|playground|scratch|spikes?|notebooks?|demos?)/|"
    r"(^|/)[^/]*(prototype|poc|spike|sandbox|experiment|playground)[^/]*\.|"
    r"\.ipynb$",
    re.IGNORECASE,
)
_BLUEPRINT_PATH_RE = re.compile(
    r"(^|/)(\.github|\.githooks|migrations?|schemas?|contracts?|infra|deploy|docker|k8s|terraform|scripts)/|"
    r"(^|/)(schema\.sql|dockerfile|docker-compose[^/]*|makefile|pyproject\.toml|setup\.py|setup\.cfg|"
    r"requirements[^/]*\.txt|package\.json|tsconfig[^/]*\.json|vite\.config\.[^/]+|\.pre-commit[^/]*\.ya?ml|\.whackiest\.json)$",
    re.IGNORECASE,
)
_PERF_PATH_RE = re.compile(
    r"(^|/)(bench|benchmarks?|perf|performance|cache|caching|pool)/|"
    r"(^|/)[^/]*(cache|bench|perf|pool|optimiz|batch)[^/]*\.",
    re.IGNORECASE,
)

# Semantic patterns scanned against added (`+`) and removed (`-`) diff lines.
_UNBREAK_PATTERNS = (
    re.compile(r"\b(fix(?:ed|es|ing)?|bug|hotfix|crash|regression|race\s*condition|deadlock|workaround|patch)\b", re.I),
    re.compile(r"\b(fallback|retry|retries|backoff|timeout|null\s*check|guard|prevent|sanitize|escape)\b", re.I),
    re.compile(r"\b(CREATE\s+OR\s+REPLACE|IF\s+NOT\s+EXISTS|ON\s+CONFLICT|COALESCE)\b", re.I),
    re.compile(r"\b(except\s+\w+|catch\s*\(|raise\s+HTTPException|is\s+None|!==\s*null|===\s*undefined|\?\.)\b"),
)
_POLISH_PATTERNS = (
    re.compile(r"\b(className|style=|tailwind|@media|@keyframes|transition|animate-|hover:|focus:|dark:|rounded-|shadow-)\b"),
    re.compile(r"\b(padding|margin|font-size|font-weight|border-radius|background-color|backdrop-filter|z-index|grid-template|flex-direction)\b"),
    re.compile(r"\b(aria-[a-z]+|tabIndex|role=|placeholder=|tooltip|whileHover|whileTap|framer-motion|lucide-react)\b"),
)
_BRAINWAVE_PATTERNS = (
    re.compile(r"\b(import\s+(?:torch|tensorflow|keras|sklearn|transformers|openai|anthropic|langchain|ruptures|xgboost|lightgbm)|from\s+(?:torch|sklearn|transformers|google\.genai|langchain|boto3))\b"),
    re.compile(r"\b(systemInstruction|system_prompt|generateContent|bedrock-runtime|converse|embeddings?|vector_store|cosine_similarity|prompt_template|few_shot|rag|guardrail|tokenize|temperature|maxOutputTokens)\b", re.I),
    re.compile(r"\b(predict|classify|inference|fine_tune|epoch|loss_fn|accuracy|f1_score|precision|recall|auc|change_point|pelt)\b", re.I),
)
_EXPERIMENT_PATTERNS = (
    re.compile(r"\b(prototype|experimental|experiment_|poc|spike|a/b\s*test|feature_flag|sandbox|simulated|mock_demo)\b", re.I),
)
_BLUEPRINT_PATTERNS = (
    re.compile(r"\b(interface\s+\w+|abstract\s+class|class\s+\w+\(Protocol\)|@abstractmethod|CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+(?:OR\s+REPLACE\s+)?TRIGGER|migration)\b"),
    re.compile(r"\b(refactor|restructure|decouple|extract(?:ed)?\s+(?:module|helper|layer|service)|architecture|dependency\s+injection)\b", re.I),
)
_TUNE_PATTERNS = (
    re.compile(r"\b(lru_cache|functools\.cache|useMemo|useCallback|React\.memo|React\.lazy|debounce|throttle)\b"),
    re.compile(r"\b(execute_values|executemany|bulk_insert|bulk_create|batch_size|chunk_size|chunking|connection\s*pool|ThreadedConnectionPool|CREATE\s+INDEX)\b", re.I),
    re.compile(r"\b(asyncio\.gather|ThreadPoolExecutor|ProcessPoolExecutor|iterparse|streaming|parallel|benchmark|latency|throughput|memoize|prefetch)\b", re.I),
)
_CHECKPOINT_PATTERNS = (
    re.compile(r"\b(def\s+test_|pytest\.|unittest|assert\s+|assertEqual|assertRaises|monkeypatch|MagicMock|@pytest\.fixture|describe\(|it\(|expect\(|vi\.fn|jest\.fn)\b"),
)
_WHACK_PATTERNS = (
    re.compile(r"@(?:router|app)\.(get|post|put|patch|delete)\("),
    re.compile(r"\b(add_subparsers|add_parser|@click\.command|@app\.command)\b"),
    re.compile(r"^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|def)\s+[A-Za-z_]\w*"),
)

_COMMENT_LINE_RE = re.compile(r"^\s*(#|//|/\*|\*|\*/|\"\"\"|'''|<!--)")
_SYMBOL_DEF_RE = re.compile(
    r"^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:def|class|function)\s+([A-Za-z_][A-Za-z0-9_]*)"
)
_ROUTE_DEF_RE = re.compile(r"@(?:router|app)\.(?:get|post|put|patch|delete)\(\s*['\"]([^'\"]+)['\"]")


@dataclass
class FileChange:
    path: str
    status: str  # A, M, D, R, C
    added: int = 0
    deleted: int = 0
    old_path: str | None = None
    is_binary: bool = False
    added_lines: list[str] = field(default_factory=list)
    removed_lines: list[str] = field(default_factory=list)
    hunk_headers: list[str] = field(default_factory=list)
    diff_snippet: str = ""

    @property
    def total_changes(self) -> int:
        return self.added + self.deleted


@dataclass
class CategoryAlternative:
    prefix: str
    description: str
    reason: str
    score: float


@dataclass
class SplitSuggestion:
    prefix: str
    files: list[str]
    suggested_message: str


@dataclass
class ClassificationResult:
    prefix: str
    description: str
    confidence: float
    reasoning: str
    method: str  # "heuristic" or "hybrid:<provider>"
    scores: dict[str, float]
    file_count: int
    total_added: int
    total_deleted: int
    is_ambiguous: bool = False
    is_mixed: bool = False
    companion_categories: list[str] = field(default_factory=list)
    alternatives: list[CategoryAlternative] = field(default_factory=list)
    split_suggestions: list[SplitSuggestion] = field(default_factory=list)
    file_categories: dict[str, str] = field(default_factory=dict)

    @property
    def full_message(self) -> str:
        return f"{self.prefix}: {self.description}"

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["full_message"] = self.full_message
        return data


def _run_git(args: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )


def get_repo_root(start: Path | None = None) -> Path:
    cwd = start or Path.cwd()
    res = _run_git(["rev-parse", "--show-toplevel"], cwd)
    if res.returncode == 0 and res.stdout.strip():
        return Path(res.stdout.strip())
    return cwd.resolve()


def get_git_dir(repo_root: Path) -> Path:
    res = _run_git(["rev-parse", "--git-dir"], repo_root)
    if res.returncode == 0 and res.stdout.strip():
        raw = Path(res.stdout.strip())
        return raw if raw.is_absolute() else (repo_root / raw).resolve()
    return (repo_root / ".git").resolve()


def get_staged_tree_hash(repo_root: Path) -> str:
    res = _run_git(["write-tree"], repo_root)
    return res.stdout.strip() if res.returncode == 0 else ""


def get_current_branch(repo_root: Path) -> str:
    res = _run_git(["rev-parse", "--abbrev-ref", "HEAD"], repo_root)
    return res.stdout.strip() if res.returncode == 0 else ""


def _is_lockfile(path: str) -> bool:
    return Path(path).name.lower() in _LOCKFILES


def _is_sensitive_path(path: str) -> bool:
    lower = Path(path).name.lower()
    return any(lower == s or lower.endswith(s) or lower.startswith(".env.") for s in _SENSITIVE_FILENAMES)


def collect_diff_changes(repo_root: Path, commit_ref: str | None = None) -> list[FileChange]:
    """Read staged changes (default) or a historical commit (`commit_ref`) into FileChange objects."""
    if commit_ref:
        base_cmd = ["diff-tree", "--no-commit-id", "-r", "--root", "-M"]
        ns_res = _run_git([*base_cmd, "--name-status", commit_ref], repo_root)
        num_res = _run_git([*base_cmd, "--numstat", commit_ref], repo_root)
        diff_res = _run_git(["show", "--format=", "--unified=3", "-M", commit_ref], repo_root)
    else:
        ns_res = _run_git(["diff", "--cached", "--name-status", "-M"], repo_root)
        num_res = _run_git(["diff", "--cached", "--numstat", "-M"], repo_root)
        diff_res = _run_git(["diff", "--cached", "--unified=3", "-M"], repo_root)

    if ns_res.returncode != 0 or not ns_res.stdout.strip():
        return []

    changes: dict[str, FileChange] = {}
    for line in ns_res.stdout.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        status_raw = parts[0].strip()
        status = status_raw[0] if status_raw else "M"
        if status in ("R", "C") and len(parts) >= 3:
            old_path, path = parts[1].strip(), parts[2].strip()
            changes[path] = FileChange(path=path, status=status, old_path=old_path)
        elif len(parts) >= 2:
            path = parts[1].strip()
            changes[path] = FileChange(path=path, status=status)

    for line in num_res.stdout.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        add_s, del_s = parts[0].strip(), parts[1].strip()
        # Handle rename numstat forms like `a/{old => new}` or tab-separated paths
        raw_path = parts[-1].strip()
        target_path = _match_numstat_path(raw_path, changes)
        if not target_path:
            continue
        fc = changes[target_path]
        if add_s == "-" or del_s == "-":
            fc.is_binary = True
        else:
            fc.added = int(add_s) if add_s.isdigit() else 0
            fc.deleted = int(del_s) if del_s.isdigit() else 0

    _attach_diff_lines(diff_res.stdout, changes)
    return list(changes.values())


def _match_numstat_path(raw_path: str, changes: dict[str, FileChange]) -> str | None:
    if raw_path in changes:
        return raw_path
    # Git rename syntax: prefix/{old => new}/suffix or old => new
    if " => " in raw_path:
        resolved = re.sub(r"\{[^{}]*? => ([^{}]*?)\}", r"\1", raw_path)
        if " => " in resolved:
            resolved = resolved.split(" => ", 1)[1].strip()
        resolved = resolved.replace("//", "/")
        if resolved in changes:
            return resolved
    return None


def _attach_diff_lines(diff_text: str, changes: dict[str, FileChange]) -> None:
    current_path: str | None = None
    snippets: dict[str, list[str]] = defaultdict(list)

    for line in diff_text.splitlines():
        if line.startswith("diff --git "):
            current_path = None
            m = re.search(r" b/(.+)$", line)
            if m:
                candidate = m.group(1).strip().strip('"')
                if candidate in changes:
                    current_path = candidate
            continue
        if line.startswith("+++ b/"):
            candidate = line[6:].strip().strip('"')
            if candidate in changes:
                current_path = candidate
            continue
        if current_path is None:
            continue

        fc = changes[current_path]
        if _is_lockfile(current_path) or _is_sensitive_path(current_path):
            continue

        if line.startswith("@@"):
            fc.hunk_headers.append(line)
            if len(snippets[current_path]) < 60:
                snippets[current_path].append(line)
        elif line.startswith("+") and not line.startswith("+++"):
            content = line[1:]
            if len(fc.added_lines) < 300:
                fc.added_lines.append(content)
            if len(snippets[current_path]) < 60:
                snippets[current_path].append(line[:200])
        elif line.startswith("-") and not line.startswith("---"):
            content = line[1:]
            if len(fc.removed_lines) < 300:
                fc.removed_lines.append(content)
            if len(snippets[current_path]) < 60:
                snippets[current_path].append(line[:200])

    for path, lines in snippets.items():
        changes[path].diff_snippet = "\n".join(lines)


def _count_pattern_hits(lines: list[str], patterns: tuple[re.Pattern[str], ...]) -> int:
    hits = 0
    for line in lines:
        for pat in patterns:
            if pat.search(line):
                hits += 1
                break
    return hits


def _is_comments_only(fc: FileChange) -> bool:
    meaningful = [ln for ln in (fc.added_lines + fc.removed_lines) if ln.strip()]
    if not meaningful:
        return False
    comment_count = sum(1 for ln in meaningful if _COMMENT_LINE_RE.match(ln))
    return comment_count / len(meaningful) >= 0.85


def _score_file(fc: FileChange) -> dict[str, float]:
    """Score a single FileChange across all 9 wHACKiest categories."""
    scores: dict[str, float] = {p: 0.0 for p in VALID_PREFIXES}
    path = fc.path.replace("\\", "/")

    if _is_lockfile(path):
        scores["blueprint"] += 0.5
        return scores

    # 1. Strong path signals
    if _TEST_PATH_RE.search(path):
        scores["checkpoint"] += 6.0
    if _DOC_PATH_RE.search(path):
        scores["scribble"] += 6.0
    if _STYLE_PATH_RE.search(path):
        scores["polish"] += 5.5
    if _AI_PATH_RE.search(path):
        scores["brainwave"] += 4.5
    if _EXPERIMENT_PATH_RE.search(path):
        scores["experiment"] += 5.0
    if _BLUEPRINT_PATH_RE.search(path):
        scores["blueprint"] += 4.0
    if _PERF_PATH_RE.search(path):
        scores["tune"] += 4.5

    # Comments/docstrings only inside a source file -> scribble
    if _is_comments_only(fc) and not _DOC_PATH_RE.search(path):
        scores["scribble"] += 5.5

    added_text = fc.added_lines
    all_changed = fc.added_lines + fc.removed_lines

    # 2. Content semantic signals
    if not _DOC_PATH_RE.search(path):
        unbreak_hits = _count_pattern_hits(added_text, _UNBREAK_PATTERNS)
        polish_hits = _count_pattern_hits(all_changed, _POLISH_PATTERNS)
        brainwave_hits = _count_pattern_hits(added_text, _BRAINWAVE_PATTERNS)
        exp_hits = _count_pattern_hits(added_text, _EXPERIMENT_PATTERNS)
        blueprint_hits = _count_pattern_hits(added_text, _BLUEPRINT_PATTERNS)
        tune_hits = _count_pattern_hits(added_text, _TUNE_PATTERNS)
        checkpoint_hits = _count_pattern_hits(added_text, _CHECKPOINT_PATTERNS)
        whack_hits = _count_pattern_hits(added_text, _WHACK_PATTERNS)

        if unbreak_hits:
            scores["unbreak"] += min(5.0, 1.4 + unbreak_hits * 0.8)
        if polish_hits:
            multiplier = 1.1 if _UI_CODE_PATH_RE.search(path) or _STYLE_PATH_RE.search(path) else 0.5
            scores["polish"] += min(5.5, (1.0 + polish_hits * 0.6) * multiplier)
        if brainwave_hits:
            scores["brainwave"] += min(6.0, 1.8 + brainwave_hits * 0.9)
        if exp_hits:
            scores["experiment"] += min(5.0, 1.5 + exp_hits * 0.8)
        if blueprint_hits:
            scores["blueprint"] += min(4.5, 1.2 + blueprint_hits * 0.7)
        if tune_hits:
            scores["tune"] += min(6.0, 1.8 + tune_hits * 0.9)
        if checkpoint_hits:
            scores["checkpoint"] += min(5.5, 1.5 + checkpoint_hits * 0.8)
        if whack_hits and not _TEST_PATH_RE.search(path):
            scores["whack"] += min(4.5, 1.0 + whack_hits * 0.65)

    # 3. Structural diff-shape signals (new files vs targeted edits vs refactors)
    is_special_path = bool(
        _TEST_PATH_RE.search(path)
        or _DOC_PATH_RE.search(path)
        or _STYLE_PATH_RE.search(path)
        or _EXPERIMENT_PATH_RE.search(path)
    )

    if fc.status == "R":
        scores["blueprint"] += 4.5
    elif fc.status == "A" and not is_special_path:
        if _BLUEPRINT_PATH_RE.search(path):
            scores["blueprint"] += 1.5
            scores["whack"] += 1.2
        elif scores["brainwave"] >= 4.0:
            scores["brainwave"] += 1.5
        elif scores["tune"] >= 4.0:
            scores["tune"] += 1.0
        else:
            scores["whack"] += 3.8
    elif fc.status == "M" and not is_special_path:
        # Balanced add/delete ratio in large edits often signals refactoring (`blueprint`)
        if fc.added >= 12 and fc.deleted >= 12:
            ratio = min(fc.added, fc.deleted) / max(fc.added, fc.deleted)
            if ratio >= 0.65 and scores["unbreak"] < 2.5 and scores["polish"] < 2.5:
                scores["blueprint"] += 3.0
        # Predominantly additive edit to existing code file
        if fc.added >= 15 and fc.added > fc.deleted * 2.5 and scores["unbreak"] < 2.5 and scores["tune"] < 2.5:
            scores["whack"] += 2.2
        # Small targeted edit in existing non-UI code often signals bugfix when error/guard terms exist
        if fc.total_changes <= 25 and fc.deleted >= 1 and scores["unbreak"] >= 1.4:
            scores["unbreak"] += 1.6
        # UI file with mostly styling/markup tweaks and no new feature symbols -> polish
        if _UI_CODE_PATH_RE.search(path) and scores["polish"] >= 1.5 and fc.added < 80:
            scores["polish"] += 1.8
    elif fc.status == "D":
        if _TEST_PATH_RE.search(path):
            scores["checkpoint"] += 2.0
        elif _DOC_PATH_RE.search(path):
            scores["scribble"] += 2.0
        else:
            scores["blueprint"] += 2.8

    # Ensure every file contributes at least a small baseline signal
    if max(scores.values()) == 0.0:
        if fc.status == "A":
            scores["whack"] = 1.5
        elif fc.status == "D":
            scores["blueprint"] = 1.5
        else:
            scores["blueprint"] = 1.0

    return scores


def _branch_hint(branch: str) -> str | None:
    low = branch.lower()
    mapping = (
        ("fix/", "unbreak"),
        ("bugfix/", "unbreak"),
        ("hotfix/", "unbreak"),
        ("unbreak/", "unbreak"),
        ("feat/", "whack"),
        ("feature/", "whack"),
        ("whack/", "whack"),
        ("polish/", "polish"),
        ("ui/", "polish"),
        ("style/", "polish"),
        ("ai/", "brainwave"),
        ("ml/", "brainwave"),
        ("brainwave/", "brainwave"),
        ("exp/", "experiment"),
        ("experiment/", "experiment"),
        ("poc/", "experiment"),
        ("refactor/", "blueprint"),
        ("arch/", "blueprint"),
        ("blueprint/", "blueprint"),
        ("docs/", "scribble"),
        ("scribble/", "scribble"),
        ("perf/", "tune"),
        ("tune/", "tune"),
        ("test/", "checkpoint"),
        ("checkpoint/", "checkpoint"),
    )
    for token, prefix in mapping:
        if low.startswith(token) or f"/{token}" in low:
            return prefix
    return None


def _extract_symbols(changes: list[FileChange]) -> list[str]:
    symbols: list[str] = []
    routes: list[str] = []
    for fc in changes:
        for line in fc.added_lines:
            rm = _ROUTE_DEF_RE.search(line)
            if rm and rm.group(1) not in routes:
                routes.append(rm.group(1))
            sm = _SYMBOL_DEF_RE.match(line)
            if sm:
                name = sm.group(1)
                if not name.startswith("_") and name not in symbols:
                    symbols.append(name)
    return routes[:2] + symbols[:4]


def _humanize_name(path_str: str) -> str:
    p = Path(path_str)
    stem = p.stem
    if stem.lower() in ("index", "__init__", "main", "app", "mod"):
        stem = p.parent.name or stem
    stem = re.sub(r"[_-]+", " ", stem)
    stem = re.sub(r"([a-z])([A-Z])", r"\1 \2", stem)
    return stem.strip().lower()


def _summarize_target(changes: list[FileChange]) -> str:
    meaningful = [fc for fc in changes if not _is_lockfile(fc.path)] or changes
    if len(meaningful) == 1:
        fc = meaningful[0]
        name = _humanize_name(fc.path)
        parent = Path(fc.path).parent.name
        if parent and parent not in (".", "src", "app", "lib") and parent.lower() not in name:
            return f"{name} in {parent}"
        return name

    # Group by top-level directory or area
    areas: list[str] = []
    for fc in meaningful:
        parts = Path(fc.path.replace("\\", "/")).parts
        area = parts[1] if len(parts) >= 3 and parts[0] in ("src", "backend", "frontend", "app", "packages") else parts[0]
        area_clean = re.sub(r"[_-]+", " ", Path(area).stem).lower()
        if area_clean and area_clean not in areas:
            areas.append(area_clean)
    if len(areas) == 1:
        names = [_humanize_name(fc.path) for fc in meaningful[:2]]
        if len(meaningful) == 2 and names[0] != names[1]:
            return f"{names[0]} and {names[1]}"
        return f"{areas[0]} ({len(meaningful)} files)"
    return f"{areas[0]} and {areas[1]}"


def _generate_description(prefix: str, changes: list[FileChange]) -> str:
    """Create a concrete, imperative commit description from real changed files & symbols."""
    target = _summarize_target(changes)
    symbols = _extract_symbols(changes)
    all_added = all(fc.status == "A" for fc in changes)
    all_deleted = all(fc.status == "D" for fc in changes)
    any_renamed = any(fc.status == "R" for fc in changes)

    routes = [s for s in symbols if s.startswith("/")]
    idents = [s for s in symbols if not s.startswith("/")]

    if prefix == "whack":
        if routes:
            desc = f"add {routes[0]} endpoint in {target}"
        elif idents and all_added:
            desc = f"add {target} with {idents[0]}"
        elif all_added:
            desc = f"add {target}"
        elif idents:
            desc = f"implement {idents[0]} in {target}"
        else:
            desc = f"add new functionality to {target}"
    elif prefix == "unbreak":
        if any("race" in ln.lower() or "lock" in ln.lower() for fc in changes for ln in fc.added_lines):
            desc = f"resolve concurrency issue in {target}"
        elif any("timeout" in ln.lower() or "retry" in ln.lower() for fc in changes for ln in fc.added_lines):
            desc = f"handle timeout and retry errors in {target}"
        elif any("null" in ln.lower() or "none" in ln.lower() for fc in changes for ln in fc.added_lines):
            desc = f"guard against null values in {target}"
        else:
            desc = f"resolve issue in {target}"
    elif prefix == "polish":
        if any(Path(fc.path).suffix.lower() in (".css", ".scss") for fc in changes):
            desc = f"refine styling and layout in {target}"
        else:
            desc = f"improve UI presentation in {target}"
    elif prefix == "brainwave":
        if idents:
            desc = f"implement {idents[0]} AI logic in {target}"
        else:
            desc = f"update AI pipeline in {target}"
    elif prefix == "experiment":
        desc = f"prototype {target}"
    elif prefix == "blueprint":
        if any_renamed:
            desc = f"reorganize and rename {target}"
        elif all_deleted:
            desc = f"remove obsolete {target}"
        elif any(".github" in fc.path or ".githooks" in fc.path for fc in changes):
            desc = f"configure repository automation for {target}"
        else:
            desc = f"refactor structure in {target}"
    elif prefix == "scribble":
        if any(Path(fc.path).name.lower().startswith("readme") for fc in changes):
            desc = "update project README documentation"
        else:
            desc = f"document {target}"
    elif prefix == "tune":
        if any("cache" in ln.lower() or "memo" in ln.lower() for fc in changes for ln in fc.added_lines):
            desc = f"add caching optimization to {target}"
        elif any("batch" in ln.lower() or "bulk" in ln.lower() or "execute_values" in ln.lower() for fc in changes for ln in fc.added_lines):
            desc = f"batch data operations in {target}"
        else:
            desc = f"optimize performance in {target}"
    elif prefix == "checkpoint":
        short_ident = next((s for s in idents if len(s) <= 28), "")
        if short_ident:
            desc = f"add tests for {short_ident} in {target}"
        else:
            desc = f"add validation tests for {target}"
    else:
        desc = f"update {target}"

    return _clean_description(desc)


def _clean_description(raw: str) -> str:
    text = raw.strip().splitlines()[0].strip()
    # Strip accidental duplicate prefix
    m = COMMIT_MESSAGE_PATTERN.match(text)
    if m:
        text = m.group("description").strip()
    text = text.rstrip(".! ")
    if text and text[0].isupper() and not (len(text) > 1 and text[1].isupper()):
        # Keep acronyms like API/UI/SQL uppercase, lowercase normal first word
        text = text[0].lower() + text[1:]
    if len(text) > 68:
        text = text[:65].rsplit(" ", 1)[0].rstrip(" ,;:")
        # Avoid dangling prepositions after truncation
        while True:
            trimmed = re.sub(r"\s+(?:in|for|with|to|of|and|covering|using)$", "", text)
            if trimmed == text:
                break
            text = trimmed
    return text or "update staged changes"


def classify_changes(
    changes: list[FileChange],
    *,
    repo_root: Path | None = None,
    branch: str = "",
    use_llm: bool = True,
    llm_provider: str = "auto",
) -> ClassificationResult:
    """Classify a list of FileChanges using static multi-signal analysis + optional LLM."""
    if not changes:
        return ClassificationResult(
            prefix="whack",
            description="no staged changes detected",
            confidence=0.0,
            reasoning="No staged changes were found in the Git index.",
            method="heuristic",
            scores={p: 0.0 for p in VALID_PREFIXES},
            file_count=0,
            total_added=0,
            total_deleted=0,
        )

    agg_scores: dict[str, float] = {p: 0.0 for p in VALID_PREFIXES}
    file_categories: dict[str, str] = {}
    file_groups: dict[str, list[FileChange]] = defaultdict(list)

    for fc in changes:
        fscores = _score_file(fc)
        weight = 1.0 + math.log1p(max(1, fc.total_changes)) * 0.35
        for prefix, val in fscores.items():
            agg_scores[prefix] += val * weight
        best_file_prefix = max(VALID_PREFIXES, key=lambda p: (fscores[p], p == "whack"))
        file_categories[fc.path] = best_file_prefix
        file_groups[best_file_prefix].append(fc)

    # Weak branch-name hint (never dominates strong diff signals)
    hint = _branch_hint(branch)
    if hint:
        agg_scores[hint] += 1.0

    # Companion-file handling:
    # If non-companion code changes exist alongside tests (`checkpoint`) or docs (`scribble`),
    # keep the code category primary unless tests/docs massively dominate (>80% of files and lines).
    non_companion_groups = {p: g for p, g in file_groups.items() if p not in COMPANION_PREFIXES}
    companion_present = [p for p in ("checkpoint", "scribble") if p in file_groups]

    effective_scores = dict(agg_scores)
    if non_companion_groups and companion_present:
        for comp in companion_present:
            effective_scores[comp] *= 0.45

    total_score = sum(effective_scores.values()) or 1.0
    norm_scores = {p: round(effective_scores[p] / total_score, 4) for p in VALID_PREFIXES}
    ranked = sorted(VALID_PREFIXES, key=lambda p: effective_scores[p], reverse=True)

    primary = ranked[0]
    runner_up = ranked[1]
    primary_norm = norm_scores[primary]
    runner_norm = norm_scores[runner_up]
    margin = primary_norm - runner_norm

    # Detect true multi-category mixing (2+ distinct non-companion categories with meaningful presence)
    meaningful_non_companion = [
        p
        for p, grp in non_companion_groups.items()
        if effective_scores[p] >= effective_scores[primary] * 0.42
    ]
    is_mixed = len(meaningful_non_companion) >= 2
    is_ambiguous = is_mixed or (margin < 0.16 and runner_norm >= 0.22) or primary_norm < 0.42

    confidence = min(0.96, max(0.30, round(primary_norm + margin * 0.45, 2)))
    if is_mixed:
        confidence = min(confidence, 0.68)

    primary_files = file_groups.get(primary) or changes
    description = _generate_description(primary, primary_files)
    reasoning = _build_heuristic_reasoning(primary, changes, file_groups, companion_present, is_mixed)

    alternatives: list[CategoryAlternative] = []
    for alt_prefix in ranked[1:4]:
        if norm_scores[alt_prefix] < 0.10:
            continue
        alt_files = file_groups.get(alt_prefix) or changes
        alternatives.append(
            CategoryAlternative(
                prefix=alt_prefix,
                description=_generate_description(alt_prefix, alt_files),
                reason=f"{CATEGORY_MAP[alt_prefix].purpose} ({int(norm_scores[alt_prefix] * 100)}% signal)",
                score=norm_scores[alt_prefix],
            )
        )

    split_suggestions: list[SplitSuggestion] = []
    if is_mixed:
        for grp_prefix in sorted(meaningful_non_companion, key=lambda p: effective_scores[p], reverse=True):
            grp_files = file_groups[grp_prefix]
            split_suggestions.append(
                SplitSuggestion(
                    prefix=grp_prefix,
                    files=[fc.path for fc in grp_files],
                    suggested_message=f"{grp_prefix}: {_generate_description(grp_prefix, grp_files)}",
                )
            )

    result = ClassificationResult(
        prefix=primary,
        description=description,
        confidence=confidence,
        reasoning=reasoning,
        method="heuristic",
        scores=norm_scores,
        file_count=len(changes),
        total_added=sum(fc.added for fc in changes),
        total_deleted=sum(fc.deleted for fc in changes),
        is_ambiguous=is_ambiguous,
        is_mixed=is_mixed,
        companion_categories=companion_present if non_companion_groups else [],
        alternatives=alternatives,
        split_suggestions=split_suggestions,
        file_categories=file_categories,
    )

    if use_llm:
        result = _refine_with_llm(result, changes, repo_root=repo_root, branch=branch, provider=llm_provider)

    return result


def _build_heuristic_reasoning(
    primary: str,
    changes: list[FileChange],
    file_groups: dict[str, list[FileChange]],
    companion_present: list[str],
    is_mixed: bool,
) -> str:
    purpose = CATEGORY_MAP[primary].purpose.lower()
    grp = file_groups.get(primary, changes)
    sample_names = ", ".join(Path(fc.path).name for fc in grp[:3])
    extra = ""
    if companion_present and primary not in COMPANION_PREFIXES:
        extra += f" (with companion {' + '.join(companion_present)} updates)"
    if is_mixed:
        others = [p for p in file_groups if p != primary and p not in COMPANION_PREFIXES]
        if others:
            extra += f"; also touches {', '.join(others)} concerns — consider splitting"
    return f"Detected {purpose} primarily in {sample_names}{extra}."


def _refine_with_llm(
    heuristic: ClassificationResult,
    changes: list[FileChange],
    *,
    repo_root: Path | None,
    branch: str,
    provider: str,
) -> ClassificationResult:
    categories_doc = "\n".join(f"- {c.prefix}: {c.purpose} (e.g. `{c.example}`)" for c in COMMIT_CATEGORIES)
    system_prompt = (
        "You are an expert Git commit classifier for the wHACKiest commit convention.\n"
        "Allowed prefixes (ONLY these 9):\n"
        f"{categories_doc}\n\n"
        "Return strict JSON with keys:\n"
        '  "prefix": one of the 9 allowed prefixes,\n'
        '  "description": concise imperative description (<= 65 chars, lowercase start, no period, specific to the diff),\n'
        '  "confidence": float 0.0-1.0,\n'
        '  "reasoning": one sentence grounded in actual changed code,\n'
        '  "is_ambiguous": boolean (true if the diff mixes multiple unrelated categories or intent is unclear),\n'
        '  "alternatives": list of up to 2 objects {"prefix": "...", "description": "...", "reason": "..."}.\n'
        "Companion rule: a feature/bugfix plus its own unit tests or docs belongs to the primary code category, not checkpoint/scribble."
    )

    file_summaries = []
    diff_budget = 6500
    used_chars = 0
    for fc in changes[:15]:
        entry = f"FILE {fc.status} {fc.path} (+{fc.added}/-{fc.deleted})"
        if fc.diff_snippet and used_chars < diff_budget:
            snippet = scrub_secrets(fc.diff_snippet[:1200])
            entry += f"\n{snippet}"
            used_chars += len(snippet)
        file_summaries.append(entry)

    user_prompt = (
        f"Branch: {branch or 'unknown'}\n"
        f"Heuristic pre-analysis: {heuristic.prefix} ({int(heuristic.confidence * 100)}%), "
        f"mixed={heuristic.is_mixed}, file_categories={json.dumps(heuristic.file_categories)}\n\n"
        "Staged changes:\n" + "\n---\n".join(file_summaries)
    )

    parsed, used_provider = call_llm_json(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        repo_root=repo_root,
        provider=provider,
        timeout=9.0,
        max_tokens=500,
    )
    if not parsed:
        return heuristic

    llm_prefix = str(parsed.get("prefix", "")).strip().lower()
    llm_desc = _clean_description(str(parsed.get("description", "")))
    if llm_prefix not in CATEGORY_MAP or not llm_desc:
        return heuristic

    try:
        llm_conf = float(parsed.get("confidence", heuristic.confidence))
        llm_conf = min(0.99, max(0.25, round(llm_conf, 2)))
    except (TypeError, ValueError):
        llm_conf = heuristic.confidence

    llm_reason = str(parsed.get("reasoning", "")).strip() or heuristic.reasoning
    llm_ambiguous = bool(parsed.get("is_ambiguous", False)) or heuristic.is_mixed

    merged_alts: list[CategoryAlternative] = []
    seen_prefixes = {llm_prefix}
    raw_alts = parsed.get("alternatives")
    if isinstance(raw_alts, list):
        for item in raw_alts[:2]:
            if not isinstance(item, dict):
                continue
            ap = str(item.get("prefix", "")).strip().lower()
            ad = _clean_description(str(item.get("description", "")))
            ar = str(item.get("reason", "")).strip() or CATEGORY_MAP.get(ap, COMMIT_CATEGORIES[0]).purpose
            if ap in CATEGORY_MAP and ap not in seen_prefixes and ad:
                seen_prefixes.add(ap)
                merged_alts.append(
                    CategoryAlternative(prefix=ap, description=ad, reason=ar, score=heuristic.scores.get(ap, 0.2))
                )
    for halt in heuristic.alternatives:
        if halt.prefix not in seen_prefixes and len(merged_alts) < 3:
            seen_prefixes.add(halt.prefix)
            merged_alts.append(halt)

    return ClassificationResult(
        prefix=llm_prefix,
        description=llm_desc,
        confidence=llm_conf,
        reasoning=llm_reason,
        method=f"hybrid:{used_provider}",
        scores=heuristic.scores,
        file_count=heuristic.file_count,
        total_added=heuristic.total_added,
        total_deleted=heuristic.total_deleted,
        is_ambiguous=llm_ambiguous,
        is_mixed=heuristic.is_mixed,
        companion_categories=heuristic.companion_categories,
        alternatives=merged_alts,
        split_suggestions=heuristic.split_suggestions,
        file_categories=heuristic.file_categories,
    )


def classify_staged(
    repo_root: Path | None = None,
    *,
    use_llm: bool = True,
    llm_provider: str = "auto",
) -> ClassificationResult:
    root = get_repo_root(repo_root)
    changes = collect_diff_changes(root)
    branch = get_current_branch(root)
    return classify_changes(changes, repo_root=root, branch=branch, use_llm=use_llm, llm_provider=llm_provider)


def classify_commit(
    commit_ref: str,
    repo_root: Path | None = None,
    *,
    use_llm: bool = True,
    llm_provider: str = "auto",
) -> ClassificationResult:
    root = get_repo_root(repo_root)
    changes = collect_diff_changes(root, commit_ref=commit_ref)
    return classify_changes(changes, repo_root=root, use_llm=use_llm, llm_provider=llm_provider)


def extract_subject_line(raw_message: str) -> str:
    """Return the first non-comment, non-empty line of a commit message."""
    for line in raw_message.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        return stripped
    return ""


def is_special_git_commit(subject: str) -> bool:
    """Allow Git-generated Merge, Revert, squash!, and fixup! commits untouched."""
    return bool(re.match(r"^(Merge |Revert |fixup! |squash! |amend! )", subject))


def validate_commit_message(raw_message: str) -> tuple[bool, str, str | None]:
    """Validate commit message format `<prefix>: <description>`.

    Returns `(is_valid, reason, parsed_prefix_or_none)`.
    """
    subject = extract_subject_line(raw_message)
    if not subject:
        return (False, "Commit message is empty.", None)
    if is_special_git_commit(subject):
        return (True, "Git-generated merge/revert/fixup commit allowed.", None)
    match = COMMIT_MESSAGE_PATTERN.match(subject)
    if not match:
        allowed = ", ".join(VALID_PREFIXES)
        return (
            False,
            f"Commit message must follow `<prefix>: <description>` using one of: {allowed}.",
            None,
        )
    desc = match.group("description").strip()
    if len(desc) < 3:
        return (False, "Commit description is too short (at least 3 characters).", match.group("prefix"))
    return (True, "Valid wHACKiest commit message.", match.group("prefix"))
