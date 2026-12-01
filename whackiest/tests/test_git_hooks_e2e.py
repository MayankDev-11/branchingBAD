"""End-to-end Git hook tests in real isolated temporary Git repositories + interactive review tests."""

from __future__ import annotations

import io
import os
import subprocess
from pathlib import Path

from whackiest.cli import main as cli_main
from whackiest.commit_classifier import FileChange, classify_changes
from whackiest.hooks_runner import interactive_review, run_commit_msg, run_pre_commit, run_prepare_commit_msg


def _git(cwd: Path, *args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    run_env = dict(os.environ)
    run_env["WHACKIEST_OFFLINE"] = "1"
    run_env["WHACKIEST_NO_PROMPT"] = "1"
    if env:
        run_env.update(env)
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        env=run_env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )


def _init_temp_repo(tmp_path: Path) -> Path:
    repo = tmp_path / "sample_repo"
    repo.mkdir()
    assert _git(repo, "init").returncode == 0
    assert _git(repo, "config", "user.email", "dev@example.com").returncode == 0
    assert _git(repo, "config", "user.name", "Test Dev").returncode == 0
    return repo


def test_hooks_pre_commit_prepare_and_commit_msg_end_to_end(tmp_path: Path) -> None:
    repo = _init_temp_repo(tmp_path)

    # Install portable hooks pointing to this repo's whackiest package
    rc = cli_main(["install", "--repo", str(repo), "--copy-to-git-hooks"])
    assert rc == 0
    for name in ("pre-commit", "prepare-commit-msg", "commit-msg"):
        assert (repo / ".git" / "hooks" / name).is_file()

    # Stage a new feature file
    (repo / "auth_service.py").write_text(
        "@router.post('/login')\ndef handle_oauth_login():\n    return {'ok': True}\n",
        encoding="utf-8",
    )
    assert _git(repo, "add", "auth_service.py").returncode == 0

    # 1. Invalid commit message MUST be blocked by commit-msg hook with helpful suggestion
    bad = _git(repo, "commit", "-m", "added auth stuff")
    assert bad.returncode != 0
    assert "Invalid wHACKiest commit message" in bad.stderr
    assert "whack:" in bad.stderr

    # 2. Valid wHACKiest commit message succeeds
    good = _git(repo, "commit", "-m", "whack: add oauth login endpoint")
    assert good.returncode == 0, f"stderr={good.stderr}\nstdout={good.stdout}"
    log = _git(repo, "log", "-1", "--pretty=%s")
    assert log.stdout.strip() == "whack: add oauth login endpoint"


def test_prepare_commit_msg_populates_editor_file_with_suggestion(tmp_path: Path) -> None:
    repo = _init_temp_repo(tmp_path)
    (repo / "README.md").write_text("# Demo\nInitial docs.\n", encoding="utf-8")
    assert _git(repo, "add", "README.md").returncode == 0

    assert run_pre_commit(repo, use_llm=False, interactive=False) == 0

    msg_file = repo / ".git" / "COMMIT_EDITMSG"
    msg_file.write_text("\n# Please enter the commit message\n", encoding="utf-8")
    assert run_prepare_commit_msg(msg_file, source="", repo_root=repo, use_llm=False) == 0

    prepared = msg_file.read_text(encoding="utf-8")
    first_line = prepared.splitlines()[0]
    assert first_line.startswith("scribble: ")
    assert "wHACKiest Commit Suggestion" in prepared

    # Final validation passes on the prepared message
    assert run_commit_msg(msg_file, repo_root=repo) == 0


def test_interactive_review_accept_edit_category_switch_and_abort() -> None:
    changes = [
        FileChange(
            path="frontend/src/Button.css",
            status="M",
            added=12,
            deleted=4,
            added_lines=[".btn { padding: 8px; border-radius: 6px; transition: all 0.2s; }"],
        ),
        FileChange(
            path="backend/ai/ranker.py",
            status="A",
            added=40,
            deleted=0,
            added_lines=["from sklearn.metrics import f1_score", "def rank_hypotheses(): pass"],
        ),
    ]
    result = classify_changes(changes, use_llm=False)
    assert result.is_mixed is True

    # Accept default
    out = io.StringIO()
    chosen, proceed = interactive_review(result, input_fn=lambda _p: "a", out_stream=out)
    assert proceed is True
    assert chosen == result.full_message

    # Edit description
    answers = iter(["e", "brainwave: add hypothesis ranking model"])
    chosen2, proceed2 = interactive_review(result, input_fn=lambda _p: next(answers), out_stream=io.StringIO())
    assert proceed2 is True
    assert chosen2 == "brainwave: add hypothesis ranking model"

    # Switch category + custom description
    answers3 = iter(["c", "2", "fix ranker tie-breaking edge case"])
    chosen3, proceed3 = interactive_review(result, input_fn=lambda _p: next(answers3), out_stream=io.StringIO())
    assert proceed3 is True
    assert chosen3 == "unbreak: fix ranker tie-breaking edge case"

    # Show split plan then abort
    out4 = io.StringIO()
    answers4 = iter(["s", "q"])
    chosen4, proceed4 = interactive_review(result, input_fn=lambda _p: next(answers4), out_stream=out4)
    assert proceed4 is False
    assert chosen4 is None
    assert "git reset HEAD" in out4.getvalue()
