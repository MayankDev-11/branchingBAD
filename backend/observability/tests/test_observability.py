"""Tests for the conflict-safe real-time observability engine (SSE + Prometheus /metrics)."""

from __future__ import annotations

import asyncio
import hashlib
import json
from uuid import uuid4
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from backend.auth import google_oauth
from backend.main import app
from backend.observability import TelemetryStore
from backend.observability.router import stream_observability
from backend.observability.telemetry import parse_device_label


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("ENV", "development")
    # Tests must not depend on the developer's real .env access settings.
    # Empty (not deleted): load_dotenv() never overrides a variable that exists.
    monkeypatch.setenv("ROOTTRACE_OBSERVABILITY_TOKEN", "")
    monkeypatch.setenv("ROOTTRACE_ADMIN_EMAILS", "")
    with TestClient(app) as test_client:
        resp = test_client.post("/api/observability/reset")
        assert resp.status_code == 200
        assert resp.json() == {"ok": True}
        yield test_client


def test_reset_clears_all_counters(client: TestClient):
    client.get("/health")
    before = client.get("/api/observability/summary").json()
    assert before["requests_window"] >= 1

    reset_resp = client.post("/api/observability/reset")
    assert reset_resp.status_code == 200
    assert reset_resp.json() == {"ok": True}

    summary = client.get("/api/observability/summary").json()
    assert summary["requests_window"] == 0
    assert summary["requests_total"] == 0
    assert summary["errors_window"] == 0
    assert summary["errors_total"] == 0
    assert summary["active_devices"] == 0
    assert summary["active_users"] == 0
    assert summary["active_sessions"] == []
    assert summary["endpoints"] == []
    assert summary["recent_events"] == []
    assert summary["recent_errors"] == []
    assert len(summary["timeline"]) == 30
    assert "db_health" in summary
    assert summary["db_health"]["status"] in {"ok", "error"}


def test_five_real_requests_accuracy(client: TestClient):
    r1 = client.get("/health")
    assert r1.status_code == 200

    r2 = client.post("/api/auth/demo")
    assert r2.status_code == 200

    r3 = client.get("/api/graph")
    assert r3.status_code == 200

    r4 = client.get("/api/insights")
    assert r4.status_code == 200

    r5 = client.get("/api/branches/nonexistent-judge-check")
    assert r5.status_code == 404

    summary = client.get("/api/observability/summary").json()
    assert summary["requests_window"] == 5
    assert summary["requests_total"] == 5
    assert summary["rpm_current"] == 5
    assert summary["errors_window"] == 1
    assert summary["errors_total"] == 1
    assert summary["errors_4xx"] == 1
    assert summary["errors_5xx"] == 0
    assert summary["errors_last_min"] == 1
    assert summary["error_rate_pct"] == 20.0
    assert summary["avg_latency_ms"] > 0
    assert summary["p50_latency_ms"] > 0
    assert summary["p95_latency_ms"] > 0
    assert summary["p99_latency_ms"] > 0
    assert summary["max_latency_ms"] >= summary["p95_latency_ms"]
    assert summary["active_devices"] >= 1
    assert summary["active_users"] >= 1

    # Verify parameterized FastAPI route template capture for /api/branches/{branch_id}
    routes = {ep["route"] for ep in summary["endpoints"]}
    assert "/api/branches/{branch_id}" in routes
    assert "/health" in routes
    assert "/api/graph" in routes
    assert "/api/insights" in routes

    # Verify recent_errors contains the 404 event with exact keys
    assert len(summary["recent_errors"]) == 1
    err_ev = summary["recent_errors"][0]
    assert err_ev["status_code"] == 404
    assert err_ev["is_error"] is True
    assert err_ev["error_class"] == "4xx"
    assert err_ev["route"] == "/api/branches/{branch_id}"
    assert err_ev["path"] == "/api/branches/{branch_id}"

    # Rightmost timeline bucket includes brand-new requests immediately
    assert sum(b["total"] for b in summary["timeline"]) == 5
    assert summary["timeline"][-1]["total"] >= 1


def test_no_self_observation_pollution(client: TestClient):
    client.get("/health")
    baseline = client.get("/api/observability/summary").json()["requests_window"]
    assert baseline == 1

    # Repeated summary, /metrics, and OPTIONS requests must NOT pollute counters
    for _ in range(5):
        assert client.get("/api/observability/summary").status_code == 200
        assert client.get("/metrics").status_code == 200
    client.options("/api/graph")

    after = client.get("/api/observability/summary").json()["requests_window"]
    assert after == baseline


def test_distinct_device_headers_counted(client: TestClient):
    r1 = client.get("/health", headers={"X-RootTrace-Device-Id": "laptop_judge_01"})
    r2 = client.get("/health", headers={"X-RootTrace-Device-Id": "phone_judge_02"})
    assert r1.status_code == 200
    assert r2.status_code == 200

    summary = client.get("/api/observability/summary").json()
    assert summary["active_devices"] == 2
    device_ids = {s["device_id"] for s in summary["active_sessions"]}
    assert device_ids == {
        "dev_" + hashlib.sha256(label.encode()).hexdigest()[:8]
        for label in ("laptop_judge_01", "phone_judge_02")
    }


def test_prometheus_metrics_format(client: TestClient):
    client.get("/health")
    client.get("/api/branches/nonexistent-judge-check")

    resp = client.get("/metrics")
    assert resp.status_code == 200
    assert "text/plain" in resp.headers.get("content-type", "")
    assert resp.headers["cache-control"] == "no-store"
    body = resp.text

    assert "# HELP roottrace_http_requests_total" in body
    assert "# TYPE roottrace_http_requests_total counter" in body
    assert 'roottrace_http_requests_total{method="GET",route="/health",status_class="2xx"} 1' in body
    assert "roottrace_http_requests_errors_total" in body
    assert "roottrace_http_request_duration_ms_bucket" in body
    assert 'roottrace_http_request_duration_ms_bucket{le="+Inf"}' in body
    assert "roottrace_http_request_duration_ms_sum" in body
    assert "roottrace_http_request_duration_ms_count" in body
    assert "roottrace_http_rpm_current" in body
    assert "roottrace_http_latency_avg_ms" in body
    assert "roottrace_http_latency_p95_ms" in body
    assert "roottrace_active_users" in body
    assert "roottrace_active_devices" in body
    assert "roottrace_uptime_seconds" in body


def test_zero_pii_session_cookie_never_leaks(client: TestClient):
    raw_secret_token = "super_secret_session_cookie_value_987654321"
    client.cookies.set("roottrace_session", raw_secret_token)
    resp = client.get(
        "/health",
        headers={"X-RootTrace-Device-Id": "privacy_check_dev"},
    )
    assert resp.status_code == 200

    summary_resp = client.get("/api/observability/summary")
    assert summary_resp.status_code == 200
    assert raw_secret_token not in summary_resp.text

    summary = summary_resp.json()
    assert len(summary["recent_events"]) == 1
    ev = summary["recent_events"][0]
    assert ev["client_type"] == "authenticated"
    assert ev["user_hash"].startswith("usr_")
    assert len(ev["user_hash"]) == len("usr_") + 8
    assert raw_secret_token not in ev["user_hash"]


def test_sse_stream_initial_snapshot_and_headers(client: TestClient):
    client.get("/health", headers={"X-RootTrace-Secret": "webhook-secret-never-logged"})

    async def read_initial_frame():
        response = await stream_observability(Request({"type": "http"}))
        assert response.status_code == 200
        assert "text/event-stream" in response.headers["content-type"]
        assert response.headers["cache-control"] == "no-store"
        try:
            return await asyncio.wait_for(anext(response.body_iterator), timeout=15)
        finally:
            await response.body_iterator.aclose()

    frame = asyncio.run(read_initial_frame())
    assert frame.startswith("event: snapshot\ndata: ")
    payload = json.loads(frame.split("\ndata: ", 1)[1])
    assert payload["requests_window"] == 1
    assert payload["recent_events"][0]["client_type"] == "automation"
    assert payload["recent_events"][0]["user_hash"] == "bot_n8n"
    assert "webhook-secret-never-logged" not in frame

    # Stream endpoint itself must not pollute request count
    after = client.get("/api/observability/summary").json()
    assert after["requests_window"] == 1


def test_parse_device_label_and_exact_percentiles():
    assert (
        parse_device_label(
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"
        )
        == "Chrome · Linux · Desktop"
    )
    assert (
        parse_device_label(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"
        )
        == "Safari · iOS · Mobile"
    )
    assert (
        parse_device_label(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0"
        )
        == "Edge · Windows · Desktop"
    )
    assert (
        parse_device_label(
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0"
        )
        == "Firefox · macOS · Desktop"
    )
    assert parse_device_label("curl/8.4.0") == "curl / API Client"
    assert parse_device_label("n8n-webhook/1.0") == "n8n / Automation"
    assert parse_device_label("") == "Browser · Unknown"

    store = TelemetryStore()
    for val in [10.0, 20.0, 30.0, 40.0, 100.0]:
        store.record(
            method="GET",
            route="/api/test",
            status_code=200,
            duration_ms=val,
            user_hash="usr_12345678",
            device_id="dev_12345678",
            device_label="Chrome · Linux · Desktop",
            client_type="authenticated",
        )
    snap = store.snapshot(15)
    assert snap["avg_latency_ms"] == 40.0
    assert snap["p50_latency_ms"] == 30.0
    assert snap["p95_latency_ms"] == 100.0
    assert snap["p99_latency_ms"] == 100.0
    assert snap["max_latency_ms"] == 100.0
    assert snap["recent_events"][0]["path"] == "/api/test"


def test_unmatched_requests_do_not_create_raw_path_labels(client: TestClient):
    for path in ("/example-path-a", "/example-path-b"):
        assert client.get(path + "?example=hidden").status_code == 404

    summary = client.get("/api/observability/summary")
    assert "example-path" not in summary.text
    assert "example=hidden" not in summary.text
    assert {event["path"] for event in summary.json()["recent_events"]} == {"<unmatched>"}
    assert 'route="<unmatched>"' in client.get("/metrics").text


# ---- access control ----------------------------------------------------------

PROXIED = {"X-Forwarded-For": "203.0.113.9"}


def test_hosted_request_without_credentials_is_refused(client: TestClient, monkeypatch):
    monkeypatch.setenv("ROOTTRACE_OBSERVABILITY_TOKEN", "")
    monkeypatch.setenv("ROOTTRACE_ADMIN_EMAILS", "")
    for method, path in [
        ("get", "/api/observability/summary"),
        ("get", "/api/observability/stream"),
        ("get", "/metrics"),
        ("post", "/api/observability/reset"),
    ]:
        resp = getattr(client, method)(path, headers=PROXIED)
        assert resp.status_code == 401, path

    monkeypatch.setenv("ENV", "production")
    assert client.post("/api/observability/reset").status_code == 401
    assert client.get("/metrics").status_code == 401


def test_token_grants_access_and_wrong_token_does_not(client: TestClient, monkeypatch):
    monkeypatch.setenv("ROOTTRACE_OBSERVABILITY_TOKEN", "s3cret-token")
    ok = client.get("/metrics", headers={**PROXIED, "Authorization": "Bearer s3cret-token"})
    assert ok.status_code == 200
    ok2 = client.get("/metrics", headers={**PROXIED, "X-Observability-Token": "s3cret-token"})
    assert ok2.status_code == 200
    bad = client.get("/metrics", headers={**PROXIED, "Authorization": "Bearer nope"})
    assert bad.status_code == 403
    # Once a token is configured, plain local access no longer works either.
    assert client.get("/metrics").status_code == 401


def test_signed_in_non_admin_is_forbidden(client: TestClient, monkeypatch):
    monkeypatch.setenv("ROOTTRACE_OBSERVABILITY_TOKEN", "")
    monkeypatch.setenv("ROOTTRACE_ADMIN_EMAILS", "boss@example.com")
    assert client.post("/api/auth/demo").status_code == 200
    resp = client.get("/api/observability/summary")
    assert resp.status_code == 403
    assert client.post("/api/observability/reset").status_code == 403


def test_allowlisted_account_can_use_both_signin_methods(client: TestClient, monkeypatch):
    email = f"ops-{uuid4().hex}@example.com"
    credentials = {"email": email, "password": "Example-only-1234"}
    registration = {"full_name": "Observability Operator", **credentials}
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("ROOTTRACE_ADMIN_EMAILS", email.upper())
    monkeypatch.setenv("ROOTTRACE_COOKIE_SECURE", "false")
    assert client.post("/api/auth/register", json=registration).status_code == 201
    assert client.get("/api/observability/summary", headers=PROXIED).status_code == 403
    assert client.post("/api/auth/password", json={"password": "New-Example-5678"}).status_code == 403

    monkeypatch.setenv("GOOGLE_AUTH_CLIENT_ID", "test-client")
    monkeypatch.setenv("GOOGLE_AUTH_CLIENT_SECRET", "test-secret")
    monkeypatch.setattr(google_oauth.httpx, "post", lambda *a, **kw: httpx.Response(
        200, json={"access_token": "test-token"},
    ))
    monkeypatch.setattr(google_oauth.httpx, "get", lambda *a, **kw: httpx.Response(
        200, json={"email": email, "email_verified": True},
    ))
    auth_url = client.get("/api/auth/google/start?mode=link").json()["auth_url"]
    state = parse_qs(urlparse(auth_url).query)["state"][0]
    callback = client.get("/api/auth/google/callback", params={"code": "test", "state": state}, follow_redirects=False)
    assert callback.status_code == 302
    assert client.get("/api/observability/summary", headers=PROXIED).status_code == 200
    assert client.post("/api/observability/reset", headers=PROXIED).status_code == 200
    assert client.post("/api/auth/password", json={"password": "New-Example-5678"}).status_code == 204
    assert client.post("/api/auth/logout").status_code == 204
    assert client.post("/api/auth/login", json=credentials).status_code == 401
    assert client.post("/api/auth/login", json={**credentials, "password": "New-Example-5678"}).status_code == 200
    assert client.get("/api/observability/summary", headers=PROXIED).status_code == 200
