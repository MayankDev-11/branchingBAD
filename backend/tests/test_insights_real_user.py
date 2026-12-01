"""Unit tests for real-user Insights improvements:
1. Sleep shift chart window extension when the latest shift is >28 days before clock.
2. Auto-detected candidate headache drivers when `branches` is empty.
3. DELETE /api/account/data full wipe endpoint (auth, demo 403, real-user isolation).
"""

import hashlib
import json
from contextlib import closing
from datetime import date, timedelta

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.analysis.insights import build_insights
from backend.analysis.series import iso
from backend.auth import auth_router
from backend.data.db import connect, dumps, init_schema, initialize, user_health_store
from backend.data.metrics import METRICS
from backend.integrations.branches import initialize_workspace
from backend.integrations.google_health import LINK_SCHEMA
from backend.integrations.habits import CHANNEL_LINKS_SCHEMA, HABITS_SCHEMA
from backend.integrations.workspace_tests import SCHEMA as WORKSPACE_TESTS_SCHEMA
from backend.main import app as main_app
from backend.routes import insights as insights_routes
from backend.tests.test_apple_health import EXPORT


def _add_obs(conn, obs_id: str, metric: str, day: date, value: float, time_str: str = "08:00:00") -> None:
    m = METRICS[metric]
    recorded_at = f"{iso(day)}T{time_str}+05:30"
    src_id = hashlib.sha256(f"{obs_id}|{recorded_at}|{metric}|{value}".encode()).hexdigest()
    conn.execute(
        "INSERT INTO source_records (id, source_id, source_file, device, raw_type, raw_value, raw_unit,"
        " recorded_at, imported_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (src_id, m.source_id, "export.xml", "iPhone", m.raw_type, str(value), m.unit, recorded_at, "2026-11-30T10:00:00+05:30"),
    )
    conn.execute(
        "INSERT INTO observations (id, source_record_id, metric, value, unit, date, time, device, source_id,"
        " source_file, data_quality, normalization) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (obs_id, src_id, metric, float(value), m.unit, iso(day), time_str, "iPhone", m.source_id,
         "export.xml", 1.0, m.normalization),
    )


def _seed_sleep_range(conn, start: date, end: date, shift_date: date | None = None) -> None:
    init_schema(conn)
    d = start
    idx = 0
    shift_ids = []
    while d <= end:
        idx += 1
        oid = f"sl_{idx:04d}"
        val = 365.0 if (shift_date is not None and d >= shift_date) else 430.0
        _add_obs(conn, oid, "sleep_min", d, val)
        if shift_date is not None and shift_date <= d <= shift_date + timedelta(days=5):
            shift_ids.append(oid)
        d += timedelta(days=1)
    if shift_date is not None:
        conn.execute(
            "INSERT INTO change_events (id, metric, date, detected_on, delta, baseline_median, label, record_ids)"
            " VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
            ("ce_1", "sleep_min", iso(shift_date), iso(shift_date + timedelta(days=5)),
             -65.0, 430.0, "Sleep dropped", dumps(shift_ids)),
        )


def test_sleep_shift_extends_days_window_for_older_shift():
    """Shift on Oct 25 with clock Nov 30 (36 days ago) extends days back to Oct 11 (shift - 14d)."""
    start, clock, shift = date(2026, 9, 1), date(2026, 11, 30), date(2026, 10, 25)
    with closing(connect()) as conn:
        _seed_sleep_range(conn, start, clock, shift_date=shift)
        ins = build_insights(conn, clock, start)

    assert ins["sleep_shift"]["date"] == "2026-10-25"
    day_dates = [d["date"] for d in ins["days"]]
    assert day_dates[0] == "2026-10-11"
    assert day_dates[-1] == "2026-11-30"
    assert "2026-10-25" in day_dates
    assert day_dates.index("2026-10-25") == 14


def test_sleep_shift_extension_caps_at_60_days():
    """Shift 55 days before clock (Oct 6 vs Nov 30) caps days at 60 days (Oct 2 .. Nov 30)."""
    start, clock, shift = date(2026, 9, 1), date(2026, 11, 30), date(2026, 10, 6)
    with closing(connect()) as conn:
        _seed_sleep_range(conn, start, clock, shift_date=shift)
        ins = build_insights(conn, clock, start)

    day_dates = [d["date"] for d in ins["days"]]
    assert day_dates[0] == "2026-10-02"
    assert day_dates[-1] == "2026-11-30"
    assert len(day_dates) == 60
    assert "2026-10-06" in day_dates


def test_very_old_sleep_shift_keeps_default_28_day_window():
    """Shift >60 days before clock does not bloat the chart beyond the default 28 days."""
    start, clock, shift = date(2026, 8, 1), date(2026, 11, 30), date(2026, 9, 20)
    with closing(connect()) as conn:
        _seed_sleep_range(conn, start, clock, shift_date=shift)
        ins = build_insights(conn, clock, start)

    day_dates = [d["date"] for d in ins["days"]]
    assert day_dates[0] == "2026-11-03"
    assert day_dates[-1] == "2026-11-30"
    assert len(day_dates) == 28


def test_demo_keeps_exact_28_day_window_at_start_and_after_advance(fresh_store):
    """Judge Demo's Nov 3 shift is already inside the 28-day window at Nov 20 and Nov 22."""
    demo = TestClient(main_app)
    demo.post("/api/auth/demo").raise_for_status()

    ins_start = demo.get("/api/insights").raise_for_status().json()
    assert len(ins_start["days"]) == 28
    assert ins_start["days"][0]["date"] == "2026-10-24"
    assert ins_start["days"][-1]["date"] == "2026-11-20"

    demo.post("/api/demo/advance", json={"days": 10}).raise_for_status()
    ins_end = demo.get("/api/insights").raise_for_status().json()
    assert len(ins_end["days"]) == 28
    assert ins_end["days"][0]["date"] == "2026-10-26"
    assert ins_end["days"][-1]["date"] == "2026-11-22"


def test_auto_headache_drivers_when_branches_table_is_empty():
    """Real imported accounts with no seeded branches still get ranked candidate headache drivers."""
    start, clock = date(2026, 10, 1), date(2026, 11, 29)  # 60 days
    with closing(connect()) as conn:
        init_schema(conn)
        # Construct 60 days where:
        # - Every 5th day (12 days) has a headache; 48 days are headache-free.
        # - Short sleep (<360 min) precedes 10/12 headaches and 2/48 headache-free days (~79% confidence).
        # - Low water (<1500 ml) occurs on 8/12 headaches and 8/48 headache-free days (~50% confidence).
        # - Late caffeine (>=1) on day d-1 precedes 9/12 headaches and 12/48 headache-free days (~50% confidence),
        #   specifically testing lag_days=1 (day d-1 triggers day d headache).
        headache_days = {start + timedelta(days=i) for i in range(4, 60, 5)}
        short_sleep_hd = sorted(headache_days)[:10]
        low_water_hd = sorted(headache_days)[:8]
        caffeine_hd = sorted(headache_days)[:9]
        non_hd = [start + timedelta(days=i) for i in range(60) if (start + timedelta(days=i)) not in headache_days]
        short_sleep_non = set(non_hd[:2])
        low_water_non = set(non_hd[:8])
        caffeine_non = set(non_hd[:12])
        # Caffeine is logged on day d-1 for exposure on day d
        caffeine_logged_days = {d - timedelta(days=1) for d in (*caffeine_hd, *caffeine_non)}

        all_ids = set()
        for idx in range(60):
            d = start + timedelta(days=idx)
            is_hd = d in headache_days
            sleep = 330.0 if (d in short_sleep_hd or d in short_sleep_non) else 440.0
            water = 1100.0 if (d in low_water_hd or d in low_water_non) else 2200.0
            caff = 1.0 if d in caffeine_logged_days else 0.0

            for prefix, metric, val in (
                ("hd", "headache", float(int(is_hd))),
                ("sl", "sleep_min", sleep),
                ("wt", "water_ml", water),
                ("cf", "caffeine_pm", caff),
            ):
                oid = f"{prefix}_{idx + 1:04d}"
                _add_obs(conn, oid, metric, d, val)
                all_ids.add(oid)

        ins = build_insights(conn, clock, start)

    hyps = ins["hypotheses"]
    assert len(hyps) == 3
    assert [h["rank"] for h in hyps] == [1, 2, 3]
    assert all(h["branch_id"] == "auto_headache" for h in hyps)
    assert all(h["branch_title"] == "Imported headache patterns" for h in hyps)
    assert [h["confidence"] for h in hyps] == sorted((h["confidence"] for h in hyps), reverse=True)

    # Top driver must be Short sleep (10/12 vs 2/48 -> confidence 79)
    top = hyps[0]
    assert top["metric"] == "sleep_min"
    assert top["op"] == "<" and top["threshold"] == 360
    assert (top["k"], top["n"], top["j"], top["m"]) == (10, 12, 2, 48)
    assert top["confidence"] == 79
    assert "10 of 12 headache days" in top["claim"]
    assert top["record_ids"] and set(top["record_ids"]) <= all_ids

    by_metric = {h["metric"]: h for h in hyps}
    assert by_metric["water_ml"]["threshold"] == 1500
    assert (by_metric["water_ml"]["k"], by_metric["water_ml"]["n"]) == (8, 12)
    assert by_metric["caffeine_pm"]["op"] == ">=" and by_metric["caffeine_pm"]["threshold"] == 1
    assert by_metric["caffeine_pm"]["k"] == 9 and by_metric["caffeine_pm"]["n"] == 12
    assert by_metric["caffeine_pm"]["confidence"] > 0


def test_auto_headache_drivers_returns_empty_when_insufficient_data():
    """Fewer than MIN_DAYS_FOR_CLAIMS / MIN_OUTCOME_DAYS still returns []."""
    start, clock = date(2026, 11, 1), date(2026, 11, 8)  # only 8 days (< 10)
    with closing(connect()) as conn:
        init_schema(conn)
        for idx in range(8):
            d = start + timedelta(days=idx)
            _add_obs(conn, f"hd_{idx:04d}", "headache", d, 1.0 if idx < 4 else 0.0)
            _add_obs(conn, f"sl_{idx:04d}", "sleep_min", d, 320.0 if idx < 4 else 430.0)
        ins = build_insights(conn, clock, start)
    assert ins["hypotheses"] == []


def test_auto_headache_drivers_omits_missing_candidate_metrics():
    """Only candidate metrics with sufficient data are emitted."""
    start, clock = date(2026, 11, 1), date(2026, 11, 20)
    with closing(connect()) as conn:
        init_schema(conn)
        for idx in range(20):
            d = start + timedelta(days=idx)
            is_hd = idx % 4 == 0  # 5 headache days, 15 headache-free
            _add_obs(conn, f"hd_{idx:04d}", "headache", d, float(int(is_hd)))
            _add_obs(conn, f"sl_{idx:04d}", "sleep_min", d, 330.0 if is_hd else 435.0)
        ins = build_insights(conn, clock, start)
    assert len(ins["hypotheses"]) == 1
    assert ins["hypotheses"][0]["metric"] == "sleep_min"
    assert ins["hypotheses"][0]["rank"] == 1


def _account_test_app() -> FastAPI:
    """Minimal FastAPI app mounting auth + insights routers directly to test DELETE /api/account/data."""
    test_app = FastAPI()
    test_app.include_router(auth_router)
    test_app.include_router(insights_routes.router)
    return test_app


def _seed_user_everywhere(user_id: str, tag: str) -> None:
    # 1. Health schema (including a locked experiment to exercise row-level triggers)
    with closing(connect(user_health_store(user_id))) as conn, conn:
        init_schema(conn)
        _add_obs(conn, f"sl_{tag}_1", "sleep_min", date(2026, 11, 10), 420.0)
        conn.execute(
            "INSERT INTO change_events (id, metric, date, detected_on, delta, baseline_median, label, record_ids)"
            " VALUES (%s, 'sleep_min', '2026-11-10', '2026-11-12', -30, 450, 'Drop', %s)",
            (f"ce_{tag}", dumps([f"sl_{tag}_1"])),
        )
        conn.execute(
            "INSERT INTO branches (id, title, status, start_date, lane, outcome_metric, outcome_op,"
            " outcome_threshold, outcome_text, control_text)"
            " VALUES (%s, 'Test branch', 'open', '2026-11-10', 1, 'headache', '==', 1, 'bad', 'good')",
            (f"br_{tag}",),
        )
        conn.execute(
            "INSERT INTO hypotheses (id, branch_id, label, metric, op, threshold, lag_days, exposure_text,"
            " claim_template, control_template, test, test_days)"
            " VALUES (%s, %s, 'Short sleep', 'sleep_min', '<', 360, 0, 'short', '{k}/{n}', '{j}/{m}', 'sleep', 7)",
            (f"hy_{tag}", f"br_{tag}"),
        )
        conn.execute(
            "INSERT INTO experiments (id, branch_id, hypothesis_id, description, start_date, duration_days,"
            " success_criterion, criterion, adherence_rule, frozen_baseline, locked, locked_at, status, knowledge_template)"
            " VALUES (%s, %s, %s, 'Desc', '2026-11-10', 7, 'Crit', '{}', '{}', '{}', 1, '2026-11-10T10:00:00Z', 'active', '{}')",
            (f"exp_{tag}", f"br_{tag}", f"hy_{tag}"),
        )
        conn.execute(
            "INSERT INTO evidence (branch_id, hypothesis_id, observation_id, relation)"
            " VALUES (%s, %s, %s, 'supporting')",
            (f"br_{tag}", f"hy_{tag}", f"sl_{tag}_1"),
        )
        conn.execute(
            "INSERT INTO knowledge (id, branch_id, experiment_id, date, statement, confidence, record_ids)"
            " VALUES (%s, %s, %s, '2026-11-18', 'Learned', 'high', '[]')",
            (f"kn_{tag}", f"br_{tag}", f"exp_{tag}"),
        )
        conn.execute(
            "INSERT INTO notes (id, date, time, kind, text, created_at)"
            " VALUES (%s, '2026-11-10', '10:00:00', 'typed', 'Note', '2026-11-10T10:00:00+05:30')",
            (f"nt_{tag}",),
        )

    # 2. Workspace schema (branches, knowledge, experiment tests + check-ins, habits + check-ins + notifications)
    with closing(connect("workspace")) as conn:
        initialize_workspace(conn)
        with conn:
            initialize(conn, "workspace_experiment_tests", WORKSPACE_TESTS_SCHEMA)
            initialize(conn, "workspace_habits", HABITS_SCHEMA)
            br_id = f"br_ws_{tag}"
            conn.execute(
                "INSERT INTO workspace_branches (id, user_id, payload) VALUES (%s, %s, %s)",
                (br_id, user_id, json.dumps({"title": "Sleep habit", "branch_type": "habit", "start_date": "2026-11-01"})),
            )
            conn.execute(
                "INSERT INTO workspace_knowledge (branch_id, user_id, topic, title, closed_date, note)"
                " VALUES (%s, %s, 'sleep_min', 'Lesson', '2026-11-15', 'Keep bedtime steady')",
                (br_id, user_id),
            )
            test_id = f"wt_{tag}"
            conn.execute(
                "INSERT INTO workspace_experiment_tests (id, user_id, branch_id, hypothesis_rank, factor, factor_question,"
                " outcome_label, outcome_question, plan, start_date, minimum_days, minimum_days_per_group, threshold_points)"
                " VALUES (%s, %s, %s, 1, 'Short sleep', 'Slept <6h?', 'headache', 'Headache?', 'Sleep 7h', '2026-11-01', 7, 3, 10)",
                (test_id, user_id, br_id),
            )
            conn.execute(
                "INSERT INTO workspace_experiment_check_ins (test_id, date, exposed, outcome)"
                " VALUES (%s, '2026-11-02', 1, 1)",
                (test_id,),
            )
            conn.execute(
                "INSERT INTO workspace_habits (branch_id, user_id, habit_name, target_value, target_unit, created_at, updated_at)"
                " VALUES (%s, %s, 'Walk', 8000, 'steps', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')",
                (br_id, user_id),
            )
            conn.execute(
                "INSERT INTO workspace_habit_check_ins (branch_id, date, user_id, status, source, logged_at)"
                " VALUES (%s, '2026-11-02', %s, 'done', 'ui', '2026-11-02T10:00:00Z')",
                (br_id, user_id),
            )
            conn.execute(
                "INSERT INTO workspace_habit_notifications (id, branch_id, user_id, scheduled_date, kind, idempotency_key,"
                " channel, done_token, skip_token, token_expires_at, delivery_status, sent_payload, dispatched_at)"
                " VALUES (%s, %s, %s, '2026-11-02', 'primary', %s, 'telegram', %s, %s, '2026-11-03T00:00:00Z',"
                " 'dispatched', '{}', '2026-11-02T12:00:00Z')",
                (f"notif_{tag}", br_id, user_id, f"idem_{tag}", f"done_{tag}", f"skip_{tag}"),
            )

    # 3. Connections schema (habit_channel_links, google_health_links, oauth_states)
    with closing(connect("connections")) as conn, conn:
        initialize(conn, "oauth_states", LINK_SCHEMA)
        initialize(conn, "habit_channel_links", CHANNEL_LINKS_SCHEMA)
        conn.execute(
            "INSERT INTO habit_channel_links (user_id, channel, target_enc, target_masked, updated_at)"
            " VALUES (%s, 'telegram', 'enc', '***123', '2026-11-01T00:00:00Z')",
            (user_id,),
        )
        conn.execute(
            "INSERT INTO google_health_links (user_id, health_user_id, scopes, refresh_token, access_token,"
            " access_expires_at, linked_at) VALUES (%s, %s, 'sleep', 'ref', 'acc', 0, '2026-11-01T00:00:00Z')",
            (user_id, f"gh_{tag}"),
        )
        conn.execute(
            "INSERT INTO oauth_states (state, user_id, verifier, created_at) VALUES (%s, %s, 'ver', 12345.0)",
            (f"state_{tag}", user_id),
        )


def test_delete_account_data_requires_auth_and_blocks_demo(fresh_store):
    test_app = _account_test_app()
    assert TestClient(test_app).delete("/api/account/data").status_code == 401

    demo = TestClient(test_app)
    demo.post("/api/auth/demo").raise_for_status()
    before = demo.get("/api/insights").raise_for_status().json()["coverage"]["total_observations"]
    assert before > 0

    resp = demo.delete("/api/account/data")
    assert resp.status_code == 403
    assert "Reset Demo" in resp.json()["detail"]
    assert demo.get("/api/insights").raise_for_status().json()["coverage"]["total_observations"] == before


def test_delete_account_data_wipes_real_user_without_touching_others(fresh_store):
    test_app = _account_test_app()

    alice = TestClient(test_app)
    alice.post("/api/auth/register", json={
        "email": "alice-wipe@example.test", "password": "Wipe-Test-2026!",
        "full_name": "Alice Wipe", "data_source": "apple_health",
    }).raise_for_status()
    alice_id = alice.get("/api/auth/me").raise_for_status().json()["user"]["id"]

    bob = TestClient(test_app)
    bob.post("/api/auth/register", json={
        "email": "bob-wipe@example.test", "password": "Wipe-Test-2026!",
        "full_name": "Bob Keep", "data_source": "apple_health",
    }).raise_for_status()
    bob_id = bob.get("/api/auth/me").raise_for_status().json()["user"]["id"]

    # Import Apple Health for Alice + seed all tables for both Alice and Bob
    alice.post("/api/import/apple-health?filename=export.xml", content=EXPORT).raise_for_status()
    _seed_user_everywhere(alice_id, "alice")
    _seed_user_everywhere(bob_id, "bob")

    # Alice wipes her data
    resp = alice.delete("/api/account/data")
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"deleted": True}

    # Alice remains signed in and her insights are now completely empty
    assert alice.get("/api/auth/me").status_code == 200
    alice_ins = alice.get("/api/insights").raise_for_status().json()
    assert alice_ins["coverage"]["total_observations"] == 0
    assert alice_ins["days"] == []
    assert alice_ins["hypotheses"] == []
    assert alice_ins["metric_series"] == []

    # Verify every table in Alice's health schema is empty
    with closing(connect(user_health_store(alice_id))) as conn:
        for table in ("source_records", "observations", "notes", "change_events", "branches",
                      "hypotheses", "experiments", "evidence", "knowledge"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table

    # Verify every table in workspace and connections is empty for Alice, intact for Bob
    with closing(connect("workspace")) as conn:
        for table in ("workspace_habit_notifications", "workspace_habit_check_ins", "workspace_habits",
                      "workspace_experiment_tests", "workspace_knowledge", "workspace_branches"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = %s", (alice_id,)).fetchone()[0] == 0
            assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = %s", (bob_id,)).fetchone()[0] == 1
        assert conn.execute(
            "SELECT COUNT(*) FROM workspace_experiment_check_ins WHERE test_id = 'wt_alice'"
        ).fetchone()[0] == 0
        assert conn.execute(
            "SELECT COUNT(*) FROM workspace_experiment_check_ins WHERE test_id = 'wt_bob'"
        ).fetchone()[0] == 1

    with closing(connect("connections")) as conn:
        for table in ("habit_channel_links", "google_health_links", "oauth_states"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = %s", (alice_id,)).fetchone()[0] == 0
            assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = %s", (bob_id,)).fetchone()[0] == 1

    # Verify Bob's health schema is completely intact
    with closing(connect(user_health_store(bob_id))) as conn:
        assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM experiments").fetchone()[0] == 1


def test_delete_account_data_succeeds_for_brand_new_user_with_no_schema(fresh_store):
    test_app = _account_test_app()
    charlie = TestClient(test_app)
    charlie.post("/api/auth/register", json={
        "email": "charlie-wipe@example.test", "password": "Wipe-Test-2026!",
        "full_name": "Charlie Fresh", "data_source": "apple_health",
    }).raise_for_status()

    resp = charlie.delete("/api/account/data")
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"deleted": True}
