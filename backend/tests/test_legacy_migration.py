import hashlib
import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.data.db import connect, user_health_store
from backend.data.migrate_legacy import transfer
from backend.main import app


def test_workspace_transfer_retries_and_rejects_divergent_data(tmp_path):
    source = tmp_path / "legacy.db"
    with closing(sqlite3.connect(source)) as old, old:
        old.execute("CREATE TABLE workspace_branches "
                    "(sequence INTEGER PRIMARY KEY, id TEXT UNIQUE, user_id TEXT, payload TEXT)")
        old.execute("INSERT INTO workspace_branches VALUES (8, 'br_old', 'fixture', '{}')")

    transfer("workspace", source)
    transfer("workspace", source)
    with closing(connect("workspace")) as new, new:
        assert new.execute("SELECT sequence, id FROM workspace_branches").fetchone()[:] == [8, "br_old"]
        seq = new.execute("INSERT INTO workspace_branches(id, user_id, payload) "
                          "VALUES ('br_new', 'fixture', '{}') RETURNING sequence").fetchone()[0]
        assert seq == 9

    with pytest.raises(ValueError, match="differs"):
        transfer("workspace", source)
    with closing(connect("workspace")) as new:
        assert new.execute("SELECT COUNT(*) FROM workspace_branches").fetchone()[0] == 2
    with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as old:
        assert old.execute("SELECT COUNT(*) FROM workspace_branches").fetchone()[0] == 1


def test_workspace_transfer_backfills_knowledge_and_copies_tests(tmp_path):
    source = tmp_path / "workspace_old.db"
    resolved_payload = json.dumps({
        "title": "Why do I keep getting headaches?",
        "branch_type": "investigation",
        "start_date": "2026-11-10",
        "outcome": "headache",
        "lifecycle": "resolved",
        "closed_date": "2026-11-20",
        "resolution": "Earlier bedtime reduced headaches.",
    })
    with closing(sqlite3.connect(source)) as old, old:
        old.execute(
            "CREATE TABLE workspace_branches "
            "(sequence INTEGER PRIMARY KEY, id TEXT UNIQUE, user_id TEXT, payload TEXT)"
        )
        old.execute(
            "CREATE TABLE workspace_experiment_tests ("
            "id TEXT PRIMARY KEY, user_id TEXT NOT NULL, branch_id TEXT NOT NULL, "
            "hypothesis_rank INTEGER NOT NULL, factor TEXT NOT NULL, factor_question TEXT NOT NULL, "
            "outcome_label TEXT NOT NULL, outcome_question TEXT NOT NULL, plan TEXT NOT NULL, "
            "start_date TEXT NOT NULL, minimum_days INTEGER NOT NULL, "
            "minimum_days_per_group INTEGER NOT NULL, threshold_points INTEGER NOT NULL, "
            "finished_date TEXT, result TEXT)"
        )
        old.execute(
            "CREATE TABLE workspace_experiment_check_ins ("
            "test_id TEXT NOT NULL, date TEXT NOT NULL, exposed INTEGER NOT NULL, outcome INTEGER NOT NULL, "
            "PRIMARY KEY (test_id, date))"
        )
        old.execute("INSERT INTO workspace_branches VALUES (3, 'br_custom_1', 'usr_1', ?)", (resolved_payload,))
        old.execute(
            "INSERT INTO workspace_experiment_tests VALUES "
            "('wtest_1', 'usr_1', 'br_custom_1', 1, 'Short sleep', 'Under 6h?', 'Headaches', "
            "'Had headache?', 'Track for 7 days', '2026-11-10', 7, 3, 10, NULL, NULL)"
        )
        old.execute("INSERT INTO workspace_experiment_check_ins VALUES ('wtest_1', '2026-11-10', 1, 1)")

    transfer("workspace", source)
    transfer("workspace", source)

    with closing(connect("workspace")) as new:
        kn = new.execute("SELECT branch_id, note FROM workspace_knowledge WHERE user_id = 'usr_1'").fetchone()
        assert kn[:] == ["br_custom_1", "Earlier bedtime reduced headaches."]
        test_row = new.execute("SELECT id, factor FROM workspace_experiment_tests").fetchone()
        assert test_row[:] == ["wtest_1", "Short sleep"]
        check_in = new.execute("SELECT test_id, date, exposed, outcome FROM workspace_experiment_check_ins").fetchone()
        assert check_in[:] == ["wtest_1", "2026-11-10", 1, 1]


def test_auth_connections_google_and_audio_transfers(tmp_path):
    auth_src = tmp_path / "auth.db"
    with closing(sqlite3.connect(auth_src)) as old, old:
        old.execute(
            "CREATE TABLE users (id TEXT PRIMARY KEY, full_name TEXT, email TEXT UNIQUE, "
            "password_hash TEXT, data_source TEXT, is_demo INTEGER, created_at TEXT)"
        )
        old.execute(
            "CREATE TABLE sessions (session_id TEXT PRIMARY KEY, user_id TEXT, created_at TEXT, expires_at TEXT)"
        )
        old.execute(
            "INSERT INTO users VALUES ('u_1', 'Fixture User', 'legacy@example.test', 'hash', 'demo', 0, '2026-11-01T00:00:00Z')"
        )
        old.execute(
            "INSERT INTO sessions VALUES ('sess_1', 'u_1', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z')"
        )
    transfer("auth", auth_src)
    transfer("auth", auth_src)
    with closing(connect("auth")) as new:
        assert new.execute("SELECT email FROM users WHERE id = 'u_1'").fetchone()[0] == "legacy@example.test"
        assert new.execute("SELECT user_id FROM sessions WHERE session_id = 'sess_1'").fetchone()[0] == "u_1"

    conn_src = tmp_path / "connections.db"
    with closing(sqlite3.connect(conn_src)) as old, old:
        old.execute("CREATE TABLE oauth_states (state TEXT PRIMARY KEY, user_id TEXT, verifier TEXT, created_at REAL)")
        old.execute(
            "CREATE TABLE google_health_links (user_id TEXT PRIMARY KEY, health_user_id TEXT, scopes TEXT, "
            "refresh_token TEXT, access_token TEXT, access_expires_at REAL, linked_at TEXT, last_sync_at TEXT, last_sync TEXT)"
        )
        old.execute(
            "INSERT INTO google_health_links VALUES ('u_1', 'gh_1', 'scope', 'enc_r', 'enc_a', 100.0, '2026-11-01', NULL, NULL)"
        )
    transfer("connections", conn_src)
    transfer("connections", conn_src)
    with closing(connect("connections")) as new:
        assert new.execute("SELECT health_user_id FROM google_health_links WHERE user_id = 'u_1'").fetchone()[0] == "gh_1"

    gh_src = tmp_path / "google.db"
    with closing(sqlite3.connect(gh_src)) as old, old:
        old.execute(
            "CREATE TABLE source_records (id TEXT PRIMARY KEY, source_id TEXT, source_file TEXT, device TEXT, "
            "raw_type TEXT, raw_value TEXT, raw_unit TEXT, recorded_at TEXT, ended_at TEXT, imported_at TEXT)"
        )
        old.execute(
            "CREATE TABLE observations (id TEXT PRIMARY KEY, source_record_id TEXT, metric TEXT, value REAL, "
            "unit TEXT, date TEXT, time TEXT, device TEXT, source_id TEXT, source_file TEXT, "
            "data_quality REAL, normalization TEXT, is_excluded INTEGER, exclusion_reason TEXT)"
        )
        old.execute(
            "CREATE TABLE branches (id TEXT PRIMARY KEY, title TEXT, status TEXT, branch_type TEXT, "
            "start_date TEXT, end_date TEXT, lane INTEGER, change_event_id TEXT, outcome_metric TEXT, "
            "outcome_op TEXT, outcome_threshold REAL, outcome_text TEXT, control_text TEXT)"
        )
        old.execute(
            "CREATE TABLE evidence (id INTEGER PRIMARY KEY, branch_id TEXT, hypothesis_id TEXT, "
            "observation_id TEXT, relation TEXT)"
        )
        old.execute(
            "INSERT INTO source_records VALUES ('sr_1', 'src_1', 'google_health_api', 'Pixel Watch', "
            "'sleep', '420', 'min', '2026-11-01T23:00:00+05:30', NULL, '2026-11-02T07:00:00+05:30')"
        )
        old.execute(
            "INSERT INTO observations VALUES ('sl_0001', 'sr_1', 'sleep_min', 420.0, 'min', '2026-11-02', "
            "'07:00:00', 'Pixel Watch', 'src_1', 'google_health_api', 1.0, 'norm', 0, NULL)"
        )
        old.execute(
            "INSERT INTO branches VALUES ('br_1', 'Sleep', 'open', 'investigation', '2026-11-02', NULL, 1, "
            "NULL, 'sleep_min', '<', 360.0, 'short nights', 'normal nights')"
        )
        old.execute("INSERT INTO evidence VALUES (5, 'br_1', NULL, 'sl_0001', 'supporting')")

    with pytest.raises(ValueError, match="account ID"):
        transfer("google", gh_src)

    transfer("google", gh_src, user_id="u_1")
    transfer("google", gh_src, user_id="u_1")
    with closing(connect(user_health_store("u_1"))) as new, new:
        assert new.execute("SELECT value FROM observations WHERE id = 'sl_0001'").fetchone()[0] == 420.0
        next_ev_id = new.execute(
            "INSERT INTO evidence(branch_id, hypothesis_id, observation_id, relation) "
            "VALUES ('br_1', NULL, 'sl_0001', 'counterexample') RETURNING id"
        ).fetchone()[0]
        assert next_ev_id == 6

    audio_dir = tmp_path / "audio"
    audio_dir.mkdir()
    audio_id = hashlib.sha256(b"fixture-weekly-audio").hexdigest()
    mp3 = audio_dir / f"{audio_id}.mp3"
    mp3.write_bytes(b"ID3fake-mp3-bytes")
    transfer("audio", audio_dir)
    transfer("audio", audio_dir)
    with closing(connect("audio")) as new:
        assert bytes(new.execute("SELECT audio FROM weekly_audio WHERE id = %s", (audio_id,)).fetchone()[0]) == b"ID3fake-mp3-bytes"
    mp3.write_bytes(b"ID3different-bytes")
    with pytest.raises(ValueError, match="differs"):
        transfer("audio", audio_dir)


def test_normal_app_use_creates_no_sqlite_or_audio_files(fresh_store, monkeypatch):
    repo_root = Path(__file__).resolve().parents[2]

    def snapshot_files():
        found = {}
        for folder in (repo_root / "backend" / "data", repo_root / "data"):
            if not folder.exists():
                continue
            for path in folder.rglob("*"):
                if path.is_file() and path.suffix.lower() in {".db", ".sqlite", ".sqlite3", ".mp3"}:
                    stat = path.stat()
                    found[path] = (stat.st_size, stat.st_mtime_ns)
        return found

    before = snapshot_files()
    client = TestClient(app)
    client.post("/api/auth/demo").raise_for_status()
    client.get("/api/graph").raise_for_status()
    client.get("/api/insights").raise_for_status()
    client.get("/api/branches/br_1").raise_for_status()
    client.post("/api/demo/advance", json={"days": 5}).raise_for_status()
    client.post("/api/demo/reset").raise_for_status()
    created = client.post("/api/branches", json={
        "title": "Do late meals affect my sleep?",
        "branch_type": "investigation",
        "start_date": "2026-11-20",
        "metrics": ["sleep_min"],
        "outcome": "sleep_min",
        "hypotheses": ["Late meals shorten sleep"],
        "created_via": "manual",
    }).raise_for_status().json()
    assert created["branch"]["id"].startswith("br_custom_")
    client.get("/api/connect/google/status").raise_for_status()

    after = snapshot_files()
    assert after == before
