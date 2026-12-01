import importlib
import json
from copy import deepcopy
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import Mock
from zipfile import ZipFile

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.integrations.app import app
from backend.integrations import weekly
from backend.privacy import questions

ask_service = importlib.import_module("backend.ai.ask")


@pytest.fixture
def browser(monkeypatch, fresh_store):
    monkeypatch.setenv("ENV", "development")
    with TestClient(app) as client:
        assert client.post("/api/auth/demo").status_code == 200
        yield client


def _tool(name, tool_input=None):
    return {"output": {"message": {"content": [{"toolUse": {
        "name": name, "toolUseId": name, "input": tool_input or {},
    }}]}}}


def test_red_flag_short_circuits(browser, monkeypatch):
    scrub = Mock(side_effect=AssertionError("Must not scrub or call a provider"))
    monkeypatch.setattr(ask_service, "scrub_question", scrub)
    response = browser.post("/api/ask", json={"branch_id": None, "question": "I have chest pain"})
    assert response.json() == {
        "red_flag": True, "hypotheses": [], "dropped_claims": 0, "sent_to_ai": "",
    }
    scrub.assert_not_called()


def test_local_scrubbing(monkeypatch):
    class Analyzer:
        def analyze(self, *, text, language):
            assert language == "en"
            start = text.index("Example Person")
            return [SimpleNamespace(start=start, end=start + len("Example Person"))]

    monkeypatch.setattr(questions, "_analyzer", Analyzer)
    result = questions.scrub_question(
        "Mayank met Example Person. +91 98765 43210, 1234 5678 9012, ABCDE1234F, a@b.test",
        full_name="Mayank Kumar",
    )
    for identifier in ("Mayank", "Example Person", "98765", "1234", "ABCDE", "a@b.test"):
        assert identifier not in result


def test_ask_uses_tool_evidence_and_drops_fabricated_claims(browser, monkeypatch):
    monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "bedrock")
    monkeypatch.setenv("BEDROCK_MODEL_ID", "mock-haiku")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_ID", "mock-guardrail")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_VERSION", "1")
    monkeypatch.setattr(questions, "_analyzer", lambda: SimpleNamespace(analyze=lambda **_: []))
    payloads = []

    def converse(**payload):
        payloads.append(deepcopy(payload))
        if len(payloads) == 1:
            return _tool("branch_patterns")
        if len(payloads) == 2:
            return _tool("recent_summary")
        evidence = json.loads(payload["messages"][2]["content"][0]["toolResult"]["content"][0]["text"])
        good = evidence[0]["claims"][0]
        return _tool("submit_answer", {
            "red_flag": True, "hypotheses": [{
                "rank": evidence[0]["rank"], "text": "Fabricated title with 42 percent",
                "test": "Fabricated treatment", "claims": [
                    good, {**good, "record_ids": ["fake_0000"]},
                    {**good, "text": "99" + good["text"][1:]},
                ],
            }],
            "dropped_claims": 500, "sent_to_ai": "fabricated",
        })

    monkeypatch.setattr(ask_service, "_new_client", lambda: SimpleNamespace(converse=converse))
    response = browser.post("/api/ask", json={
        "branch_id": None, "question": "Why do I get headaches? Call 9876543210.",
    })
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["red_flag"] is False
    assert body["dropped_claims"] == 2
    assert "Fabricated" not in json.dumps(body["hypotheses"])
    assert len(body["hypotheses"][0]["claims"]) == 1
    assert [json.loads(line) for line in body["sent_to_ai"].splitlines()] == payloads
    assert "9876543210" not in body["sent_to_ai"]
    assert "source_file" not in body["sent_to_ai"]
    assert "device" not in body["sent_to_ai"]


def test_claim_tolerance_preserves_wording_and_units():
    assert ask_service._matches_claim("Average was 101 ml", "Average was 100 ml")
    assert not ask_service._matches_claim("Average was 103 ml", "Average was 100 ml")
    assert not ask_service._matches_claim("Average was 100 litres", "Average was 100 ml")


def test_weekly_audio_is_cached_and_authenticated(browser, monkeypatch, tmp_path):
    monkeypatch.setenv("ELEVENLABS_VOICE_ID", "test-voice")
    monkeypatch.setenv("ELEVENLABS_API_KEY", "mock-key")
    request = Mock(return_value=httpx.Response(
        200, content=b"mock-mp3", headers={"Content-Type": "audio/mpeg"},
        request=httpx.Request("POST", "https://api.elevenlabs.io"),
    ))
    monkeypatch.setattr(weekly.httpx, "post", request)
    first = browser.get("/api/report/weekly")
    assert first.status_code == 200, first.text
    report = first.json()
    assert len(report["lines"]) == 5
    for line in report["lines"]:
        assert line["record_ids"]
        assert browser.get(f"/api/records/{line['record_ids'][0]}").status_code == 200
    assert browser.get("/api/report/weekly").json() == report
    request.assert_called_once()
    assert browser.get(report["audio_url"]).content == b"mock-mp3"
    browser.cookies.clear()
    assert browser.get(report["audio_url"]).status_code == 401


def test_obsidian_zip_has_resolvable_links(browser):
    response = browser.get("/api/export/obsidian")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    with ZipFile(BytesIO(response.content)) as archive:
        import re

        names = archive.namelist()
        assert "RootTrace.md" in names
        assert any(name.startswith("Investigations/") for name in names)
        assert any(name.startswith("Knowledge/") for name in names)
        assert any(name.startswith("Records/") for name in names)
        for name in names:
            for target in re.findall(r"\[\[([^|\]]+)", archive.read(name).decode()):
                assert f"{target}.md" in names


def test_new_routes_require_sign_in():
    with TestClient(app) as client:
        assert client.post("/api/ask", json={"branch_id": None, "question": "Sleep?"}).status_code == 401
        assert client.get("/api/report/weekly").status_code == 401
        assert client.get("/api/export/obsidian").status_code == 401


def _seed_real_user_observations(user_id: str, rows: list[tuple[str, str, str, float, str]]):
    from backend.data.store import health_connection

    user = SimpleNamespace(id=user_id, is_demo=False)
    with health_connection(user) as (conn, _, _):
        for obs_id, day_iso, metric, value, unit in rows:
            src_id = f"src_{obs_id}"
            conn.execute(
                "INSERT INTO source_records "
                "(id, source_id, source_file, device, raw_type, raw_value, raw_unit, recorded_at, ended_at, imported_at) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NULL, %s)",
                (src_id, "user_import", "user_export.xml", "Personal Watch", metric, str(value), unit,
                 f"{day_iso}T08:00:00+05:30", f"{day_iso}T09:00:00+05:30"),
            )
            conn.execute(
                "INSERT INTO observations "
                "(id, source_record_id, metric, value, unit, date, time, device, source_id, source_file, data_quality, normalization, is_excluded, exclusion_reason) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 0, NULL)",
                (obs_id, src_id, metric, value, unit, day_iso, "08:00:00", "Personal Watch",
                 "user_import", "user_export.xml", 1.0, "Direct reading"),
            )


def test_real_user_ask_never_leaks_demo_data_for_bedrock_and_gemini(monkeypatch, fresh_store):
    from backend.ai import evidence as evidence_mod
    from backend.ai import gemini

    monkeypatch.setattr(questions, "_analyzer", lambda: SimpleNamespace(analyze=lambda **_: []))
    monkeypatch.setenv("BEDROCK_MODEL_ID", "mock-haiku")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_ID", "mock-guardrail")
    monkeypatch.setenv("BEDROCK_GUARDRAIL_VERSION", "1")
    monkeypatch.setenv("GEMINI_API_KEY", "mock-gemini-key")

    with TestClient(app) as client:
        reg = client.post("/api/auth/register", json={
            "full_name": "Real Patient",
            "email": "real-ask@example.test",
            "password": "TestPassword123!",
        })
        assert reg.status_code == 201, reg.text
        user_id = reg.json()["user"]["id"]

        # 1. Before any data is imported, neither Bedrock nor Gemini leaks demo data or calls providers.
        converse_fail = Mock(side_effect=AssertionError("Must not call Bedrock when real user has no data"))
        gemini_fail = Mock(side_effect=AssertionError("Must not call Gemini when real user has no data"))
        monkeypatch.setattr(ask_service, "_new_client", lambda: SimpleNamespace(converse=converse_fail))
        monkeypatch.setattr(gemini.httpx, "post", gemini_fail)

        monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "bedrock")
        empty_bedrock = client.post("/api/ask", json={"branch_id": None, "question": "Why do I get headaches?"})
        assert empty_bedrock.status_code == 200
        assert empty_bedrock.json() == {"red_flag": False, "hypotheses": [], "dropped_claims": 0, "sent_to_ai": ""}

        monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "gemini")
        empty_gemini = client.post("/api/ask", json={"branch_id": None, "question": "Why do I get headaches?"})
        assert empty_gemini.status_code == 200
        assert empty_gemini.json() == {"red_flag": False, "hypotheses": [], "dropped_claims": 0, "sent_to_ai": ""}
        converse_fail.assert_not_called()
        gemini_fail.assert_not_called()

        # Real users cannot access demo branches br_0 / br_1.
        assert client.post("/api/ask", json={"branch_id": "br_1", "question": "Why do I get headaches?"}).status_code == 404

        # 2. Seed distinct real-user observations in Dec 2026 (completely disjoint from demo Aug-Nov 2026).
        rows = []
        for idx in range(1, 11):
            day_iso = f"2026-12-{idx:02d}"
            short = idx <= 5
            rows.append((f"usr_sl_{idx:02d}", day_iso, "sleep_min", 310.0 if short else 470.0, "min"))
            rows.append((f"usr_hd_{idx:02d}", day_iso, "headache", 1.0 if short else 0.0, "flag"))
        _seed_real_user_observations(user_id, rows)
        user_ids = {row[0] for row in rows}

        # 3. Bedrock path: strictly uses user's own observations, zero demo record IDs/dates.
        monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "bedrock")
        bedrock_payloads = []

        def fake_converse(**payload):
            bedrock_payloads.append(deepcopy(payload))
            if len(bedrock_payloads) == 1:
                return _tool("branch_patterns")
            if len(bedrock_payloads) == 2:
                return _tool("recent_summary")
            patterns = json.loads(payload["messages"][2]["content"][0]["toolResult"]["content"][0]["text"])
            return _tool("submit_answer", {
                "red_flag": False, "hypotheses": patterns[:1], "dropped_claims": 0, "sent_to_ai": "",
            })

        monkeypatch.setattr(ask_service, "_new_client", lambda: SimpleNamespace(converse=fake_converse))
        res_bedrock = client.post("/api/ask", json={"branch_id": None, "question": "Why do I get headaches?"})
        assert res_bedrock.status_code == 200, res_bedrock.text
        body_bedrock = res_bedrock.json()
        assert body_bedrock["hypotheses"]
        cited_bedrock = {rid for h in body_bedrock["hypotheses"] for c in h["claims"] for rid in c["record_ids"]}
        assert cited_bedrock and cited_bedrock <= user_ids
        assert "sl_00" not in body_bedrock["sent_to_ai"]
        assert "hd_00" not in body_bedrock["sent_to_ai"]
        assert "2026-11-18" not in body_bedrock["sent_to_ai"]
        assert "demo" not in body_bedrock["sent_to_ai"].lower()

        # 4. Gemini path: must NEVER call synthetic_hypotheses, returns only user's own records.
        monkeypatch.setenv("ROOTTRACE_AI_PROVIDER", "gemini")
        monkeypatch.setattr(
            ask_service,
            "synthetic_hypotheses",
            Mock(side_effect=AssertionError("Must not call synthetic_hypotheses for real users")),
        )
        monkeypatch.setattr(
            evidence_mod,
            "synthetic_hypotheses",
            Mock(side_effect=AssertionError("Must not call synthetic_hypotheses for real users")),
        )
        gemini_post = Mock(return_value=httpx.Response(200, json={
            "candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": '{"ranks":[1]}'}]}}],
        }, request=httpx.Request("POST", gemini.ENDPOINT)))
        monkeypatch.setattr(gemini.httpx, "post", gemini_post)

        res_gemini = client.post("/api/ask", json={"branch_id": None, "question": "Why do I get headaches?"})
        assert res_gemini.status_code == 200, res_gemini.text
        body_gemini = res_gemini.json()
        assert body_gemini["hypotheses"]
        cited_gemini = {rid for h in body_gemini["hypotheses"] for c in h["claims"] for rid in c["record_ids"]}
        assert cited_gemini and cited_gemini <= user_ids
        assert "sl_00" not in body_gemini["sent_to_ai"]
        assert "2026-11-18" not in body_gemini["sent_to_ai"]
        sent_gemini = json.loads(json.loads(body_gemini["sent_to_ai"])["contents"][0]["parts"][0]["text"])
        assert "demo" not in json.dumps(sent_gemini).lower()

        # Reading question on Gemini path stays local and cites user's Dec 2026 sleep records.
        reading = client.post("/api/ask", json={"branch_id": None, "question": "How much did I sleep last week?"})
        assert reading.status_code == 200, reading.text
        reading_body = reading.json()
        assert reading_body["hypotheses"]
        reading_ids = set(reading_body["hypotheses"][0]["claims"][0]["record_ids"])
        assert reading_ids and reading_ids <= user_ids
        assert "2026-12-" in reading_body["hypotheses"][0]["claims"][0]["text"]
        assert "demo" not in reading_body["hypotheses"][0]["claims"][0]["text"].lower()


def test_weekly_report_returns_cited_lines_when_audio_unavailable(browser, monkeypatch):
    # Missing API key -> HTTP 200 with 5 cited lines and audio_url=None.
    monkeypatch.setenv("ELEVENLABS_API_KEY", "")
    monkeypatch.setenv("ELEVENLABS_VOICE_ID", "uncached-missing-key-voice")
    missing = browser.get("/api/report/weekly")
    assert missing.status_code == 200, missing.text
    body = missing.json()
    assert len(body["lines"]) == 5
    assert all(line["record_ids"] for line in body["lines"])
    assert body["audio_url"] is None
    assert "ELEVENLABS_API_KEY" in body["audio_error"]

    # Out-of-credits (402) from ElevenLabs -> HTTP 200 with 5 cited lines and audio_url=None.
    monkeypatch.setenv("ELEVENLABS_API_KEY", "mock-key")
    monkeypatch.setenv("ELEVENLABS_VOICE_ID", weekly.DEFAULT_VOICE_ID)
    monkeypatch.setattr(
        weekly.httpx,
        "post",
        Mock(return_value=httpx.Response(
            402,
            json={"detail": {"status": "quota_exceeded", "message": "Secret provider message"}},
            request=httpx.Request("POST", "https://api.elevenlabs.io/v1/text-to-speech"),
        )),
    )
    out_of_credits = browser.get("/api/report/weekly")
    assert out_of_credits.status_code == 200, out_of_credits.text
    err_body = out_of_credits.json()
    assert len(err_body["lines"]) == 5
    assert err_body["audio_url"] is None
    assert "out of credits" in err_body["audio_error"]
    assert "Secret provider message" not in err_body["audio_error"]
