"""PostgreSQL tests for the Habit Branch Engine & n8n Telegram automation."""

from contextlib import closing
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.data.db import connect, init_schema, loads, user_health_store
from backend.integrations import habits
from backend.main import app

SECRET = "test-n8n-shared-secret"
WEBHOOK_URL = "https://n8n.example.test/webhook/roottrace-habit"
MON_AFTERNOON_IST = datetime(2026, 11, 23, 18, 30, tzinfo=ZoneInfo("Asia/Kolkata"))  # Monday
TUE_BEFORE_IST = datetime(2026, 11, 24, 17, 45, tzinfo=ZoneInfo("Asia/Kolkata"))     # Tuesday


def _create_habit_branch(client: TestClient, title: str = "Daily walking 30 min") -> str:
    res = client.post(
        "/api/branches",
        json={
            "title": title,
            "branch_type": "habit",
            "start_date": "2026-11-23",
            "metrics": ["steps"],
            "hypotheses": [],
            "created_via": "manual",
        },
    )
    res.raise_for_status()
    return res.json()["branch"]["id"]


@pytest.fixture
def env_secrets(monkeypatch):
    monkeypatch.setenv("ROOTTRACE_N8N_SECRET", SECRET)
    monkeypatch.setenv("N8N_NUDGE_WEBHOOK_URL", WEBHOOK_URL)
    monkeypatch.setattr(habits, "load_dotenv", lambda *a, **k: None)


def test_habit_creation_baselines_and_fernet_encryption(fresh_store, env_secrets, monkeypatch):
    monkeypatch.setattr(habits, "_now_utc", lambda: MON_AFTERNOON_IST.astimezone(timezone.utc))

    # 1. Demo user captures real baselines for demo-present metrics (including Apple Watch
    #    signals resting_hr_bpm & exercise_min) and missing=True for absent metrics (vo2_max).
    with TestClient(app) as demo_client:
        demo_client.post("/api/auth/demo").raise_for_status()
        unconfigured = _create_habit_branch(demo_client)

        init_get = demo_client.get(f"/api/branches/{unconfigured}/habit").raise_for_status().json()
        assert init_get["configured"] is False
        assert any(m["key"] == "steps" for m in init_get["available_metrics"])

        inv_id = demo_client.post(
            "/api/branches",
            json={
                "title": "Why do I get headaches?",
                "branch_type": "investigation",
                "outcome": "headache",
                "start_date": "2026-11-23",
                "metrics": [],
                "hypotheses": [],
                "created_via": "manual",
            },
        ).raise_for_status().json()["branch"]["id"]
        assert demo_client.put(
            f"/api/branches/{inv_id}/habit",
            json={"habit_name": "Test", "target_value": 1, "target_unit": "day"},
        ).status_code == 409

        raw_chat_id = "9988778807"
        saved = demo_client.put(
            f"/api/branches/{unconfigured}/habit",
            json={
                "habit_name": "Daily walking",
                "target_value": 30,
                "target_unit": "minutes",
                "target_metric": "exercise_min",
                "target_op": ">=",
                "frequency_per_week": 5,
                "schedule_days": ["mon", "tue", "wed", "thu", "fri"],
                "reminder_time": "18:00",
                "timezone": "Asia/Kolkata",
                "channel": "telegram",
                "channel_target": raw_chat_id,
                "monitored_metrics": ["sleep_min", "steps", "resting_hr_bpm", "exercise_min", "vo2_max"],
            },
        ).raise_for_status().json()

        assert saved["configured"] is True
        assert saved["config"]["channel_target_masked"] == "••••8807"
        assert saved["causality_note"] == "Observed change during habit period — not proven causal effect."
        snapshot = saved["config"]["baseline_snapshot"]
        assert snapshot["sleep_min"]["missing"] is False and snapshot["sleep_min"]["n"] >= 7
        assert snapshot["steps"]["missing"] is False and snapshot["steps"]["n"] >= 7
        assert snapshot["resting_hr_bpm"]["missing"] is False and snapshot["resting_hr_bpm"]["n"] >= 7
        assert snapshot["exercise_min"]["missing"] is False and snapshot["exercise_min"]["n"] >= 7
        assert snapshot["vo2_max"]["missing"] is True and snapshot["vo2_max"]["median"] is None
        assert set(saved["missing_data_metrics"]) == {"vo2_max"}
        by_metric = {c["metric"]: c for c in saved["metric_comparisons"]}
        assert by_metric["sleep_min"]["missing"] is False
        assert by_metric["sleep_min"]["current_n"] == 1
        assert by_metric["sleep_min"]["delta"] == round(
            by_metric["sleep_min"]["current_median"] - by_metric["sleep_min"]["baseline_median"], 2
        )

        # Demo habit check-in works identically to real accounts.
        checked = demo_client.post(
            f"/api/branches/{unconfigured}/habit/check-ins",
            json={"status": "done"},
        ).raise_for_status().json()
        assert checked["today_status"] == "done"
        assert checked["streak_days"] == 1

        # Subsequent edit preserves original baseline_snapshot and masked target does not wipe link.
        edited = demo_client.put(
            f"/api/branches/{unconfigured}/habit",
            json={
                "habit_name": "Daily brisk walk",
                "target_value": 35,
                "target_unit": "minutes",
                "channel": "telegram",
                "channel_target": "••••8807",
                "monitored_metrics": ["sleep_min", "steps", "resting_hr_bpm", "exercise_min", "vo2_max"],
            },
        ).raise_for_status().json()
        assert edited["config"]["baseline_snapshot"] == snapshot
        assert edited["config"]["channel_target_masked"] == "••••8807"

    # Assert encryption separation in PostgreSQL schemas.
    with closing(connect("connections")) as cconn:
        links = cconn.execute("SELECT user_id, channel, target_enc, target_masked FROM habit_channel_links").fetchall()
        assert len(links) == 1
        assert raw_chat_id not in links[0]["target_enc"]
        assert links[0]["target_masked"] == "••••8807"

    with closing(connect("workspace")) as wconn:
        cols = {
            r["column_name"]
            for r in wconn.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = current_schema() AND table_name = 'workspace_habits'"
            )
        }
        assert "chat_id" not in cols
        assert "target_enc" not in cols

    # 2. Real account with zero observations captures missing=True across all monitored metrics.
    with TestClient(app) as real_client:
        real_client.post(
            "/api/auth/register",
            json={
                "full_name": "Asha Nair",
                "email": "asha.habit@example.test",
                "password": "Password123",
                "data_source": "Apple Health",
            },
        ).raise_for_status()
        real_branch = _create_habit_branch(real_client, "Morning sunlight walk")
        real_habit = real_client.put(
            f"/api/branches/{real_branch}/habit",
            json={
                "habit_name": "Morning walk",
                "target_value": 25,
                "target_unit": "minutes",
                "channel": "telegram",
                "channel_target": "1122334455",
                "monitored_metrics": ["steps", "sleep_min"],
            },
        ).raise_for_status().json()
        assert real_habit["missing_data"] is True
        assert set(real_habit["missing_data_metrics"]) == {"steps", "sleep_min"}
        for metric in ("steps", "sleep_min"):
            assert real_habit["config"]["baseline_snapshot"][metric]["missing"] is True
            assert real_habit["config"]["baseline_snapshot"][metric]["median"] is None


def test_due_reminders_auth_idempotency_pause_and_biometric_autoverify(env_secrets, monkeypatch):
    monkeypatch.setattr(habits, "_now_utc", lambda: MON_AFTERNOON_IST.astimezone(timezone.utc))

    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "full_name": "Rohan Rao",
                "email": "rohan.due@example.test",
                "password": "Password123",
                "data_source": "Apple Health",
            },
        ).raise_for_status().json()
        user_id = reg["user"]["id"]

        b_active = _create_habit_branch(client, "Evening walk")
        client.put(
            f"/api/branches/{b_active}/habit",
            json={
                "habit_name": "Evening walk",
                "target_value": 30,
                "target_unit": "minutes",
                "frequency_per_week": 5,
                "schedule_days": ["mon", "tue", "wed", "thu", "fri"],
                "reminder_time": "18:00",
                "timezone": "Asia/Kolkata",
                "channel": "telegram",
                "channel_target": "5544332211",
            },
        ).raise_for_status()

        b_paused = _create_habit_branch(client, "Paused stretch")
        client.put(
            f"/api/branches/{b_paused}/habit",
            json={
                "habit_name": "Paused stretch",
                "target_value": 10,
                "target_unit": "minutes",
                "reminder_time": "18:00",
                "timezone": "Asia/Kolkata",
                "channel": "telegram",
                "channel_target": "5544332211",
            },
        ).raise_for_status()
        client.post(f"/api/branches/{b_paused}/habit/status", json={"status": "paused"}).raise_for_status()

        # Habit verified automatically via synced step count >= 8000 on 2026-11-23.
        b_auto = _create_habit_branch(client, "Hit 8000 steps")
        client.put(
            f"/api/branches/{b_auto}/habit",
            json={
                "habit_name": "Hit 8000 steps",
                "target_value": 8000,
                "target_unit": "steps",
                "target_metric": "steps",
                "target_op": ">=",
                "reminder_time": "18:00",
                "timezone": "Asia/Kolkata",
                "channel": "telegram",
                "channel_target": "5544332211",
                "monitored_metrics": ["steps"],
            },
        ).raise_for_status()

        with closing(connect(user_health_store(user_id))) as hconn, hconn:
            init_schema(hconn)
            hconn.execute(
                "INSERT INTO source_records (id, source_id, source_file, device, raw_type, raw_value, raw_unit, recorded_at, imported_at) "
                "VALUES ('src_auto_1', 'src_ah_1', 'export.xml', 'Apple Watch', 'HKQuantityTypeIdentifierStepCount', '9420', 'steps', '2026-11-23T17:00:00+05:30', '2026-11-23T17:05:00+05:30')"
            )
            hconn.execute(
                "INSERT INTO observations (id, source_record_id, metric, value, unit, date, time, device, source_id, source_file, data_quality, normalization) "
                "VALUES ('st_9001', 'src_auto_1', 'steps', 9420, 'steps', '2026-11-23', '17:00:00', 'Apple Watch', 'src_ah_1', 'export.xml', 1.0, 'daily sum')"
            )

        # Auth checks
        assert client.get("/api/automation/habits/due").status_code == 401
        assert client.get("/api/automation/habits/due", headers={"X-RootTrace-Secret": "wrong"}).status_code == 401

        # First call dispatches only active unverified due habit (skips paused & biometric auto-verified).
        first_due = client.get("/api/automation/habits/due", headers={"X-RootTrace-Secret": SECRET}).raise_for_status().json()
        assert len(first_due["due"]) == 1
        item = first_due["due"][0]
        assert item["branch_id"] == b_active
        assert item["chat_id"] == "5544332211"
        assert len(item["done_callback_data"].encode("utf-8")) <= 24
        assert len(item["skip_callback_data"].encode("utf-8")) <= 24

        # Second call returns empty (idempotency).
        second_due = client.get("/api/automation/habits/due", headers={"X-RootTrace-Secret": SECRET}).raise_for_status().json()
        assert second_due["due"] == []

        # Before reminder_time on Tuesday returns empty.
        monkeypatch.setattr(habits, "_now_utc", lambda: TUE_BEFORE_IST.astimezone(timezone.utc))
        early_due = client.get("/api/automation/habits/due", headers={"X-RootTrace-Secret": SECRET}).raise_for_status().json()
        assert early_due["due"] == []

        # Biometric auto-verified habit reflects auto_verified status and rejects manual override (409).
        monkeypatch.setattr(habits, "_now_utc", lambda: MON_AFTERNOON_IST.astimezone(timezone.utc))
        auto_detail = client.get(f"/api/branches/{b_auto}/habit").raise_for_status().json()
        assert auto_detail["today_status"] == "auto_verified"
        assert auto_detail["streak_days"] == 1
        assert auto_detail["check_ins_14d"][-1]["evidence_record_id"] == "st_9001"
        assert client.post(
            f"/api/branches/{b_auto}/habit/check-ins",
            json={"date": "2026-11-23", "status": "skipped"},
        ).status_code == 409


def test_telegram_callback_tokens_replay_and_expiry(env_secrets, monkeypatch):
    monkeypatch.setattr(habits, "_now_utc", lambda: MON_AFTERNOON_IST.astimezone(timezone.utc))

    with TestClient(app) as client:
        client.post(
            "/api/auth/register",
            json={
                "full_name": "Mira Sen",
                "email": "mira.cb@example.test",
                "password": "Password123",
                "data_source": "Apple Health",
            },
        ).raise_for_status()
        branch_id = _create_habit_branch(client, "Daily hydration")
        client.put(
            f"/api/branches/{branch_id}/habit",
            json={
                "habit_name": "Daily hydration",
                "target_value": 2,
                "target_unit": "liters",
                "reminder_time": "18:00",
                "timezone": "Asia/Kolkata",
                "channel": "telegram",
                "channel_target": "7766554433",
            },
        ).raise_for_status()

        due = client.get("/api/automation/habits/due", headers={"X-RootTrace-Secret": SECRET}).raise_for_status().json()["due"]
        assert len(due) == 1
        done_token = due[0]["done_callback_data"]
        skip_token = due[0]["skip_callback_data"]
        assert done_token.startswith("rt:d:") and len(done_token.encode("utf-8")) <= 64
        assert skip_token.startswith("rt:s:") and len(skip_token.encode("utf-8")) <= 64

        assert client.post(
            "/api/automation/habits/callback",
            headers={"X-RootTrace-Secret": SECRET},
            json={"callback_data": "rt:d:unknown", "channel": "telegram"},
        ).status_code == 404

        cb = client.post(
            "/api/automation/habits/callback",
            headers={"X-RootTrace-Secret": SECRET},
            json={"callback_data": done_token, "channel": "telegram"},
        ).raise_for_status().json()
        assert cb["ok"] is True
        assert cb["already_logged"] is False
        assert cb["branch_id"] == branch_id
        assert cb["date"] == "2026-11-23"
        assert cb["status"] == "done"
        assert cb["streak_days"] == 1
        assert cb["adherence_pct"] == 100
        assert "Streak: 1 day" in cb["reply_text"]

        # Double-tap replay returns already_logged=True cleanly.
        replay = client.post(
            "/api/automation/habits/callback",
            headers={"X-RootTrace-Secret": SECRET},
            json={"callback_data": done_token, "channel": "telegram"},
        ).raise_for_status().json()
        assert replay["ok"] is True
        assert replay["already_logged"] is True
        assert replay["streak_days"] == 1

        detail = client.get(f"/api/branches/{branch_id}/habit").raise_for_status().json()
        assert detail["check_ins_14d"][-1]["source"] == "n8n_telegram"
        assert detail["notifications"][0]["delivery_status"] == "replied"

        # Expired token returns 410.
        monkeypatch.setattr(habits, "_now_utc", lambda: (MON_AFTERNOON_IST + timedelta(hours=25)).astimezone(timezone.utc))
        assert client.post(
            "/api/automation/habits/callback",
            headers={"X-RootTrace-Secret": SECRET},
            json={"callback_data": skip_token, "channel": "telegram"},
        ).status_code == 410


def test_nudge_now_sends_scrubbed_payload_and_masks_audit(env_secrets, monkeypatch):
    monkeypatch.setattr(habits, "_now_utc", lambda: MON_AFTERNOON_IST.astimezone(timezone.utc))
    captured: list[dict] = []

    def fake_post(url: str, json=None, headers=None, timeout=None):
        captured.append({"url": url, "json": json, "headers": headers, "timeout": timeout})
        return httpx.Response(200, json={"ok": True}, request=httpx.Request("POST", url))

    monkeypatch.setattr(habits.httpx, "post", fake_post)

    with TestClient(app) as client:
        client.post(
            "/api/auth/register",
            json={
                "full_name": "Vikram Mehta",
                "email": "vikram@example.test",
                "password": "Password123",
                "data_source": "Apple Health",
            },
        ).raise_for_status()
        branch_id = _create_habit_branch(client, "Daily walking for Vikram Mehta")
        client.put(
            f"/api/branches/{branch_id}/habit",
            json={
                "habit_name": "Daily walking for Vikram Mehta (+91 9876543210)",
                "target_value": 30,
                "target_unit": "minutes",
                "channel": "telegram",
                "channel_target": "4455668807",
            },
        ).raise_for_status()

        res = client.post(f"/api/branches/{branch_id}/habit/nudge-now").raise_for_status().json()
        assert res["dispatched"] is True
        assert res["notification"]["delivery_status"] == "dispatched"
        assert res["notification"]["sent_payload"]["chat_id"] == "••••8807"
        assert "Vikram" not in res["notification"]["sent_payload"]["habit_name"]
        assert "9876543210" not in res["notification"]["sent_payload"]["habit_name"]

        assert len(captured) == 1
        assert captured[0]["url"] == WEBHOOK_URL
        assert captured[0]["headers"]["X-RootTrace-Secret"] == SECRET
        assert captured[0]["json"]["chat_id"] == "4455668807"
        assert "Vikram" not in captured[0]["json"]["habit_name"]
        assert "9876543210" not in captured[0]["json"]["habit_name"]
        assert len(captured[0]["json"]["done_callback_data"].encode("utf-8")) <= 24

        # Failure path returns 502 and marks delivery_status="failed".
        monkeypatch.setattr(habits, "_now_utc", lambda: (MON_AFTERNOON_IST + timedelta(seconds=5)).astimezone(timezone.utc))

        def fail_post(url: str, json=None, headers=None, timeout=None):
            return httpx.Response(500, json={"err": "down"}, request=httpx.Request("POST", url))

        monkeypatch.setattr(habits.httpx, "post", fail_post)
        assert client.post(f"/api/branches/{branch_id}/habit/nudge-now").status_code == 502
        after = client.get(f"/api/branches/{branch_id}/habit").raise_for_status().json()
        assert after["notifications"][0]["delivery_status"] == "failed"
        assert after["notifications"][0]["error_code"] == "http_500"

        monkeypatch.delenv("ROOTTRACE_N8N_SECRET", raising=False)
        assert client.get("/api/automation/habits/due").status_code == 503


def test_behavioral_habit_freeform_unit_empty_metrics_and_provenance(fresh_store):
    with TestClient(app) as client:
        client.post(
            "/api/auth/register",
            json={
                "full_name": "Ananya Rao",
                "email": "ananya@example.test",
                "password": "Password123",
            },
        ).raise_for_status()
        branch_id = _create_habit_branch(client, "Read 15 pages before bed")
        saved = client.put(
            f"/api/branches/{branch_id}/habit",
            json={
                "habit_name": "Read before bed",
                "target_value": 15,
                "target_unit": "  pages   per  night ",
                "target_metric": None,
                "target_op": None,
                "frequency_per_week": 7,
                "schedule_days": ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
                "reminder_time": "22:00",
                "channel": "none",
                "source_branch_id": "br_custom_parent",
                "source_knowledge_id": "test:wtest_abc123",
                "monitored_metrics": [],
            },
        ).raise_for_status().json()

        cfg = saved["config"]
        assert cfg["target_unit"] == "pages per night"
        assert cfg["target_metric"] is None
        assert cfg["target_op"] is None
        assert cfg["monitored_metrics"] == []
        assert cfg["source_knowledge_id"] == "test:wtest_abc123"
        assert saved["metric_comparisons"] == []

        # Blank or over-long target_unit should fail validation with 422.
        assert client.put(
            f"/api/branches/{branch_id}/habit",
            json={"habit_name": "Bad unit", "target_value": 1, "target_unit": "   "},
        ).status_code == 422
        assert client.put(
            f"/api/branches/{branch_id}/habit",
            json={"habit_name": "Long unit", "target_value": 1, "target_unit": "x" * 33},
        ).status_code == 422


def test_habit_baseline_isolation_before_start_days_and_day1_readings(env_secrets, monkeypatch):
    monkeypatch.setattr(habits, "_now_utc", lambda: MON_AFTERNOON_IST.astimezone(timezone.utc))

    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "full_name": "Priya Patel",
                "email": "priya.isolation@example.test",
                "password": "Password123",
                "data_source": "Apple Health",
            },
        ).raise_for_status().json()
        user_id = reg["user"]["id"]

        # Seed 30 prior days (2026-10-24 through 2026-11-22) of steps = 6000, strictly before created_day (2026-11-23).
        with closing(connect(user_health_store(user_id))) as hconn, hconn:
            init_schema(hconn)
            for idx in range(30):
                d = (MON_AFTERNOON_IST.date() - timedelta(days=30 - idx)).isoformat()
                hconn.execute(
                    "INSERT INTO source_records (id, source_id, source_file, device, raw_type, raw_value, raw_unit, recorded_at, imported_at) "
                    "VALUES (%s, 'src_ah_1', 'export.xml', 'Apple Watch', 'HKQuantityTypeIdentifierStepCount', '6000', 'steps', %s, %s)",
                    (f"src_pre_{idx}", f"{d}T23:55:00+05:30", f"{d}T23:59:00+05:30"),
                )
                hconn.execute(
                    "INSERT INTO observations (id, source_record_id, metric, value, unit, date, time, device, source_id, source_file, data_quality, normalization) "
                    "VALUES (%s, %s, 'steps', 6000, 'steps', %s, '23:55:00', 'Apple Watch', 'src_ah_1', 'export.xml', 0.95, 'daily sum')",
                    (f"st_pre_{idx}", f"src_pre_{idx}", d),
                )

        branch_id = _create_habit_branch(client, "Walk 8000 steps")
        created = client.put(
            f"/api/branches/{branch_id}/habit",
            json={
                "habit_name": "Walk 8000 steps",
                "target_value": 8000,
                "target_unit": "steps",
                "frequency_per_week": 5,
                "schedule_days": ["mon", "tue", "wed", "thu", "fri"],
                "reminder_time": "18:00",
                "timezone": "Asia/Kolkata",
                "channel": "none",
                "monitored_metrics": ["steps"],
            },
        ).raise_for_status().json()

        # (d) target_unit="steps" auto-infers target_metric="steps", target_op=">=".
        assert created["config"]["target_metric"] == "steps"
        assert created["config"]["target_op"] == ">="

        # (a) Pre-creation readings populate baseline_snapshot ONLY; current_n == 0 and delta is None.
        comp = created["metric_comparisons"][0]
        assert comp["metric"] == "steps"
        assert comp["baseline_median"] == 6000.0
        assert comp["baseline_n"] == 30
        assert comp["current_n"] == 0
        assert comp["current_median"] is None
        assert comp["delta"] is None
        assert comp["reason"] == "Tracking started today — waiting for synced readings from start date"

        # (b) All 13 days strictly before created_day (2026-11-23) are "before_start" with scheduled=False.
        pre_days = created["check_ins_14d"][:-1]
        assert len(pre_days) == 13
        assert all(d["status"] == "before_start" and d["scheduled"] is False for d in pre_days)
        today_slot = created["check_ins_14d"][-1]
        assert today_slot["date"] == "2026-11-23"
        assert today_slot["scheduled"] is True
        assert today_slot["status"] == "pending"

        # (c) Once a post-start reading arrives on day 1 (2026-11-23), current_n=1 and delta reflects only post-start.
        with closing(connect(user_health_store(user_id))) as hconn, hconn:
            hconn.execute(
                "INSERT INTO source_records (id, source_id, source_file, device, raw_type, raw_value, raw_unit, recorded_at, imported_at) "
                "VALUES ('src_day1', 'src_ah_1', 'export.xml', 'Apple Watch', 'HKQuantityTypeIdentifierStepCount', '9200', 'steps', '2026-11-23T19:00:00+05:30', '2026-11-23T19:05:00+05:30')"
            )
            hconn.execute(
                "INSERT INTO observations (id, source_record_id, metric, value, unit, date, time, device, source_id, source_file, data_quality, normalization) "
                "VALUES ('st_day1', 'src_day1', 'steps', 9200, 'steps', '2026-11-23', '19:00:00', 'Apple Watch', 'src_ah_1', 'export.xml', 0.95, 'daily sum')"
            )

        after_day1 = client.get(f"/api/branches/{branch_id}/habit").raise_for_status().json()
        comp_day1 = after_day1["metric_comparisons"][0]
        assert comp_day1["baseline_median"] == 6000.0
        assert comp_day1["current_n"] == 1
        assert comp_day1["current_median"] == 9200.0
        assert comp_day1["delta"] == 3200.0
        assert comp_day1["missing"] is False
        assert after_day1["today_status"] == "auto_verified"


def test_habit_target_metric_auto_inference():
    cases = [
        ("steps", ["steps"], "steps", ">="),
        ("km", ["distance_km"], "distance_km", ">="),
        ("ml", ["water_ml"], "water_ml", ">="),
        ("kcal", ["active_energy_kcal"], "active_energy_kcal", ">="),
        ("minutes", ["exercise_min", "sleep_min"], "exercise_min", ">="),
        ("minutes", ["sleep_min"], None, None),
        ("hours", ["sleep_min"], None, None),
    ]
    for unit, monitored, expected_metric, expected_op in cases:
        cfg = habits.HabitConfigInput(
            habit_name="Test habit",
            target_value=10,
            target_unit=unit,
            monitored_metrics=monitored,
            channel="none",
        )
        assert cfg.target_metric == expected_metric
        assert cfg.target_op == expected_op
