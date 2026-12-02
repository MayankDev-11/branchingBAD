"""Tests for universal health importer: smart auto merge/replace, Health Connect ZIP, and Generic CSV."""

from datetime import datetime, timezone
import io
import sqlite3
from pathlib import Path
import uuid
import zipfile

from fastapi.testclient import TestClient

from backend.data.db import connect, user_health_store
from backend.main import app


def _register(client: TestClient) -> str:
    email = f"uimp_{uuid.uuid4().hex[:8]}@example.test"
    res = client.post(
        "/api/auth/register",
        json={"full_name": "Universal Importer User", "email": email, "password": "Password123!"},
    )
    assert res.status_code == 201, res.text
    return res.json()["user"]["id"]


def _make_health_connect_zip(tmp_path: Path) -> bytes:
    db_path = tmp_path / "health_connect_export.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.executescript("""
            CREATE TABLE sleep_session_record_table (start_time INTEGER, end_time INTEGER);
            CREATE TABLE steps_record_table (start_time INTEGER, count INTEGER);
            CREATE TABLE hydration_record_table (start_time INTEGER, volume REAL);
            CREATE TABLE resting_heart_rate_record_table (time INTEGER, beats_per_minute INTEGER);
            CREATE TABLE heart_rate_variability_rmssd_record_table (time INTEGER, heart_rate_variability_millis REAL);
        """)
        for day in range(1, 8):
            sleep_start = int(datetime(2026, 10, day, 17, 30, tzinfo=timezone.utc).timestamp() * 1000)
            sleep_end = int(datetime(2026, 10, day + 1, 1, 0, tzinfo=timezone.utc).timestamp() * 1000)
            day_ts = int(datetime(2026, 10, day, 8, 0, tzinfo=timezone.utc).timestamp() * 1000)
            conn.execute("INSERT INTO sleep_session_record_table VALUES (?, ?)", (sleep_start, sleep_end))
            conn.execute("INSERT INTO steps_record_table VALUES (?, ?)", (day_ts, 8200 + day * 100))
            conn.execute("INSERT INTO hydration_record_table VALUES (?, ?)", (day_ts, 2.2))
            conn.execute("INSERT INTO resting_heart_rate_record_table VALUES (?, ?)", (day_ts, 62))
            conn.execute("INSERT INTO heart_rate_variability_rmssd_record_table VALUES (?, ?)", (day_ts, 46.5))
        conn.commit()
    finally:
        conn.close()

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(db_path, arcname="health_connect_export.db")
    return buf.getvalue()


def test_generic_csv_wide_and_long_and_pii_strip():
    wide_csv = (
        "full_name,email,date,sleep_hours,steps,water_l,hrv_ms,resting_hr,headache\n"
        "Alice Secret,alice@example.com,2026-10-01,7.5,9100,2.1,44,61,no\n"
        "Alice Secret,alice@example.com,2026-10-02,5.5,6200,1.4,32,67,yes\n"
        "Alice Secret,alice@example.com,2026-10-03,8.0,10400,2.5,51,59,no\n"
    ).encode("utf-8")

    with TestClient(app) as client:
        user_id = _register(client)
        res = client.post(
            "/api/import/health-data?filename=tracker.csv&mode=auto",
            content=wide_csv,
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["source_type"] == "csv"
        assert body["import_mode"] == "initial"
        assert body["profile_skipped"] is True
        assert body["observations"]["sleep_min"] == 3
        assert body["observations"]["water_ml"] == 3
        assert body["observations"]["hrv_ms"] == 3
        assert body["observations"]["headache"] == 3

        conn = connect(user_health_store(user_id))
        try:
            sl = conn.execute("SELECT value FROM observations WHERE metric='sleep_min' AND date='2026-10-01'").fetchone()
            wa = conn.execute("SELECT value FROM observations WHERE metric='water_ml' AND date='2026-10-01'").fetchone()
            assert sl["value"] == 450.0  # 7.5 hours -> 450 min
            assert wa["value"] == 2100.0  # 2.1 L -> 2100 ml
        finally:
            conn.close()

        # Continuation CSV (overlapping + new days) auto-merges without losing Oct 1-3!
        cont_csv = (
            "date,sleep_hours,steps\n"
            "2026-10-03,8.0,10400\n"
            "2026-10-04,7.0,8800\n"
            "2026-10-05,6.5,7900\n"
        ).encode("utf-8")
        res2 = client.post("/api/import/health-data?filename=tracker_next.csv&mode=auto", content=cont_csv)
        assert res2.status_code == 200, res2.text
        body2 = res2.json()
        assert body2["import_mode"] == "merged"
        assert body2["observations"]["sleep_min"] == 2
        assert body2["already_present"] == 2

        # Disjoint fresh dataset (>30 days gap, zero overlap) auto-replaces prior CSV rows!
        fresh_csv = (
            "date,sleep_hours,steps\n"
            "2026-01-01,7.0,8000\n"
            "2026-01-02,7.5,9000\n"
        ).encode("utf-8")
        res3 = client.post("/api/import/health-data?filename=different_dataset.csv&mode=auto", content=fresh_csv)
        assert res3.status_code == 200, res3.text
        body3 = res3.json()
        assert body3["import_mode"] == "replaced"
        assert body3["first_date"] == "2026-01-01"

        conn = connect(user_health_store(user_id))
        try:
            dates = [r["date"] for r in conn.execute("SELECT DISTINCT date FROM observations ORDER BY date")]
            assert dates == ["2026-01-01", "2026-01-02"]
        finally:
            conn.close()


def test_health_connect_zip_import_and_cross_source_merge(tmp_path):
    hc_bytes = _make_health_connect_zip(tmp_path)
    csv_bytes = b"date,headache,caffeine_pm\n2026-10-02,1,1\n2026-10-03,0,0\n"

    with TestClient(app) as client:
        user_id = _register(client)
        r1 = client.post("/api/import/health-data?filename=health_connect.zip&mode=auto", content=hc_bytes)
        assert r1.status_code == 200, r1.text
        b1 = r1.json()
        assert b1["source_type"] == "health_connect"
        assert b1["observations"]["sleep_min"] == 7
        assert b1["observations"]["steps"] == 7
        assert b1["observations"]["water_ml"] == 7
        assert b1["observations"]["hrv_ms"] == 7
        assert b1["observations"]["resting_hr_bpm"] == 7

        # Uploading a different source (CSV) auto-merges alongside Health Connect without wiping it!
        r2 = client.post("/api/import/health-data?filename=symptoms.csv&mode=auto", content=csv_bytes)
        assert r2.status_code == 200, r2.text
        assert r2.json()["import_mode"] == "merged"

        conn = connect(user_health_store(user_id))
        try:
            metrics = {r["metric"] for r in conn.execute("SELECT DISTINCT metric FROM observations")}
            assert {"sleep_min", "steps", "hrv_ms", "headache", "caffeine_pm"} <= metrics
        finally:
            conn.close()

        # Explicit mode=replace clears everything before importing fresh CSV
        r3 = client.post("/api/import/health-data?filename=only_csv.csv&mode=replace", content=csv_bytes)
        assert r3.status_code == 200, r3.text
        assert r3.json()["import_mode"] == "replaced"
        conn = connect(user_health_store(user_id))
        try:
            metrics_after = {r["metric"] for r in conn.execute("SELECT DISTINCT metric FROM observations")}
            assert metrics_after == {"headache", "caffeine_pm"}
        finally:
            conn.close()
