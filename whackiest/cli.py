"""Unified CLI for the wHACKiest Commit Classification & Personalized README toolkit."""

from __future__ import annotations

import argparse
import json
import os
import stat
import subprocess
import sys
from pathlib import Path

from . import COMMIT_CATEGORIES, __version__
from .commit_classifier import (
    classify_commit,
    classify_staged,
    get_git_dir,
    get_repo_root,
    validate_commit_message,
)
from .hooks_runner import (
    format_classification_banner,
    interactive_review,
    run_commit_msg,
    run_pre_commit,
    run_prepare_commit_msg,
)
from .llm import resolve_provider
from .readme_analyzer import analyze_repository
from .readme_generator import generate_readme


def _toolkit_root() -> Path:
    return Path(__file__).resolve().parent.parent


def _cmd_install(args: argparse.Namespace) -> int:
    target = get_repo_root(Path(args.repo).resolve() if args.repo else Path.cwd())
    toolkit = _toolkit_root()
    local_hooks_dir = target / ".githooks"

    if local_hooks_dir.is_dir() and not args.copy_to_git_hooks:
        res = subprocess.run(
            ["git", "config", "core.hooksPath", ".githooks"],
            cwd=str(target),
            capture_output=True,
            text=True,
            check=False,
        )
        if res.returncode != 0:
            sys.stderr.write(f"Failed to set core.hooksPath: {res.stderr}\n")
            return 1
        print(f"Installed wHACKiest Git hooks in {target} (core.hooksPath = .githooks)")
        return 0

    # Reusable install into ANY external repository's `.git/hooks/`
    hooks_dir = get_git_dir(target) / "hooks"
    hooks_dir.mkdir(parents=True, exist_ok=True)
    toolkit_posix = toolkit.as_posix()
    py_exe_posix = Path(sys.executable).resolve().as_posix()
    for stage in ("pre-commit", "prepare-commit-msg", "commit-msg"):
        hook_file = hooks_dir / stage
        arg_pass = ' "$@"' if stage != "pre-commit" else ""
        script = (
            "#!/usr/bin/env sh\n"
            "set -eu\n"
            f'TOOLKIT_ROOT="${{WHACKIEST_TOOLKIT_DIR:-{toolkit_posix}}}"\n'
            'PY=""\n'
            f'for cand in "$TOOLKIT_ROOT/.venv/Scripts/python.exe" "$TOOLKIT_ROOT/.venv/bin/python" "{py_exe_posix}" python3 python; do\n'
            '    if [ -n "$cand" ] && "$cand" -c "import sys; assert sys.version_info >= (3, 10)" >/dev/null 2>&1; then\n'
            '        PY="$cand"\n'
            '        break\n'
            '    fi\n'
            'done\n'
            'if [ -z "$PY" ]; then exit 0; fi\n'
            f'PYTHONPATH="$TOOLKIT_ROOT${{PYTHONPATH:+:$PYTHONPATH}}" exec "$PY" -m whackiest hook {stage}{arg_pass}\n'
        )
        hook_file.write_text(script, encoding="utf-8", newline="\n")
        try:
            mode = hook_file.stat().st_mode
            hook_file.chmod(mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        except OSError:
            pass
    print(f"Installed portable wHACKiest Git hooks into {hooks_dir}")
    return 0


def _cmd_uninstall(args: argparse.Namespace) -> int:
    target = get_repo_root(Path(args.repo).resolve() if args.repo else Path.cwd())
    subprocess.run(
        ["git", "config", "--unset", "core.hooksPath"],
        cwd=str(target),
        capture_output=True,
        text=True,
        check=False,
    )
    print(f"Removed core.hooksPath override in {target}")
    return 0


def _cmd_classify(args: argparse.Namespace) -> int:
    target = Path(args.repo).resolve() if args.repo else Path.cwd()
    use_llm = not args.offline
    if args.commit:
        result = classify_commit(args.commit, target, use_llm=use_llm, llm_provider=args.provider)
    else:
        result = classify_staged(target, use_llm=use_llm, llm_provider=args.provider)

    if args.json:
        print(json.dumps(result.to_dict(), indent=2))
    else:
        print(format_classification_banner(result))
    return 0


def _cmd_commit(args: argparse.Namespace) -> int:
    target = get_repo_root(Path(args.repo).resolve() if args.repo else Path.cwd())
    result = classify_staged(target, use_llm=not args.offline, llm_provider=args.provider)
    if result.file_count == 0:
        sys.stderr.write("No staged changes found. Stage files with `git add` first.\n")
        return 1

    print(format_classification_banner(result))
    if args.yes:
        chosen, proceed = result.full_message, True
    else:
        chosen, proceed = interactive_review(result, out_stream=sys.stdout)

    if not proceed or not chosen:
        return 1

    env = dict(os.environ)
    env["WHACKIEST_PREAPPROVED"] = "1"
    res = subprocess.run(["git", "commit", "-m", chosen], cwd=str(target), env=env, check=False)
    return res.returncode


def _cmd_validate_msg(args: argparse.Namespace) -> int:
    ok, reason, prefix = validate_commit_message(args.message)
    if args.json:
        print(json.dumps({"valid": ok, "reason": reason, "prefix": prefix}, indent=2))
    else:
        status = "VALID" if ok else "INVALID"
        print(f"[{status}] {reason}")
    return 0 if ok else 1


def _cmd_hook(args: argparse.Namespace) -> int:
    stage = args.stage
    use_llm = not args.offline
    if stage == "pre-commit":
        return run_pre_commit(use_llm=use_llm)
    if stage == "prepare-commit-msg":
        if not args.hook_args:
            return 0
        msg_file = Path(args.hook_args[0])
        source = args.hook_args[1] if len(args.hook_args) > 1 else ""
        sha = args.hook_args[2] if len(args.hook_args) > 2 else ""
        return run_prepare_commit_msg(msg_file, source, sha, use_llm=use_llm)
    if stage == "commit-msg":
        if not args.hook_args:
            return 0
        return run_commit_msg(Path(args.hook_args[0]))
    sys.stderr.write(f"Unknown hook stage: {stage}\n")
    return 1


def _cmd_readme(args: argparse.Namespace) -> int:
    target = Path(args.repo).resolve() if args.repo else Path.cwd()
    config_path = Path(args.config).resolve() if args.config else None
    should_write = bool(args.write and not args.dry_run)

    content, report, profile = generate_readme(
        target,
        readme_rel_path=args.readme,
        problem_statement=args.problem_statement,
        config_path=config_path,
        mode=args.mode,
        use_llm=not args.offline,
        llm_provider=args.provider,
        write=should_write,
    )

    if args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(content, encoding="utf-8", newline="\n")

    if args.github_output:
        gh_out = os.environ.get("GITHUB_OUTPUT")
        if gh_out:
            with open(gh_out, "a", encoding="utf-8") as fh:
                fh.write(f"changed={'true' if report.changed else 'false'}\n")
                fh.write(f"category={report.primary_category}\n")
                fh.write(f"category_label={report.category_label}\n")
                fh.write(f"readme_path={args.readme}\n")
        gh_summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if gh_summary:
            with open(gh_summary, "a", encoding="utf-8") as fh:
                fh.write(report.summary_markdown + "\n\n")

    if args.json:
        print(json.dumps({"report": report.to_dict(), "profile": profile.to_dict()}, indent=2))
    elif args.print_readme:
        print(content)
    else:
        print(report.summary_markdown)
        if not should_write and not args.output:
            print("\n(Dry-run preview only; pass `--write` to update the README on disk.)")

    if args.check and report.changed:
        return 2
    return 0


def _cmd_doctor(args: argparse.Namespace) -> int:
    target = get_repo_root(Path(args.repo).resolve() if args.repo else Path.cwd())
    hooks_cfg = subprocess.run(
        ["git", "config", "--get", "core.hooksPath"],
        cwd=str(target),
        capture_output=True,
        text=True,
        check=False,
    ).stdout.strip()
    provider, _ = resolve_provider("auto", target)
    profile = analyze_repository(target)

    print(f"wHACKiest Toolkit v{__version__}")
    print(f"  Repository     : {target}")
    print(f"  Python         : {sys.version.split()[0]}")
    print(f"  Git hooksPath  : {hooks_cfg or '(default .git/hooks — run `python -m whackiest install`)'}")
    print(f"  LLM Provider   : {provider} ({'live + heuristic hybrid' if provider != 'offline' else 'offline deterministic mode'})")
    print(f"  Detected Type  : {profile.category_label}")
    print(f"  Supported Tags : {', '.join(c.prefix for c in COMMIT_CATEGORIES)}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="whackiest",
        description="wHACKiest Intelligent Commit Classification & Personalized README Generator",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    p_inst = sub.add_parser("install", help="Install wHACKiest Git hooks in this or another repo")
    p_inst.add_argument("--repo", default="", help="Target repository path (defaults to current repo)")
    p_inst.add_argument("--copy-to-git-hooks", action="store_true", help="Write portable shims into .git/hooks/")
    p_inst.set_defaults(func=_cmd_install)

    p_uninst = sub.add_parser("uninstall", help="Unset core.hooksPath in the target repo")
    p_uninst.add_argument("--repo", default="", help="Target repository path")
    p_uninst.set_defaults(func=_cmd_uninstall)

    p_cls = sub.add_parser("classify", help="Classify staged changes (or a commit) into a wHACKiest message")
    p_cls.add_argument("--repo", default="", help="Target repository path")
    p_cls.add_argument("--commit", default="", help="Inspect an existing commit SHA instead of staged changes")
    p_cls.add_argument("--offline", action="store_true", help="Disable LLM calls and use heuristic engine only")
    p_cls.add_argument("--provider", default="auto", help="LLM provider: auto|gemini|openai|anthropic|github-models|offline")
    p_cls.add_argument("--json", action="store_true", help="Emit JSON output")
    p_cls.set_defaults(func=_cmd_classify)

    p_com = sub.add_parser("commit", help="Interactive guided commit using wHACKiest classification")
    p_com.add_argument("--repo", default="", help="Target repository path")
    p_com.add_argument("--offline", action="store_true", help="Use heuristic engine only")
    p_com.add_argument("--provider", default="auto", help="LLM provider")
    p_com.add_argument("-y", "--yes", action="store_true", help="Accept suggested message without prompting")
    p_com.set_defaults(func=_cmd_commit)

    p_val = sub.add_parser("validate-msg", help="Validate a commit message against wHACKiest format")
    p_val.add_argument("message", help="Commit message text")
    p_val.add_argument("--json", action="store_true", help="Emit JSON output")
    p_val.set_defaults(func=_cmd_validate_msg)

    p_hook = sub.add_parser("hook", help="Internal entrypoint invoked by Git hooks")
    p_hook.add_argument("stage", choices=["pre-commit", "prepare-commit-msg", "commit-msg"])
    p_hook.add_argument("hook_args", nargs="*")
    p_hook.add_argument("--offline", action="store_true")
    p_hook.set_defaults(func=_cmd_hook)

    p_rm = sub.add_parser("readme", help="Analyze repository and generate/update personalized README")
    p_rm.add_argument("--repo", default="", help="Target repository path")
    p_rm.add_argument("--readme", default="README.md", help="Relative README path (default: README.md)")
    p_rm.add_argument("--problem-statement", default=None, help="Problem statement text or path to file")
    p_rm.add_argument("--config", default="", help="Path to .whackiest.json config")
    p_rm.add_argument("--mode", default="auto", choices=["auto", "preserve-first", "full"])
    p_rm.add_argument("--provider", default="auto", help="LLM provider: auto|gemini|openai|anthropic|github-models|offline")
    p_rm.add_argument("--offline", action="store_true", help="Disable LLM synthesis")
    p_rm.add_argument("--write", action="store_true", help="Write changes to README on disk")
    p_rm.add_argument("--dry-run", action="store_true", help="Preview only; never write README")
    p_rm.add_argument("--output", default="", help="Write generated README to an alternate file path")
    p_rm.add_argument("--print-readme", action="store_true", help="Print generated Markdown to stdout")
    p_rm.add_argument("--check", action="store_true", help="Exit with code 2 if README would change")
    p_rm.add_argument("--json", action="store_true", help="Emit JSON report + project profile")
    p_rm.add_argument("--github-output", action="store_true", help="Write GitHub Actions outputs & Job Summary")
    p_rm.set_defaults(func=_cmd_readme)

    p_doc = sub.add_parser("doctor", help="Check wHACKiest hooks, environment, and detected project profile")
    p_doc.add_argument("--repo", default="", help="Target repository path")
    p_doc.set_defaults(func=_cmd_doctor)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
