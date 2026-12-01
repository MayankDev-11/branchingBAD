"""Git hook handlers (`pre-commit`, `prepare-commit-msg`, `commit-msg`) and interactive review UI.

Workflow:
1. `pre-commit`: inspects staged diff, classifies into the 9 wHACKiest categories,
   warns on mixed/ambiguous commits with split suggestions, allows interactive review/edit/
   category switching (when a TTY is available), and caches state keyed by staged tree hash.
2. `prepare-commit-msg`: pre-populates COMMIT_EDITMSG with the approved/suggested message
   plus commented classification notes (or interactively helps fix an unprefixed `-m` message).
3. `commit-msg`: final format guard enforcing `<prefix>: <description>` (skipping merges/reverts)
   and showing the exact suggested command if a commit message is invalid.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, Callable

from . import CATEGORY_MAP, COMMIT_CATEGORIES, VALID_PREFIXES
from .commit_classifier import (
    ClassificationResult,
    classify_staged,
    extract_subject_line,
    get_git_dir,
    get_repo_root,
    get_staged_tree_hash,
    is_special_git_commit,
    validate_commit_message,
)

STATE_FILENAME = "whackiest-commit-state.json"


def _supports_color() -> bool:
    if os.environ.get("NO_COLOR"):
        return False
    return sys.stderr.isatty() or sys.stdout.isatty()


def _c(text: str, code: str) -> str:
    if not _supports_color():
        return text
    return f"\033[{code}m{text}\033[0m"


def _state_path(repo_root: Path) -> Path:
    return get_git_dir(repo_root) / STATE_FILENAME


def _save_state(
    repo_root: Path,
    tree_hash: str,
    result: ClassificationResult,
    approved_message: str | None,
    *,
    user_approved: bool = False,
) -> None:
    payload = {
        "tree_hash": tree_hash,
        "result": result.to_dict(),
        "approved_message": approved_message,
        "user_approved": user_approved,
    }
    try:
        _state_path(repo_root).write_text(json.dumps(payload, indent=2), encoding="utf-8")
    except OSError:
        pass


def _load_state(repo_root: Path, tree_hash: str) -> dict[str, Any] | None:
    path = _state_path(repo_root)
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("tree_hash") == tree_hash:
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return None


def _clear_state(repo_root: Path) -> None:
    path = _state_path(repo_root)
    try:
        if path.exists():
            path.unlink()
    except OSError:
        pass


def _is_interactive_allowed() -> bool:
    if os.environ.get("CI", "").lower() in ("1", "true", "yes"):
        return False
    if os.environ.get("WHACKIEST_NO_PROMPT", "").lower() in ("1", "true", "yes"):
        return False
    if os.environ.get("WHACKIEST_NONINTERACTIVE", "").lower() in ("1", "true", "yes"):
        return False
    return True


def _open_tty_input():
    """Return a readable TTY stream on Unix (/dev/tty) or Windows (CONIN$), or None."""
    if not _is_interactive_allowed():
        return None
    if sys.stdin and sys.stdin.isatty():
        return sys.stdin
    tty_path = "CONIN$" if os.name == "nt" else "/dev/tty"
    try:
        return open(tty_path, "r", encoding="utf-8", errors="replace")
    except OSError:
        return None


def format_classification_banner(result: ClassificationResult) -> str:
    lines: list[str] = []
    lines.append("")
    lines.append(_c("━━━ wHACKiest Commit Classifier ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━", "1;36"))
    purpose = CATEGORY_MAP[result.prefix].purpose
    conf_pct = int(round(result.confidence * 100))
    lines.append(f"  Category   : {_c(result.prefix, '1;32')} ({purpose}) [{conf_pct}% confidence]")
    lines.append(f"  Method     : {result.method}")
    lines.append(f"  Staged     : {result.file_count} file(s) (+{result.total_added} / -{result.total_deleted})")
    lines.append(f"  Reason     : {result.reasoning}")
    lines.append(f"  Suggested  : {_c(result.full_message, '1;33')}")

    if result.companion_categories:
        lines.append(f"  Companion  : includes {', '.join(result.companion_categories)} updates alongside primary change")

    if result.is_ambiguous or result.is_mixed:
        label = "MIXED CATEGORIES DETECTED" if result.is_mixed else "AMBIGUOUS CHANGE DETECTED"
        lines.append(_c(f"  Warning    : {label} — review category or consider splitting", "1;33"))
        if result.alternatives:
            lines.append("  Alternatives:")
            for idx, alt in enumerate(result.alternatives, start=1):
                lines.append(f"    {idx}. {alt.prefix}: {alt.description}  [{alt.reason}]")
        if result.split_suggestions:
            lines.append("  Split recommendation:")
            for s in result.split_suggestions:
                files_preview = ", ".join(s.files[:3]) + (" ..." if len(s.files) > 3 else "")
                lines.append(f"    • [{s.prefix}] {s.suggested_message}  ({files_preview})")
    lines.append(_c("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━", "1;36"))
    return "\n".join(lines)


def interactive_review(
    result: ClassificationResult,
    *,
    input_fn: Callable[[str], str] | None = None,
    out_stream=None,
) -> tuple[str | None, bool]:
    """Let the developer accept, edit, switch category, view split steps, or abort.

    Returns `(chosen_message_or_none, should_proceed)`.
    """
    out = out_stream or sys.stderr
    tty_handle = None
    if input_fn is None:
        tty_handle = _open_tty_input()
        if tty_handle is None:
            return (result.full_message, True)

        def _read_prompt(prompt: str) -> str:
            out.write(prompt)
            out.flush()
            line = tty_handle.readline()
            if not line:
                return "a"
            return line.rstrip("\r\n")

        read_fn = _read_prompt
    else:
        read_fn = input_fn

    chosen = result.full_message
    try:
        while True:
            prompt_opts = "[Enter/a] Accept  [e] Edit  [c] Category"
            if result.split_suggestions:
                prompt_opts += "  [s] Split plan"
            prompt_opts += "  [q] Abort > "

            choice = read_fn(f"{prompt_opts}").strip().lower()
            if choice in ("", "a", "y", "yes"):
                return (chosen, True)

            if choice in ("q", "quit", "n", "no"):
                out.write("Commit aborted by developer.\n")
                return (None, False)

            if choice == "s" and result.split_suggestions:
                out.write("\nSuggested commands to split this commit cleanly:\n")
                out.write("  git reset HEAD\n")
                for step in result.split_suggestions:
                    quoted = " ".join(f'"{f}"' for f in step.files)
                    out.write(f"  git add {quoted}\n")
                    out.write(f'  git commit -m "{step.suggested_message}"\n')
                out.write("\n")
                continue

            if choice == "e":
                edited = read_fn(f"Enter commit message [{chosen}]: ").strip()
                if not edited:
                    continue
                ok, reason, _ = validate_commit_message(edited)
                if ok:
                    chosen = edited
                    out.write(f"  Updated message: {chosen}\n")
                    return (chosen, True)
                # If developer typed description only, attach current prefix
                if ":" not in edited:
                    prefix = chosen.split(":", 1)[0]
                    candidate = f"{prefix}: {edited}"
                    ok2, _, _ = validate_commit_message(candidate)
                    if ok2:
                        chosen = candidate
                        out.write(f"  Updated message: {chosen}\n")
                        return (chosen, True)
                out.write(f"  Invalid format: {reason}\n")
                continue

            if choice == "c":
                out.write("\nChoose a wHACKiest category:\n")
                for idx, cat in enumerate(COMMIT_CATEGORIES, start=1):
                    pct = int(round(result.scores.get(cat.prefix, 0.0) * 100))
                    marker = "*" if cat.prefix == result.prefix else " "
                    out.write(f"  {idx}. {marker} {cat.prefix:<11} — {cat.purpose:<28} ({pct}%)\n")
                pick = read_fn("Pick number (1-9) or prefix name: ").strip().lower()
                new_prefix = _resolve_category_pick(pick)
                if not new_prefix:
                    out.write("  Unrecognized choice. Try 1-9 or a prefix name.\n")
                    continue
                # Reuse alternative description if available, else keep current description
                alt_desc = next((a.description for a in result.alternatives if a.prefix == new_prefix), None)
                current_desc = chosen.split(":", 1)[1].strip() if ":" in chosen else result.description
                suggested_desc = alt_desc or current_desc
                custom_desc = read_fn(f"Description [{suggested_desc}]: ").strip()
                final_desc = custom_desc or suggested_desc
                chosen = f"{new_prefix}: {final_desc}"
                out.write(f"  Updated message: {chosen}\n")
                return (chosen, True)

            # Direct shortcut: typing an alternative index or prefix name
            direct = _resolve_category_pick(choice)
            if direct:
                alt_desc = next((a.description for a in result.alternatives if a.prefix == direct), None)
                chosen = f"{direct}: {alt_desc or result.description}"
                out.write(f"  Selected: {chosen}\n")
                return (chosen, True)

            out.write("  Please choose a, e, c, s (if mixed), or q.\n")
    finally:
        if tty_handle is not None and tty_handle is not sys.stdin:
            try:
                tty_handle.close()
            except OSError:
                pass


def _resolve_category_pick(pick: str) -> str | None:
    if pick in CATEGORY_MAP:
        return pick
    if pick.isdigit():
        idx = int(pick)
        if 1 <= idx <= len(COMMIT_CATEGORIES):
            return COMMIT_CATEGORIES[idx - 1].prefix
    return None


def run_pre_commit(
    repo_root: Path | None = None,
    *,
    use_llm: bool = True,
    interactive: bool = True,
) -> int:
    """Execute the `pre-commit` hook."""
    root = get_repo_root(repo_root)
    result = classify_staged(root, use_llm=use_llm)
    if result.file_count == 0:
        return 0

    tree_hash = get_staged_tree_hash(root)
    sys.stderr.write(format_classification_banner(result) + "\n")

    approved_message: str | None = None
    user_approved = False
    # Skip interactive prompt if invoked from `whackiest commit` (already approved)
    # or when explicitly non-interactive.
    if interactive and _is_interactive_allowed() and not os.environ.get("WHACKIEST_PREAPPROVED"):
        tty_available = _open_tty_input()
        if tty_available is not None:
            if tty_available is not sys.stdin:
                try:
                    tty_available.close()
                except OSError:
                    pass
            chosen, proceed = interactive_review(result)
            if not proceed:
                _clear_state(root)
                return 1
            approved_message = chosen
            user_approved = True
        else:
            approved_message = result.full_message
    else:
        approved_message = result.full_message

    _save_state(root, tree_hash, result, approved_message, user_approved=user_approved)
    return 0


def run_prepare_commit_msg(
    msg_file: Path,
    source: str = "",
    _sha: str = "",
    *,
    repo_root: Path | None = None,
    use_llm: bool = True,
) -> int:
    """Execute the `prepare-commit-msg` hook."""
    # Never interfere with merge, squash, or commit amend flows
    if source in ("merge", "squash", "commit"):
        return 0

    root = get_repo_root(repo_root)
    tree_hash = get_staged_tree_hash(root)
    state = _load_state(root, tree_hash)

    existing_text = msg_file.read_text(encoding="utf-8", errors="replace") if msg_file.is_file() else ""
    existing_subject = extract_subject_line(existing_text)

    if state:
        suggested = state.get("approved_message") or state["result"]["full_message"]
        res_data = state["result"]
    else:
        result = classify_staged(root, use_llm=use_llm)
        if result.file_count == 0:
            return 0
        suggested = result.full_message
        res_data = result.to_dict()
        _save_state(root, tree_hash, result, suggested)

    # Case 1: `git commit -m "..."` was used
    if source == "message":
        ok, _, _ = validate_commit_message(existing_text)
        if ok:
            return 0
        # If the developer interactively approved/edited a message in pre-commit, apply it.
        if state and state.get("user_approved") and state.get("approved_message"):
            body_rest = "\n".join(existing_text.splitlines()[1:])
            new_content = state["approved_message"] + (f"\n{body_rest}" if body_rest else "\n")
            msg_file.write_text(new_content, encoding="utf-8")
            return 0
        # Auto-prefix only when explicitly enabled via env
        if os.environ.get("WHACKIEST_AUTO_PREFIX", "").lower() in ("1", "true", "yes"):
            prefix = res_data["prefix"]
            body_rest = "\n".join(existing_text.splitlines()[1:])
            new_subject = f"{prefix}: {existing_subject}" if existing_subject else suggested
            new_content = new_subject + (f"\n{body_rest}" if body_rest else "\n")
            msg_file.write_text(new_content, encoding="utf-8")
        return 0

    # Case 2: Standard `git commit` opening editor (no -m)
    if existing_subject:
        return 0

    comment_lines = _build_editor_comments(res_data, suggested)
    new_content = f"{suggested}\n\n{comment_lines}\n{existing_text}"
    msg_file.write_text(new_content, encoding="utf-8")
    return 0


def _build_editor_comments(res_data: dict[str, Any], suggested: str) -> str:
    conf = int(round(float(res_data.get("confidence", 0.0)) * 100))
    lines = [
        "# ------------------------------------------------------------------",
        f"# wHACKiest Commit Suggestion ({res_data.get('method', 'heuristic')}, {conf}% confidence)",
        f"#   Primary : {suggested}",
        f"#   Reason  : {res_data.get('reasoning', '')}",
    ]
    alts = res_data.get("alternatives") or []
    if alts:
        lines.append("#   Alternatives (replace line 1 to use):")
        for alt in alts:
            lines.append(f"#     - {alt['prefix']}: {alt['description']}  ({alt['reason']})")
    splits = res_data.get("split_suggestions") or []
    if splits:
        lines.append("#   Mixed changes detected — consider aborting (empty message) to split:")
        for sp in splits:
            lines.append(f"#     * {sp['suggested_message']} [{', '.join(sp['files'][:3])}]")
    lines.append("#   Valid prefixes: " + ", ".join(VALID_PREFIXES))
    lines.append("#   Edit line 1 freely, save & close to approve, or delete line 1 to abort.")
    lines.append("# ------------------------------------------------------------------")
    return "\n".join(lines)


def run_commit_msg(msg_file: Path, *, repo_root: Path | None = None) -> int:
    """Execute the `commit-msg` hook to validate the final commit message."""
    root = get_repo_root(repo_root)
    raw = msg_file.read_text(encoding="utf-8", errors="replace") if msg_file.is_file() else ""
    subject = extract_subject_line(raw)

    if is_special_git_commit(subject):
        _clear_state(root)
        return 0

    ok, reason, chosen_prefix = validate_commit_message(raw)
    tree_hash = get_staged_tree_hash(root)
    state = _load_state(root, tree_hash)

    if not ok:
        sys.stderr.write("\n" + _c("✖ Invalid wHACKiest commit message!", "1;31") + "\n")
        sys.stderr.write(f"  Received : {subject or '(empty)'}\n")
        sys.stderr.write(f"  Rule     : {reason}\n")
        if state:
            suggestion = state.get("approved_message") or state["result"]["full_message"]
            sys.stderr.write(f"  Suggested: {_c(suggestion, '1;33')}\n")
            if subject and ":" not in subject:
                prefix = state["result"]["prefix"]
                sys.stderr.write(f"  Or keep your text: {_c(f'{prefix}: {subject}', '1;32')}\n")
        sys.stderr.write("\n  Valid prefixes:\n")
        for cat in COMMIT_CATEGORIES:
            sys.stderr.write(f"    {cat.prefix:<11} — {cat.purpose}\n")
        sys.stderr.write("\n")
        return 1

    # Gentle advisory if chosen prefix differs strongly from staged diff classification
    if state and chosen_prefix:
        detected = state["result"]["prefix"]
        conf = float(state["result"].get("confidence", 0.0))
        if detected != chosen_prefix and conf >= 0.72 and not state["result"].get("is_mixed"):
            sys.stderr.write(
                _c(
                    f"ℹ Note: staged diff looked strongly like `{detected}` ({int(conf * 100)}%), "
                    f"committing with your chosen `{chosen_prefix}`.\n",
                    "36",
                )
            )

    _clear_state(root)
    return 0
