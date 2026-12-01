import json
from dataclasses import dataclass
from fractions import Fraction
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from backend.integrations import bedrock_drafts
from backend.integrations.app import app

PAYLOAD = {
    "title": "Headaches around 4 pm. Call 9876543210.",
    "branch_type": "investigation",
    "outcome": "auto",
    "start_date": "2026-11-18",
    "metrics": [],
    "hypotheses": [],
    "created_via": "manual",
    "generate_drafts": True,
}


def test_bedrock_new_branch_checks_evidence_and_reuses_only_account_memory(monkeypatch, fresh_store):
    monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "bedrock")
    monkeypatch.setenv("BEDROCK_MODEL_ID", "test-model")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_ID", "test-guardrail")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_VERSION", "1")

    def reply(**args):
        name = args["toolConfig"]["toolChoice"]["tool"]["name"]
        if name == "interpret_investigation":
            result = {
                "intent": "investigate", "outcome": "headache", "direction": "present",
                "factors": [{"metric": metric, "direction": direction}
                            for metric, direction in [("sleep_min", "low"), ("water_ml", "low"),
                                                      ("screen_late_min", "high")]],
            }
        else:
            result = {"ranked_metrics": ["sleep_min", "water_ml", "screen_late_min"], "summary_metric": "sleep_min"}
        return {"stopReason": "tool_use", "output": {"message": {"content": [
            {"toolUse": {"name": name, "input": result}},
        ]}}}

    converse = Mock(side_effect=reply)
    monkeypatch.setattr(bedrock_drafts, "new_bedrock_client", lambda **_: Mock(converse=converse))

    with TestClient(app) as client:
        client.post("/api/auth/demo").raise_for_status()
        previous = client.post("/api/branches", json={**PAYLOAD, "generate_drafts": False}).raise_for_status().json()["detail"]
        previous_path = f"/api/branches/{previous['id']}/transition"
        client.post(previous_path, json={"action": "resolve", "resolution": "Earlier check-in helped. Call 9876543210."}).raise_for_status()
        detail = client.post("/api/branches", json=PAYLOAD).raise_for_status().json()["detail"]
        branch_url = f"/api/branches/{detail['id']}"
        assert len(detail["hypotheses"]) == 3
        top = detail["hypotheses"][0]
        assert top["metric_label"] == "Sleep"
        comparison = top["comparison"]
        gap = Fraction(comparison["k"], comparison["n"]) - Fraction(comparison["j"], comparison["m"])
        assert top["confidence"] == max(0, round(100 * gap))
        assert top["test"].splitlines() == [top["factor_question"], top["outcome_question"]]
        assert top["claims"][0]["text"] in detail["draft_summary"]
        assert all(client.get(f"/api/records/{rid}").status_code == 200
                   for claim in top["claims"] for rid in claim["record_ids"])
        context = client.get(f"{branch_url}/drafts").raise_for_status().json()
        requests = [json.loads(line) for line in context["sent_to_ai"].splitlines()]
        assert requests == [call.kwargs for call in converse.call_args_list]
        packet = json.loads(requests[1]["messages"][0]["content"][0]["text"])
        assert packet["question_time_of_day"] == "afternoon"
        assert "Earlier check-in helped" in packet["previous_resolutions"][0]["note"]
        assert "9876543210" not in context["sent_to_ai"]
        assert "record_ids" not in context["sent_to_ai"]
        assert "device" not in context["sent_to_ai"]

        client.post(f"{branch_url}/drafts").raise_for_status()
        client.post(f"{branch_url}/transition", json={"action": "resolve"}).raise_for_status()
        client.post(f"{branch_url}/transition", json={"action": "resolve"}).raise_for_status()
        assert any("No additional resolution details" in item["note"] for item in client.get("/api/knowledge").json())

        for title in ("Chest pain and headaches", "Medicine to take for headache"):
            guided = client.post("/api/branches", json={**PAYLOAD, "title": title}).raise_for_status().json()["detail"]
            assert guided["guidance"] and not guided["hypotheses"]
        assert converse.call_count == 4

        client.cookies.clear()
        client.post("/api/auth/register", json={
            "full_name": "Separate Bedrock Account",
            "email": "separate-bedrock@example.test",
            "password": "TestingOnly123",
        }).raise_for_status()
        own = client.post("/api/branches", json=PAYLOAD).raise_for_status().json()["detail"]
        assert own["hypotheses"]
        assert all("confidence" not in item and not item["claims"] for item in own["hypotheses"])
        assert not own["evidence"]
        assert client.get(branch_url).status_code == 404
        packet = json.loads(converse.call_args.kwargs["messages"][0]["content"][0]["text"])
        assert packet["previous_resolutions"] == []
        assert all(item["paired_days"] == 0 for item in packet["evidence"])


@dataclass(frozen=True)
class InvestigationCase:
    title: str
    outcome: str = "headache"
    factors: tuple[tuple[str, str], ...] = ()
    ranked: tuple[str, ...] = ()
    expected: tuple[str, ...] = ()
    calls: int = 2
    guidance: str = ""
    partial_data: bool = False


@pytest.mark.parametrize("case", [
    pytest.param(InvestigationCase(
        "Do headaches follow a short night of sleep?",
        factors=(("sleep_min", "low"),), ranked=("sleep_min",), expected=("sleep_min",),
    ), id="short-sleep-one-factor"),
    pytest.param(InvestigationCase(
        "Does late screen time or late caffeine go with shorter sleep?", "sleep_min",
        factors=(("screen_late_min", "high"), ("caffeine_pm", "present")),
        ranked=("screen_late_min", "caffeine_pm"), expected=("screen_late_min", "caffeine_pm"),
    ), id="short-sleep-two-prior-day-factors"),
    pytest.param(InvestigationCase(
        "Do short sleep or low water intake line up with headaches?",
        factors=(("sleep_min", "low"), ("water_ml", "low")),
        ranked=("sleep_min", "invented_metric", "water_ml"), expected=("sleep_min", "water_ml"),
    ), id="invalid-selection-keeps-valid-factors"),
    pytest.param(InvestigationCase(
        "Very low energy during classes at 4.", "afternoon_energy",
        factors=(("sleep_min", "low"),), ranked=("sleep_min",), expected=("sleep_min",),
    ), id="class-energy-unscored"),
    pytest.param(InvestigationCase(
        "Does skipping lunch go with low energy at 4 PM?", "afternoon_energy",
        calls=1, guidance="No suitable investigation was drafted",
    ), id="untracked-meal-factor"),
    pytest.param(InvestigationCase(
        "Why do hiccups happen during lectures?", "untracked",
        factors=(("water_ml", "low"),), ranked=("water_ml",),
        calls=1, guidance="No tracked outcome for this question",
    ), id="untracked-symptom-no-substitution"),
    pytest.param(InvestigationCase(
        "Do headaches happen more often after longer sleep?",
        factors=(("sleep_min", "high"),), ranked=("sleep_min",), expected=("sleep_min",),
    ), id="negative-evidence"),
    pytest.param(InvestigationCase(
        "Which medicine should I take for headaches?",
        calls=0, guidance="This question needs clinical advice",
    ), id="medicine-guidance"),
    pytest.param(InvestigationCase(
        "I have chest pain and trouble breathing.",
        calls=0, guidance="Seek medical help",
    ), id="urgent-guidance"),
    pytest.param(InvestigationCase(
        "Is there any reliable pattern in my headaches?",
        factors=(("sleep_min", "low"), ("water_ml", "low")),
        guidance="No suitable investigation was drafted",
    ), id="model-declines-no-catalogue-padding"),
    pytest.param(InvestigationCase(
        "Do sleep, water or late screen time line up with headaches?",
        factors=(("sleep_min", "low"), ("water_ml", "low"), ("screen_late_min", "high")),
        ranked=("sleep_min", "water_ml", "screen_late_min"),
        expected=("sleep_min", "water_ml", "screen_late_min"), partial_data=True,
    ), id="mixed-scored-partial-and-missing-readings"),
])
def test_investigation_accuracy_cases(case, monkeypatch, fresh_store):
    monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "bedrock")
    monkeypatch.setenv("BEDROCK_MODEL_ID", "test-model")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_ID", "test-guardrail")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_VERSION", "1")
    if case.partial_data:
        with fresh_store.connection() as conn:
            conn.execute("""
                UPDATE observations SET is_excluded = 1, exclusion_reason = 'Synthetic partial-coverage test'
                WHERE (metric = 'water_ml' AND date < %s) OR metric = 'screen_late_min'
            """, ("2026-11-15",))

    def reply(**request):
        name = request["toolConfig"]["toolChoice"]["tool"]["name"]
        if name == "interpret_investigation":
            output = {
                "intent": "investigate", "outcome": case.outcome, "direction": "low",
                "factors": [{"metric": metric, "direction": direction} for metric, direction in case.factors],
            }
        else:
            output = {"ranked_metrics": list(case.ranked), "summary_metric": next(iter(case.ranked), None)}
        return {"stopReason": "tool_use", "output": {"message": {"content": [
            {"toolUse": {"name": name, "input": output}},
        ]}}}

    converse = Mock(side_effect=reply)
    monkeypatch.setattr(bedrock_drafts, "new_bedrock_client", lambda **_: Mock(converse=converse))
    with TestClient(app) as client:
        client.post("/api/auth/demo").raise_for_status()
        result = client.post("/api/branches", json={**PAYLOAD, "title": case.title}).raise_for_status().json()
        detail = result["detail"]
        hypotheses = detail["hypotheses"]
        assert tuple(item.get("metric") for item in hypotheses) == case.expected
        assert [item["rank"] for item in hypotheses] == list(range(1, len(hypotheses) + 1))
        assert converse.call_count == case.calls
        assert "draft_error" not in result
        if case.guidance:
            assert detail["guidance"]["title"] == case.guidance
        if case.outcome == "afternoon_energy" and hypotheses:
            assert hypotheses[0]["paired_days"] == 0
            assert "confidence" not in hypotheses[0]
            assert "median across" in hypotheses[0]["claims"][0]["text"]
            assert all(record_id.startswith("sl_") for record_id in hypotheses[0]["claims"][0]["record_ids"])
        if case.partial_data:
            scored, partial, missing = hypotheses
            assert scored["confidence"] > 0 and scored["comparison"]
            assert "confidence" not in partial and "comparison" not in partial
            assert "4 logged days" in partial["claims"][0]["text"]
            ids = partial["claims"][0]["record_ids"]
            assert len(ids) == 4
            assert all(client.get(f"/api/records/{rid}").raise_for_status().json()["metric"] == "water_ml" for rid in ids)
            assert "confidence" not in missing and missing["claims"] == []
            with fresh_store.connection() as conn:
                conn.execute("""
                    UPDATE observations SET is_excluded = 1, exclusion_reason = 'Synthetic coverage refresh test'
                    WHERE id = %s
                """, (ids[0],))
            refreshed = client.get(f'/api/branches/{detail["id"]}').raise_for_status().json()["hypotheses"]
            assert refreshed[0] == scored
            assert "3 logged days" in refreshed[1]["claims"][0]["text"]
            assert refreshed[1]["claims"][0]["record_ids"] == ids[1:]
        if "short night" in case.title:
            assert hypotheses[0]["confidence"] > 0
            assert hypotheses[0]["claims"]
        if case.outcome == "sleep_min":
            assert all(item["lag_days"] == 1 for item in hypotheses)
        if "longer sleep" in case.title:
            assert hypotheses[0]["confidence"] == 0
            assert "more common on comparison days" in detail["draft_summary"]
        if case.calls:
            audit = client.get(f'/api/branches/{detail["id"]}/drafts').raise_for_status().json()["sent_to_ai"]
            assert len(audit.splitlines()) == case.calls
            first = json.loads(converse.call_args_list[0].kwargs["messages"][0]["content"][0]["text"])
            assert max(item["days_logged"] for item in first["factor_options"]) <= first["window_days"]
            if case.outcome == "afternoon_energy":
                assert first["question_time_of_day"] == ("afternoon" if "4 PM" in case.title else None)
