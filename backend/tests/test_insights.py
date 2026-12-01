"""GET /api/insights and POST /api/import/apple-health."""

import io
from contextlib import closing
from backend.data.db import connect, user_health_store
import zipfile

from fastapi.testclient import TestClient

from backend.data.import_apple_health import import_export  # noqa: F401  (import check)
from backend.main import app
from backend.tests.test_apple_health import EXPORT

client = TestClient(app)
client.post("/api/auth/demo")


def test_insights_needs_sign_in():
    assert TestClient(app).get("/api/insights").status_code == 401


def test_insights_tells_the_demo_story(fresh_store):
    d = client.get("/api/insights").json()
    assert d["as_of"] == "2026-11-20"

    shift = d["sleep_shift"]
    assert shift["date"] == "2026-11-03" and shift["delta_min"] == -47
    assert shift["after_median_min"] - shift["before_median_min"] == -47
    assert shift["normal_low_min"] < shift["normal_median_min"] < shift["normal_high_min"]

    # Late screen time rises after 3 Nov.
    assert d["screen"]["after_avg_min"] > d["screen"]["before_avg_min"]

    hyps = {(h["branch_id"], h["label"]): h for h in d["hypotheses"]}
    short = hyps[("br_1", "Short sleep")]
    assert (short["k"], short["n"]) == (4, 5) and short["confidence"] == 60
    assert hyps[("br_0", "Late caffeine")]["confidence"] == 72

    exp = d["experiment"]
    assert exp["id"] == "exp_1" and len(exp["nights"]) == exp["duration_days"] == 10
    assert exp["nights_logged"] == exp["days_elapsed"] == 8
    assert exp["nights_met"] == sum(1 for n in exp["nights"] if n["met"])
    assert all(n["met"] == (n["value"] > exp["threshold"]) for n in exp["nights"] if n["value"] is not None)

    cov = d["coverage"]
    assert cov["total_observations"] == sum(m["count"] for m in cov["metrics"])
    assert cov["total_observations"] == sum(s["count"] for s in cov["sources"])
    assert sum(w["apple_health"] + w["other"] for w in cov["weekly"]) == cov["total_observations"]

    series_by_key = {s["metric"]: s for s in d["metric_series"]}
    assert {"sleep_min", "steps", "water_ml", "screen_late_min", "lights_out", "mood"} <= set(series_by_key)
    sleep_series = series_by_key["sleep_min"]
    assert 1 <= len(sleep_series["points"]) <= 30
    assert sleep_series["min"] <= sleep_series["median"] <= sleep_series["max"]
    assert sleep_series["latest"] == sleep_series["points"][-1]
    assert sleep_series["change_event"] and sleep_series["change_event"]["date"] == "2026-11-03"


def test_every_record_id_in_insights_exists(fresh_store):
    """Rule 2 for the charts: every id the page can open is a real record."""
    d = client.get("/api/insights").json()
    ids = set(d["sleep_shift"]["record_ids"])
    for day in d["days"]:
        ids |= {day[k] for k in ("sleep_id", "water_id", "screen_id", "headache_id") if day[k]}
    for h in d["hypotheses"]:
        ids |= set(h["record_ids"])
    for s in d["metric_series"]:
        ids.add(s["latest"]["record_id"])
        ids.add(s["points"][0]["record_id"])
        if s["change_event"]:
            ids |= set(s["change_event"]["record_ids"])
    ids |= {n["record_id"] for n in d["experiment"]["nights"] if n["record_id"]}
    assert ids
    for rid in ids:
        assert client.get(f"/api/records/{rid}").status_code == 200, rid


def test_insights_follow_the_demo_clock(fresh_store):
    client.post("/api/demo/advance", json={"days": 10})
    d = client.get("/api/insights").json()
    assert d["as_of"] == "2026-11-22"
    assert d["knowledge_count"] == 2
    assert d["experiment"]["nights_logged"] == 10


def test_upload_imports_into_its_own_database(fresh_store):
    before = client.get("/api/insights").json()["coverage"]["total_observations"]

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("apple_health_export/export.xml", EXPORT)
    r = client.post("/api/import/apple-health?filename=export.zip", content=buf.getvalue())
    assert r.status_code == 200, r.text
    summary = r.json()
    assert summary["source_file"] == "export.zip"
    assert summary["observations"]["sleep_min"] == 2 and summary["profile_skipped"]

    user_id = client.get("/api/auth/me").json()["user"]["id"]
    with closing(connect(user_health_store(user_id))) as conn:
        assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] == sum(summary["observations"].values())
    other = TestClient(app)
    other.post("/api/auth/register", json={
        "email": "apple-isolation@example.test", "password": "Apple-Test-2026!",
        "full_name": "Fixture Account", "data_source": "demo",
    }).raise_for_status()
    independent = other.post("/api/import/apple-health?filename=export.xml", content=EXPORT).raise_for_status().json()
    assert independent["observations"] == summary["observations"]
    assert independent["already_present"] == 0
    fresh_store.reset()
    with closing(connect(user_health_store(user_id))) as conn:
        assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] == sum(summary["observations"].values())
    # The demo database is untouched.
    assert client.get("/api/insights").json()["coverage"]["total_observations"] == before


def test_new_account_starts_empty_and_apple_import_is_per_user(fresh_store):
    alice = TestClient(app)
    alice.post("/api/auth/register", json={
        "email": "alice-phase2@example.test", "password": "Phase2-Test-2026!",
        "full_name": "Alice Real", "data_source": "apple_health",
    }).raise_for_status()

    bob = TestClient(app)
    bob.post("/api/auth/register", json={
        "email": "bob-phase2@example.test", "password": "Phase2-Test-2026!",
        "full_name": "Bob Real", "data_source": "apple_health",
    }).raise_for_status()

    # Brand-new real accounts start with zero readings and zero demo data.
    alice_graph = alice.get("/api/graph").raise_for_status().json()
    assert alice_graph["trunk"] == []
    assert alice_graph["branches"] == []
    assert alice_graph["change_events"] == []
    assert alice_graph["knowledge"] == []
    assert alice.get("/api/branches/br_0").status_code == 404
    assert alice.get("/api/branches/br_1").status_code == 404
    assert alice.get("/api/records/sl_0071").status_code == 404
    assert alice.post("/api/demo/advance", json={"days": 1}).status_code == 403
    assert alice.post("/api/demo/reset").status_code == 403

    alice_ins_before = alice.get("/api/insights").raise_for_status().json()
    assert alice_ins_before["coverage"]["total_observations"] == 0
    assert alice_ins_before["coverage"]["metrics"] == []
    assert alice_ins_before["coverage"]["sources"] == []
    assert alice_ins_before["coverage"]["weekly"] == []
    assert alice_ins_before["days"] == []

    # Alice uploads Apple Health export -> her Data & Help and Graph update immediately.
    uploaded = alice.post("/api/import/apple-health?filename=export.xml", content=EXPORT).raise_for_status().json()
    expected_total = sum(uploaded["observations"].values())
    assert expected_total > 0

    alice_ins_after = alice.get("/api/insights").raise_for_status().json()
    cov = alice_ins_after["coverage"]
    assert cov["total_observations"] == expected_total
    assert sum(w["apple_health"] for w in cov["weekly"]) == expected_total
    assert sum(w["other"] for w in cov["weekly"]) == 0
    assert cov["sources"] and all(s["source_file"] == "export.xml" for s in cov["sources"])

    # Alice's graph includes partial-metric days with null for unrecorded metrics (not dropped, not fake zeros).
    alice_graph_after = alice.get("/api/graph").raise_for_status().json()
    assert len(alice_graph_after["trunk"]) >= 2
    assert any(day["sleep_min"] is not None for day in alice_graph_after["trunk"])
    assert any(day["headache"] is None for day in alice_graph_after["trunk"])

    # Alice can inspect her own raw imported record.
    first_sleep_id = next(d["sleep_id"] for d in alice_ins_after["days"] if d["sleep_id"])
    rec = alice.get(f"/api/records/{first_sleep_id}").raise_for_status().json()
    assert rec["source_file"] == "export.xml"

    # Bob is completely unaffected (still 0 observations, cannot see Alice's data).
    bob_ins = bob.get("/api/insights").raise_for_status().json()
    assert bob_ins["coverage"]["total_observations"] == 0
    assert bob.get("/api/graph").raise_for_status().json()["trunk"] == []
    assert bob.get(f"/api/records/{first_sleep_id}").status_code == 404

    # Judge Demo reset cannot alter Alice's imported observations.
    fresh_store.reset()
    assert alice.get("/api/insights").raise_for_status().json()["coverage"]["total_observations"] == expected_total
    assert client.get("/api/insights").raise_for_status().json()["as_of"] == "2026-11-20"


def test_upload_rejects_other_files():
    assert client.post("/api/import/apple-health?filename=notes.pdf", content=b"x").status_code == 400
    assert client.post("/api/import/apple-health?filename=export.xml", content=b"").status_code == 400
    assert client.post("/api/import/apple-health?filename=export.xml", content=b"<not xml").status_code == 400


def test_watch_only_apple_export_populates_metric_series_on_insights(fresh_store):
    watch_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <HealthData>
      <Record type="HKQuantityTypeIdentifierStepCount" sourceName="Apple Watch" unit="count"
              startDate="2026-11-18 09:00:00 +0530" endDate="2026-11-18 18:00:00 +0530" value="7200"/>
      <Record type="HKQuantityTypeIdentifierStepCount" sourceName="Apple Watch" unit="count"
              startDate="2026-11-19 09:00:00 +0530" endDate="2026-11-19 18:00:00 +0530" value="9100"/>
      <Record type="HKQuantityTypeIdentifierActiveEnergyBurned" sourceName="Apple Watch" unit="kcal"
              startDate="2026-11-18 09:00:00 +0530" endDate="2026-11-18 18:00:00 +0530" value="410"/>
      <Record type="HKQuantityTypeIdentifierActiveEnergyBurned" sourceName="Apple Watch" unit="kcal"
              startDate="2026-11-19 09:00:00 +0530" endDate="2026-11-19 18:00:00 +0530" value="530"/>
      <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Apple Watch" unit="count/min"
              startDate="2026-11-19 10:00:00 +0530" endDate="2026-11-19 10:01:00 +0530" value="76"/>
      <Record type="HKQuantityTypeIdentifierRestingHeartRate" sourceName="Apple Watch" unit="count/min"
              startDate="2026-11-19 07:00:00 +0530" endDate="2026-11-19 07:01:00 +0530" value="61"/>
      <Record type="HKQuantityTypeIdentifierHeartRateVariabilitySDNN" sourceName="Apple Watch" unit="ms"
              startDate="2026-11-19 07:00:00 +0530" endDate="2026-11-19 07:01:00 +0530" value="48.5"/>
      <Record type="HKQuantityTypeIdentifierAppleExerciseTime" sourceName="Apple Watch" unit="min"
              startDate="2026-11-19 08:00:00 +0530" endDate="2026-11-19 08:35:00 +0530" value="35"/>
      <Record type="HKQuantityTypeIdentifierDistanceWalkingRunning" sourceName="Apple Watch" unit="km"
              startDate="2026-11-19 08:00:00 +0530" endDate="2026-11-19 08:35:00 +0530" value="5.4"/>
    </HealthData>"""

    user = TestClient(app)
    user.post("/api/auth/register", json={
        "email": "watch-insights@example.test", "password": "Watch-Test-2026!",
        "full_name": "Watch Owner", "data_source": "apple_health",
    }).raise_for_status()

    user.post("/api/import/apple-health?filename=export.xml", content=watch_xml).raise_for_status()
    ins = user.get("/api/insights").raise_for_status().json()
    assert ins["days"] == []
    assert ins["sleep_shift"] is None

    by_key = {s["metric"]: s for s in ins["metric_series"]}
    expected = {
        "steps": 9100,
        "active_energy_kcal": 530,
        "heart_rate_bpm": 76,
        "resting_hr_bpm": 61,
        "hrv_ms": 48.5,
        "exercise_min": 35,
        "distance_km": 5.4,
    }
    assert set(expected) == set(by_key)
    for key, latest_val in expected.items():
        series = by_key[key]
        assert series["latest"]["value"] == latest_val
        rid = series["latest"]["record_id"]
        assert user.get(f"/api/records/{rid}").status_code == 200


def test_concurrent_first_load_on_new_account_has_no_ddl_race(fresh_store):
    """Parallel GET /api/graph + GET /api/insights on a brand-new user must never 500."""
    import concurrent.futures

    user_client = TestClient(app)
    r = user_client.post("/api/auth/register", json={
        "email": "concurrent-first-load@example.test", "password": "Race-Test-2026!",
        "full_name": "Concurrent User", "data_source": "apple_health",
    })
    assert r.status_code == 201, r.text
    cookies = dict(user_client.cookies)

    def fetch(path: str):
        c = TestClient(app, cookies=cookies)
        resp = c.get(path)
        assert resp.status_code == 200, f"{path} failed: {resp.status_code} {resp.text}"
        return resp.json()

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(fetch, p) for p in ("/api/graph", "/api/insights", "/api/graph", "/api/insights")]
        results = [f.result() for f in futs]

    assert results[0]["trunk"] == []
    assert results[1]["coverage"]["total_observations"] == 0
