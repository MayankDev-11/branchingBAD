"""Tests proving Personalized README Generator adapts across project categories and preserves docs."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

from whackiest.readme_generator import generate_readme


def test_adapts_structure_for_ai_ml_project(tmp_path: Path) -> None:
    repo = tmp_path / "vision_detector"
    repo.mkdir()
    (repo / "requirements.txt").write_text("torch==2.5.0\nscikit-learn==1.6.0\nnumpy==2.1.0\npytest==8.3.0\n", encoding="utf-8")
    (repo / "PROBLEM_STATEMENT.md").write_text(
        "Build a deep learning computer vision model trained on crop leaf datasets to classify plant diseases with high F1 score.",
        encoding="utf-8",
    )
    (repo / "models").mkdir()
    (repo / "models" / "classifier.py").write_text(
        'MODEL = "resnet50"\nfrom sklearn.metrics import f1_score, roc_auc_score, confusion_matrix\n',
        encoding="utf-8",
    )
    (repo / "datasets").mkdir()
    (repo / "datasets" / "crop_leaves.csv").write_text("image,label\n1.jpg,healthy\n", encoding="utf-8")

    md, report, profile = generate_readme(repo, use_llm=False, write=True)
    assert profile.primary_category == "ai_ml"
    assert "## Models & AI Pipeline" in md
    assert "## Datasets & Data Processing" in md
    assert "## Evaluation Metrics & Safeguards" in md
    assert "resnet50" in md
    assert "crop_leaves.csv" in md
    assert "F1 score evaluation" in md
    assert report.changed is True


def test_adapts_structure_for_fintech_project(tmp_path: Path) -> None:
    repo = tmp_path / "payflow_ledger"
    repo.mkdir()
    (repo / "requirements.txt").write_text("fastapi==0.115.0\nstripe==10.0.0\ncryptography==43.0.0\nargon2-cffi==23.1.0\n", encoding="utf-8")
    (repo / "PROBLEM_STATEMENT.md").write_text(
        "Build a fintech payment settlement platform with double-entry ledger accounting, KYC verification, and real-time fraud controls.",
        encoding="utf-8",
    )
    (repo / "ledger.sql").write_text(
        "CREATE TABLE accounts (id TEXT PRIMARY KEY);\n"
        "CREATE TABLE journal_entries (id TEXT PRIMARY KEY);\n"
        "CREATE TRIGGER immutable_journal BEFORE UPDATE ON journal_entries EXECUTE FUNCTION reject_edit();\n",
        encoding="utf-8",
    )
    (repo / "payments.py").write_text(
        "@router.post('/api/v1/transfers')\n"
        "def create_transfer():\n"
        "    # Enforce idempotency, HMAC signature, double_entry ledger settlement, and fraud check\n"
        "    key = os.getenv('STRIPE_SECRET_KEY')\n"
        "    return {'status': 'settled'}\n",
        encoding="utf-8",
    )

    md, report, profile = generate_readme(repo, use_llm=False, write=True)
    assert profile.primary_category == "fintech"
    assert "## Financial Use Case & Problem Statement" in md
    assert "## Transaction Workflows & Guarantees" in md
    assert "## Security, Privacy & Risk Controls" in md
    assert "Double-entry ledger accounting" in md
    assert "HMAC webhook/request signature verification" in md
    assert "STRIPE_SECRET_KEY" in md
    assert report.changed is True


def test_adapts_structure_for_web_app_project(tmp_path: Path) -> None:
    repo = tmp_path / "campus_board"
    repo.mkdir()
    (repo / "requirements.txt").write_text("fastapi==0.115.0\nuvicorn==0.30.0\n", encoding="utf-8")
    (repo / "frontend").mkdir()
    (repo / "frontend" / "package.json").write_text(
        '{"name": "campus-board-ui", "scripts": {"dev": "vite", "build": "vite build"}, '
        '"dependencies": {"react": "^18.3.0", "vite": "^5.4.0", "tailwindcss": "^3.4.0"}}',
        encoding="utf-8",
    )
    (repo / "frontend" / "index.html").write_text("<html></html>", encoding="utf-8")
    (repo / "frontend" / "src" / "pages").mkdir(parents=True)
    (repo / "frontend" / "src" / "pages" / "DashboardPage.tsx").write_text("export function DashboardPage() { return <div/>; }", encoding="utf-8")
    (repo / "backend").mkdir()
    (repo / "backend" / "main.py").write_text(
        "@app.get('/api/events')\ndef list_events(): return []\n",
        encoding="utf-8",
    )

    md, report, profile = generate_readme(
        repo,
        problem_statement="A collaborative web application and dashboard for managing university club events.",
        use_llm=False,
        write=True,
    )
    assert profile.primary_category == "web_app"
    assert "## Key Features" in md
    assert "## System Architecture" in md
    assert "## API Reference" in md
    assert "/api/events" in md
    assert "DashboardPage" in md
    assert report.changed is True


def test_adapts_structure_for_developer_tool_project(tmp_path: Path) -> None:
    repo = tmp_path / "lintcraft_cli"
    repo.mkdir()
    (repo / "pyproject.toml").write_text('[project]\nname = "lintcraft"\ndependencies = ["click"]\n', encoding="utf-8")
    (repo / "cli.py").write_text(
        "import argparse\np = argparse.ArgumentParser()\ns = p.add_subparsers()\n"
        "s.add_parser('lint')\ns.add_parser('format')\ns.add_parser('install-hooks')\n",
        encoding="utf-8",
    )
    (repo / ".githooks").mkdir()
    (repo / ".githooks" / "pre-commit").write_text("#!/bin/sh\n", encoding="utf-8")
    (repo / ".github" / "actions" / "lintcraft").mkdir(parents=True)
    (repo / ".github" / "actions" / "lintcraft" / "action.yml").write_text("name: lintcraft\n", encoding="utf-8")

    md, report, profile = generate_readme(
        repo,
        problem_statement="A developer tool CLI and GitHub Action for automated code linting and pre-commit hooks.",
        use_llm=False,
        write=True,
    )
    assert profile.primary_category == "dev_tool"
    assert "## Why This Tool Exists" in md
    assert "## Installation & Quickstart" in md
    assert "## Commands, Hooks & Workflows" in md
    assert "## Integrations & Automation" in md
    assert "`lint`" in md
    assert report.changed is True


def test_preserves_existing_docs_and_markers_in_full_and_preserve_first_modes(tmp_path: Path) -> None:
    repo = tmp_path / "hybrid_repo"
    repo.mkdir()
    (repo / "requirements.txt").write_text("fastapi==0.115.0\n", encoding="utf-8")
    (repo / "app.py").write_text("@app.get('/api/ping')\ndef ping(): return {'ok': True}\n", encoding="utf-8")

    existing_readme = (
        "# Custom App\n\n"
        "> [!IMPORTANT]\n"
        "> Hand-written disclaimer that must never disappear.\n\n"
        "<!-- whackiest:preserve:start custom-badge -->\n"
        "Built with love by Team Alpha.\n"
        "<!-- whackiest:preserve:end -->\n\n"
        "## The demo story\n\n"
        "Alice opens the app and tests her sleep hypothesis.\n\n"
        "## Team\n\n"
        "| Name | Role |\n|---|---|\n| Parikshit | Backend |\n"
    )
    (repo / "README.md").write_text(existing_readme, encoding="utf-8")

    # 1. Full mode (even with mocked LLM omitting preserved block) restores all preserved blocks & human sections!
    with patch(
        "whackiest.readme_generator.call_llm_text",
        return_value=("# Custom App\n\n## Overview\n\nShort LLM summary.\n", "gemini"),
    ):
        md_full, report_full, _ = generate_readme(repo, mode="full", use_llm=True, write=False)
    assert "Built with love by Team Alpha." in md_full
    assert "## The demo story" in md_full
    assert "Alice opens the app" in md_full
    assert "## Team" in md_full
    assert "The demo story" in report_full.sections_preserved

    # 2. Preserve-first mode leaves human prose verbatim and is idempotent across repeated runs!
    md_p1, report_p1, _ = generate_readme(repo, mode="preserve-first", use_llm=False, write=True)
    assert report_p1.changed is True
    assert "Hand-written disclaimer that must never disappear." in md_p1
    assert "Alice opens the app and tests her sleep hypothesis." in md_p1
    assert "## Automated Project Profile & Developer Workflow" in md_p1

    md_p2, report_p2, _ = generate_readme(repo, mode="preserve-first", use_llm=False, write=True)
    assert report_p2.changed is False
    assert md_p2 == md_p1


def test_analyzes_roottrace_repo_accurately_without_modifying_readme() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    md, report, profile = generate_readme(repo_root, mode="auto", use_llm=False, write=False)
    assert profile.primary_category == "web_app"
    assert "ai_ml" in profile.secondary_categories or "health_tech" in profile.secondary_categories
    assert report.mode_used == "preserve-first"
    assert len(profile.api_endpoints) >= 10
    assert len(profile.db_tables) >= 5
    assert "The demo story" in report.sections_preserved
    assert "Rules that keep it honest" in report.sections_preserved
    assert "Automated Project Profile & Developer Workflow" in md
