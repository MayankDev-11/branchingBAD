"""Unit tests for wHACKiest commit classification, ambiguity handling, validation, and secret scrubbing."""

from __future__ import annotations

from unittest.mock import patch

import pytest

from whackiest.commit_classifier import (
    FileChange,
    classify_changes,
    validate_commit_message,
)
from whackiest.llm import scrub_secrets


@pytest.mark.parametrize(
    ("change", "expected_prefix"),
    [
        (
            FileChange(
                path="backend/routes/google_login.py",
                status="A",
                added=45,
                deleted=0,
                added_lines=[
                    "@router.post('/api/auth/google')",
                    "def start_google_login(request: Request):",
                    "    return {'auth_url': build_oauth_url()}",
                ],
            ),
            "whack",
        ),
        (
            FileChange(
                path="backend/api/client.py",
                status="M",
                added=8,
                deleted=3,
                added_lines=[
                    "# Fix API timeout crash with bounded retry fallback",
                    "try:",
                    "    resp = fetch_with_timeout(url, timeout=5)",
                    "except TimeoutError:",
                    "    return retry_fallback(url)",
                ],
                removed_lines=["resp = fetch(url)"],
            ),
            "unbreak",
        ),
        (
            FileChange(
                path="frontend/src/styles/dashboard.css",
                status="M",
                added=18,
                deleted=6,
                added_lines=[
                    ".dashboard-card { border-radius: 12px; padding: 16px; transition: all 0.2s ease; }",
                    ".dashboard-card:hover { background-color: var(--card-hover); }",
                ],
            ),
            "polish",
        ),
        (
            FileChange(
                path="backend/ai/predictor.py",
                status="A",
                added=60,
                deleted=0,
                added_lines=[
                    "from sklearn.ensemble import RandomForestClassifier",
                    "def train_prediction_pipeline(X_train, y_train):",
                    "    model = RandomForestClassifier(n_estimators=100)",
                    "    return model.fit(X_train, y_train)",
                ],
            ),
            "brainwave",
        ),
        (
            FileChange(
                path="experiments/graph_layout_poc.py",
                status="A",
                added=40,
                deleted=0,
                added_lines=[
                    "# Prototype experimental force-directed graph layout",
                    "EXPERIMENTAL_FORCE_LAYOUT = True",
                    "def run_sandbox_poc():",
                    "    pass",
                ],
            ),
            "experiment",
        ),
        (
            FileChange(
                path="backend/data/session_layer.py",
                status="R",
                old_path="backend/data/db_old.py",
                added=25,
                deleted=24,
                added_lines=[
                    "class StorageProtocol(Protocol):",
                    "    # Refactor database session architecture",
                    "    def connect(self): ...",
                ],
            ),
            "blueprint",
        ),
        (
            FileChange(
                path="docs/installation.md",
                status="M",
                added=22,
                deleted=4,
                added_lines=[
                    "## Local Installation Guide",
                    "Run `pip install -r requirements.txt` to get started.",
                ],
            ),
            "scribble",
        ),
        (
            FileChange(
                path="backend/data/bulk_importer.py",
                status="M",
                added=24,
                deleted=14,
                added_lines=[
                    "from functools import lru_cache",
                    "from psycopg2.extras import execute_values",
                    "@lru_cache(maxsize=256)",
                    "def batch_insert_records(conn, rows, batch_size=500):",
                    "    execute_values(cur, SQL, rows, page_size=batch_size)",
                ],
            ),
            "tune",
        ),
        (
            FileChange(
                path="backend/tests/test_auth_guard.py",
                status="A",
                added=35,
                deleted=0,
                added_lines=[
                    "import pytest",
                    "def test_rejects_missing_cookie(client):",
                    "    assert client.get('/api/graph').status_code == 401",
                ],
            ),
            "checkpoint",
        ),
    ],
)
def test_classifies_all_nine_whackiest_categories(change: FileChange, expected_prefix: str) -> None:
    res = classify_changes([change], use_llm=False)
    assert res.prefix == expected_prefix
    ok, _, parsed_prefix = validate_commit_message(res.full_message)
    assert ok
    assert parsed_prefix == expected_prefix


def test_comments_only_edit_in_source_file_is_scribble() -> None:
    fc = FileChange(
        path="backend/analysis/baselines.py",
        status="M",
        added=6,
        deleted=1,
        added_lines=[
            "# Explain why MAD uses 1.4826 scaling factor",
            "# Keeps baseline robust against outlier sleep nights",
            "# Minimum 7 nights required before computing baseline",
        ],
        removed_lines=["# old comment"],
    )
    res = classify_changes([fc], use_llm=False)
    assert res.prefix == "scribble"


def test_companion_tests_and_docs_keep_primary_feature_category() -> None:
    changes = [
        FileChange(
            path="backend/routes/export.py",
            status="A",
            added=48,
            deleted=0,
            added_lines=[
                "@router.get('/api/export/csv')",
                "def export_records_csv():",
                "    return build_csv_response()",
            ],
        ),
        FileChange(
            path="backend/tests/test_export.py",
            status="A",
            added=32,
            deleted=0,
            added_lines=[
                "def test_export_csv_returns_200():",
                "    assert True",
            ],
        ),
        FileChange(
            path="docs/export.md",
            status="A",
            added=15,
            deleted=0,
            added_lines=["# CSV Export", "Call GET /api/export/csv."],
        ),
    ]
    res = classify_changes(changes, use_llm=False)
    assert res.prefix == "whack"
    assert not res.is_mixed
    assert "checkpoint" in res.companion_categories
    assert "scribble" in res.companion_categories


def test_mixed_unrelated_changes_detected_with_alternatives_and_split_plan() -> None:
    changes = [
        FileChange(
            path="frontend/src/styles/theme.css",
            status="M",
            added=25,
            deleted=10,
            added_lines=[
                ".hero-banner { padding: 24px; border-radius: 16px; transition: opacity 0.2s; }",
                ".hero-banner:hover { background-color: var(--accent); }",
            ],
        ),
        FileChange(
            path="backend/ai/classifier.py",
            status="A",
            added=55,
            deleted=0,
            added_lines=[
                "from transformers import AutoModelForSequenceClassification",
                "def run_inference_pipeline(prompt_template):",
                "    return model.predict(prompt_template)",
            ],
        ),
    ]
    res = classify_changes(changes, use_llm=False)
    assert res.is_mixed is True
    assert res.is_ambiguous is True
    assert len(res.alternatives) >= 1
    assert len(res.split_suggestions) >= 2
    split_prefixes = {s.prefix for s in res.split_suggestions}
    assert {"polish", "brainwave"}.issubset(split_prefixes)


def test_mocked_llm_refinement_and_invalid_prefix_fallback() -> None:
    fc = FileChange(
        path="backend/routes/alerts.py",
        status="A",
        added=30,
        deleted=0,
        added_lines=["@router.post('/api/alerts')", "def create_alert(): pass"],
    )

    with patch(
        "whackiest.commit_classifier.call_llm_json",
        return_value=(
            {
                "prefix": "whack",
                "description": "add alert creation endpoint",
                "confidence": 0.94,
                "reasoning": "Adds POST /api/alerts route handler.",
                "is_ambiguous": False,
                "alternatives": [],
            },
            "gemini",
        ),
    ):
        res = classify_changes([fc], use_llm=True)
    assert res.method == "hybrid:gemini"
    assert res.full_message == "whack: add alert creation endpoint"
    assert res.confidence == 0.94

    # Invalid prefix from LLM must safely fall back to heuristic
    with patch(
        "whackiest.commit_classifier.call_llm_json",
        return_value=({"prefix": "feat", "description": "bad conventional prefix"}, "gemini"),
    ):
        res_fb = classify_changes([fc], use_llm=True)
    assert res_fb.method == "heuristic"
    assert res_fb.prefix == "whack"


def test_validate_commit_message_rules() -> None:
    assert validate_commit_message("whack: add google login")[0] is True
    assert validate_commit_message("unbreak: resolve API timeout issue")[0] is True
    assert validate_commit_message("Merge branch 'main' into feat/demo")[0] is True
    assert validate_commit_message('Revert "whack: add feature"')[0] is True
    assert validate_commit_message("# comment\npolish: refine navbar spacing\n")[0] is True

    assert validate_commit_message("feat: conventional commits not allowed")[0] is False
    assert validate_commit_message("updated stuff")[0] is False
    assert validate_commit_message("whack: ")[0] is False
    assert validate_commit_message("")[0] is False


def test_secret_scrubber_redacts_keys_and_urls() -> None:
    sample = (
        "GEMINI_API_KEY=AIzaSyDummyKeyValue1234567890abcdef\n"
        "OPENAI_API_KEY=sk-proj-abc1234567890xyz987654\n"
        "DATABASE_URL=postgresql://user:supersecret@localhost:5432/app\n"
        "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig\n"
    )
    scrubbed = scrub_secrets(sample)
    assert "AIzaSyDummyKeyValue" not in scrubbed
    assert "sk-proj-abc123" not in scrubbed
    assert "supersecret" not in scrubbed
    assert "eyJhbGciOiJIUzI1Ni" not in scrubbed
    assert "[REDACTED" in scrubbed
