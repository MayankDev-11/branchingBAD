"""Tests for universal direct Q&A and New Branch preflight across all tracked metrics."""

from copy import deepcopy
from datetime import date, timedelta
import importlib
import json
from types import SimpleNamespace
import uuid

from fastapi.testclient import TestClient

from backend.data.store import health_connection
from backend.integrations.app import app
from backend.privacy import questions

ask_service = importlib.import_module("backend.ai.ask")


def _tool(name: str, tool_input: dict | None = None) -> dict:
    return {
        "output": {
            "message": {
                "content": [
                    {"toolUse": {"name": name, "toolUseId": name, "input": tool_input or {}}}
                ]
            }
        }
    }


def _seed_observations(user_id: str, rows: list[tuple[str, str, float, str, str]]) -> None:
    user = SimpleNamespace(id=user_id, is_demo=False)
    with health_connection(user) as (conn, _, _):
        for rec_id, metric, value, unit, day_iso in rows:
            src_id = f"src_{rec_id}"
            conn.execute(
                "INSERT INTO source_records "
                "(id, source_id, source_file, device, raw_type, raw_value, raw_unit, recorded_at, ended_at, imported_at) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NULL, %s)",
                (
                    src_id,
                    "user_import",
                    "export.xml",
                    "Apple Watch",
                    metric,
                    str(value),
                    unit,
                    f"{day_iso}T08:00:00+05:30",
                    f"{day_iso}T09:00:00+05:30",
                ),
            )
            conn.execute(
                "INSERT INTO observations "
                "(id, source_record_id, metric, value, unit, date, time, device, source_id, source_file, data_quality, normalization, is_excluded, exclusion_reason) "
                "VALUES (%s, %s, %s, %s, %s, %s, '08:00:00', 'Apple Watch', 'user_import', 'export.xml', 1.0, 'Direct reading', 0, NULL)",
                (rec_id, src_id, metric, value, unit, day_iso),
            )


def _register_user(client: TestClient) -> str:
    email = f"directqa_{uuid.uuid4().hex[:8]}@example.test"
    res = client.post(
        "/api/auth/register",
        json={"full_name": "Direct QA User", "email": email, "password": "Password123!"},
    )
    assert res.status_code in (200, 201), res.text
    return res.json()["user"]["id"]


def _seed_watch_only_user(user_id: str) -> None:
    start = date(2026, 10, 1)
    rows = []
    for i in range(40):
        day_iso = (start + timedelta(days=i)).isoformat()
        ex = 45.0 if i % 2 == 0 else 10.0
        hrv = 44.0 if i % 2 == 0 else 28.0
        rhr = 68.0 if i < 20 else 75.0
        steps = 14500.0 if i == 35 else (9000.0 if i % 2 == 0 else 5500.0)
        rows.extend([
            (f"ex_{i+1:04d}", "exercise_min", ex, "minutes", day_iso),
            (f"hrv_{i+1:04d}", "hrv_ms", hrv, "ms", day_iso),
            (f"rhr_{i+1:04d}", "resting_hr_bpm", rhr, "bpm", day_iso),
            (f"st_{i+1:04d}", "steps", steps, "steps", day_iso),
        ])
    _seed_observations(user_id, rows)


def _seed_sleep_headache_user(user_id: str) -> None:
    start = date(2026, 10, 1)
    rows = []
    for i in range(30):
        day_iso = (start + timedelta(days=i)).isoformat()
        short_sleep = i % 3 == 0
        sleep_val = 320.0 if short_sleep else 440.0
        hd_val = 1.0 if (short_sleep and i < 24) else (1.0 if i == 25 else 0.0)
        rows.extend([
            (f"sl_{i+1:04d}", "sleep_min", sleep_val, "minutes", day_iso),
            (f"hd_{i+1:04d}", "headache", hd_val, "event", day_iso),
        ])
    _seed_observations(user_id, rows)


def test_watch_only_preflight_missing_data_and_direct_answers(monkeypatch, fresh_store):
    monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "gemini")
    with TestClient(app) as client:
        user_id = _register_user(client)
        _seed_watch_only_user(user_id)

        # 1. Asking about headaches + sleep on Watch-only account -> missing_data (no dead branch!)
        pre_missing = client.post(
            "/api/branches/preflight",
            json={"question": "Do i get more headaches after a short night of sleep?", "branch_type": "investigation"},
        )
        assert pre_missing.status_code == 200, pre_missing.text
        pm = pre_missing.json()
        assert pm["mode"] == "missing_data"
        assert set(pm["missing_metrics"]) == {"sleep_min", "headache"}
        assert pm["answer"]["hypotheses"][0]["claims"] == []
        assert "0 logged days" in pm["answer"]["hypotheses"][0]["test"]
        assert len(pm["suggested_questions"]) >= 1

        # 2. Direct Watch-metric Ask questions work (HRV average, highest step day, resting HR trend, overview)
        ask_hrv = client.post("/api/ask", json={"branch_id": None, "question": "What was my average HRV last month?"})
        assert ask_hrv.status_code == 200, ask_hrv.text
        hrv_h = ask_hrv.json()["hypotheses"][0]
        assert "HRV" in hrv_h["text"] or "Heart rate variability" in hrv_h["text"]
        assert any(rid.startswith("hrv_") for rid in hrv_h["claims"][0]["record_ids"])

        ask_max_steps = client.post("/api/ask", json={"branch_id": None, "question": "What was my highest step day?"})
        assert ask_max_steps.status_code == 200, ask_max_steps.text
        step_claim = ask_max_steps.json()["hypotheses"][0]["claims"][0]
        assert "14,500" in step_claim["text"]
        assert step_claim["record_ids"] == ["st_0036"]

        ask_rhr_trend = client.post(
            "/api/ask",
            json={"branch_id": None, "question": "Is my resting heart rate trending up or down?"},
        )
        assert ask_rhr_trend.status_code == 200, ask_rhr_trend.text
        rhr_claim = ask_rhr_trend.json()["hypotheses"][0]["claims"][0]
        assert "up" in rhr_claim["text"].lower()
        assert any(rid.startswith("rhr_") for rid in rhr_claim["record_ids"])

        ask_overview = client.post(
            "/api/ask",
            json={"branch_id": None, "question": "What metrics do I have logged in my data?"},
        )
        assert ask_overview.status_code == 200, ask_overview.text
        assert ask_overview.json()["hypotheses"]
        assert ask_overview.json()["hypotheses"][0]["claims"][0]["record_ids"]

        # 3. Direct 2-metric comparison on Watch data -> preflight answers directly instead of spawning a branch
        pre_comp = client.post(
            "/api/branches/preflight",
            json={"question": "Is my HRV higher on days with more exercise?", "branch_type": "investigation"},
        )
        assert pre_comp.status_code == 200, pre_comp.text
        pc = pre_comp.json()
        assert pc["mode"] == "direct_answer"
        assert pc["answer"]["hypotheses"][0]["claims"][0]["record_ids"]

        # 4. Open-ended "Why did my HRV drop?" still proceeds to create an Investigation branch
        pre_why = client.post(
            "/api/branches/preflight",
            json={"question": "Why did my HRV drop in October?", "branch_type": "investigation"},
        )
        assert pre_why.status_code == 200, pre_why.text
        assert pre_why.json()["mode"] == "investigate"

        # 5. Red flag immediately returns safety guidance with no branch
        pre_rf = client.post(
            "/api/branches/preflight",
            json={"question": "I have sudden chest pain", "branch_type": "investigation"},
        )
        assert pre_rf.status_code == 200, pre_rf.text
        assert pre_rf.json()["mode"] == "direct_answer"
        assert pre_rf.json()["answer"]["red_flag"] is True


def test_watch_direct_qa_flows_through_bedrock_claude_with_dynamic_recent_summary(monkeypatch, fresh_store):
    monkeypatch.setattr(questions, "_analyzer", lambda: SimpleNamespace(analyze=lambda **_: []))
    monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "bedrock")
    monkeypatch.setenv("BEDROCK_MODEL_ID", "mock-haiku")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_ID", "mock-guardrail")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_VERSION", "1")

    with TestClient(app) as client:
        user_id = _register_user(client)
        _seed_watch_only_user(user_id)

        payloads = []
        recent_summary_seen = []

        def fake_converse(**payload):
            payloads.append(deepcopy(payload))
            if len(payloads) == 1:
                return _tool("branch_patterns")
            if len(payloads) == 2:
                return _tool("recent_summary")
            patterns = json.loads(payload["messages"][2]["content"][0]["toolResult"]["content"][0]["text"])
            recent = json.loads(payload["messages"][4]["content"][0]["toolResult"]["content"][0]["text"])
            recent_summary_seen.append(recent)
            return _tool(
                "submit_answer",
                {
                    "red_flag": False,
                    "hypotheses": patterns[:1],
                    "dropped_claims": 0,
                    "sent_to_ai": "",
                },
            )

        monkeypatch.setattr(ask_service, "_new_client", lambda: SimpleNamespace(converse=fake_converse))

        res = client.post(
            "/api/branches/preflight",
            json={"question": "Is my HRV higher on days with more exercise?", "branch_type": "investigation"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["mode"] == "direct_answer"
        assert data["answer"]["hypotheses"]
        assert data["answer"]["sent_to_ai"]
        assert recent_summary_seen
        # Dynamic recent_summary must include real Watch metrics rather than empty sleep/water/screen nulls.
        summary_by_metric = {item["metric"]: item for item in recent_summary_seen[0]}
        assert "hrv_ms" in summary_by_metric
        assert "exercise_min" in summary_by_metric
        assert summary_by_metric["hrv_ms"]["count"] > 0

        # Direct Claude answer is persisted in workspace_knowledge under topic 'hrv_ms' and deduplicated on repeat.
        kn_before = client.get("/api/knowledge").json()
        qa_entries = [item for item in kn_before if item["id"].startswith("qa_")]
        assert len(qa_entries) == 1
        assert qa_entries[0]["topic"] == "hrv_ms"
        assert "HRV" in qa_entries[0]["note"] or "Heart rate variability" in qa_entries[0]["note"]

        # Re-asking the same question updates the same qa_* entry rather than creating duplicates.
        payloads.clear()
        res_repeat = client.post(
            "/api/branches/preflight",
            json={"question": "Is my HRV higher on days with more exercise?", "branch_type": "investigation"},
        )
        assert res_repeat.status_code == 200
        kn_after = [item for item in client.get("/api/knowledge").json() if item["id"].startswith("qa_")]
        assert len(kn_after) == 1

        # Both bedrock_drafts resolution_context AND Ask's prior_knowledge tool see the saved direct answer.
        from contextlib import closing
        from backend.integrations.branches import _connect as _workspace_connect
        from backend.integrations.knowledge_store import resolution_context

        with closing(_workspace_connect()) as wconn:
            ctx = resolution_context(wconn, user_id, "hrv_ms", None)
        assert len(ctx) == 1
        assert ctx[0]["source"] == "direct_qa"
        assert "exercise" in ctx[0]["title"].lower()

        prior_knowledge_seen = []
        payloads.clear()

        def fake_converse_with_knowledge(**payload):
            payloads.append(deepcopy(payload))
            if len(payloads) == 1:
                return _tool("branch_patterns")
            if len(payloads) == 2:
                return _tool("prior_knowledge")
            patterns = json.loads(payload["messages"][2]["content"][0]["toolResult"]["content"][0]["text"])
            prior = json.loads(payload["messages"][4]["content"][0]["toolResult"]["content"][0]["text"])
            prior_knowledge_seen.append(prior)
            return _tool(
                "submit_answer",
                {"red_flag": False, "hypotheses": patterns[:1], "dropped_claims": 0, "sent_to_ai": ""},
            )

        monkeypatch.setattr(ask_service, "_new_client", lambda: SimpleNamespace(converse=fake_converse_with_knowledge))
        ask_res = client.post("/api/ask", json={"branch_id": None, "question": "What was my average HRV last month?"})
        assert ask_res.status_code == 200, ask_res.text
        assert prior_knowledge_seen and prior_knowledge_seen[0]
        assert any(item["source"] == "direct_qa" and item["topic"] == "hrv_ms" for item in prior_knowledge_seen[0])


def test_sleep_headache_comparison_solved_directly_without_branch(monkeypatch, fresh_store):
    monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "gemini")
    with TestClient(app) as client:
        user_id = _register_user(client)
        _seed_sleep_headache_user(user_id)

        res = client.post(
            "/api/branches/preflight",
            json={"question": "Do I get more headaches after a short night of sleep?", "branch_type": "investigation"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["mode"] == "direct_answer"
        hyp = data["answer"]["hypotheses"][0]
        assert "Higher rate observed" in hyp["text"]
        rids = hyp["claims"][0]["record_ids"]
        assert any(r.startswith("sl_") for r in rids) and any(r.startswith("hd_") for r in rids)
