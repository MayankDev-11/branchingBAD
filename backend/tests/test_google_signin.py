"""Tests for Google Sign-In OAuth 2.0 + PKCE (without touching core email/password auth)."""

from urllib.parse import parse_qs, urlparse
import uuid

import httpx
from fastapi.testclient import TestClient

from backend.auth import google_oauth
from backend.main import app


def _set_google_env(monkeypatch, configured: bool = True) -> None:
    if configured:
        monkeypatch.setenv("GOOGLE_AUTH_CLIENT_ID", "test-google-client-id")
        monkeypatch.setenv("GOOGLE_AUTH_CLIENT_SECRET", "test-google-client-secret")
        monkeypatch.setenv("GOOGLE_AUTH_REDIRECT_URI", "http://localhost:5173/api/auth/google/callback")
        monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")
    else:
        monkeypatch.setenv("GOOGLE_AUTH_CLIENT_ID", "")
        monkeypatch.setenv("GOOGLE_AUTH_CLIENT_SECRET", "")
        monkeypatch.setenv("GOOGLE_HEALTH_CLIENT_ID", "")
        monkeypatch.setenv("GOOGLE_HEALTH_CLIENT_SECRET", "")


def test_google_status_and_start_unconfigured(monkeypatch):
    monkeypatch.setattr(google_oauth, "load_dotenv", lambda: None)
    _set_google_env(monkeypatch, configured=False)
    with TestClient(app) as client:
        st = client.get("/api/auth/google/status")
        assert st.status_code == 200
        assert st.json() == {"configured": False}

        start = client.get("/api/auth/google/start?mode=signin")
        assert start.status_code == 503
        assert "GOOGLE_AUTH_CLIENT_ID" in start.json()["detail"]


def test_google_signin_new_user_and_existing_user_linking(monkeypatch):
    monkeypatch.setattr(google_oauth, "load_dotenv", lambda: None)
    _set_google_env(monkeypatch, configured=True)
    email = f"guser_{uuid.uuid4().hex[:8]}@example.test"

    def fake_post(url, *, data, headers, timeout):
        assert url == google_oauth.GOOGLE_TOKEN_URL
        assert data["code_verifier"]
        return httpx.Response(200, json={"access_token": "tok_google_123"})

    def fake_get(url, *, headers, timeout):
        assert url == google_oauth.GOOGLE_USERINFO_URL
        assert headers["Authorization"] == "Bearer tok_google_123"
        return httpx.Response(200, json={
            "sub": "112233",
            "email": email,
            "email_verified": True,
            "name": "Google Tester",
        })

    monkeypatch.setattr(google_oauth.httpx, "post", fake_post)
    monkeypatch.setattr(google_oauth.httpx, "get", fake_get)

    with TestClient(app) as client:
        assert client.get("/api/auth/google/status").json() == {"configured": True}

        start = client.get("/api/auth/google/start?mode=signup&data_source=Fitbit")
        assert start.status_code == 200
        auth_url = start.json()["auth_url"]
        qs = parse_qs(urlparse(auth_url).query)
        state = qs["state"][0]
        assert qs["code_challenge_method"] == ["S256"]
        assert "openid" in qs["scope"][0]

        cb = client.get(f"/api/auth/google/callback?code=abc123&state={state}", follow_redirects=False)
        assert cb.status_code == 302
        assert cb.headers["location"].endswith("/dashboard?onboarding=1")

        # Session cookie works seamlessly with /api/auth/me
        me = client.get("/api/auth/me")
        assert me.status_code == 200
        user1 = me.json()["user"]
        assert user1["email"] == email
        assert user1["full_name"] == "Google Tester"
        assert user1["data_source"] == "Fitbit"
        assert user1["is_demo"] is False

        # Reusing the same state fails with expired
        replay = client.get(f"/api/auth/google/callback?code=abc123&state={state}", follow_redirects=False)
        assert replay.status_code == 302
        assert "auth_error=expired" in replay.headers["location"]

        # Second Google sign-in with same email signs into the exact same user (no onboarding=1)
        client.cookies.clear()
        start2 = client.get("/api/auth/google/start?mode=signin")
        state2 = parse_qs(urlparse(start2.json()["auth_url"]).query)["state"][0]
        cb2 = client.get(f"/api/auth/google/callback?code=xyz&state={state2}", follow_redirects=False)
        assert cb2.status_code == 302
        assert cb2.headers["location"].endswith("/dashboard")
        assert client.get("/api/auth/me").json()["user"]["id"] == user1["id"]


def test_google_requires_explicit_link_for_new_password_account(monkeypatch):
    monkeypatch.setattr(google_oauth, "load_dotenv", lambda: None)
    _set_google_env(monkeypatch, configured=True)
    email = f"pwuser_{uuid.uuid4().hex[:8]}@example.test"
    password = "Password123!"

    monkeypatch.setattr(
        google_oauth.httpx,
        "post",
        lambda *a, **kw: httpx.Response(200, json={"access_token": "tok_pw"}),
    )
    monkeypatch.setattr(
        google_oauth.httpx,
        "get",
        lambda *a, **kw: httpx.Response(200, json={"email": email, "email_verified": True, "name": "PW User"}),
    )

    with TestClient(app) as client:
        reg = client.post("/api/auth/register", json={"full_name": "PW User", "email": email, "password": password})
        assert reg.status_code == 201
        orig_id = reg.json()["user"]["id"]
        client.cookies.clear()

        state = parse_qs(urlparse(client.get("/api/auth/google/start").json()["auth_url"]).query)["state"][0]
        cb = client.get(f"/api/auth/google/callback?code=ok&state={state}", follow_redirects=False)
        assert "auth_error=link_required" in cb.headers["location"]
        assert client.get("/api/auth/me").status_code == 401
        assert client.get("/api/auth/google/start?mode=link").status_code == 401

        assert client.post("/api/auth/login", json={"email": email, "password": password}).status_code == 200
        assert client.get("/api/auth/methods").json() == {
            "google_linked": False, "can_set_password": False, "has_password": True,
        }
        state = parse_qs(urlparse(client.get("/api/auth/google/start?mode=link").json()["auth_url"]).query)["state"][0]
        cb = client.get(f"/api/auth/google/callback?code=ok&state={state}", follow_redirects=False)
        assert cb.headers["location"].endswith("/dashboard?account_google=linked")
        assert client.get("/api/auth/me").json()["user"]["id"] == orig_id

        # Original email/password login still works untouched
        client.cookies.clear()
        login = client.post("/api/auth/login", json={"email": email, "password": password})
        assert login.status_code == 200
        assert login.json()["user"]["id"] == orig_id
        client.cookies.clear()
        state = parse_qs(urlparse(client.get("/api/auth/google/start").json()["auth_url"]).query)["state"][0]
        client.get(f"/api/auth/google/callback?code=ok&state={state}", follow_redirects=False)
        assert client.get("/api/auth/me").json()["user"]["id"] == orig_id


def test_google_signin_rejects_unverified_email_and_cancel(monkeypatch):
    monkeypatch.setattr(google_oauth, "load_dotenv", lambda: None)
    _set_google_env(monkeypatch, configured=True)
    monkeypatch.setattr(
        google_oauth.httpx,
        "post",
        lambda *a, **kw: httpx.Response(200, json={"access_token": "tok_unv"}),
    )
    monkeypatch.setattr(
        google_oauth.httpx,
        "get",
        lambda *a, **kw: httpx.Response(200, json={"email": "unv@example.test", "email_verified": False}),
    )

    with TestClient(app) as client:
        state = parse_qs(urlparse(client.get("/api/auth/google/start").json()["auth_url"]).query)["state"][0]
        cb = client.get(f"/api/auth/google/callback?code=ok&state={state}", follow_redirects=False)
        assert cb.status_code == 302
        assert "auth_error=unverified" in cb.headers["location"]

        state_c = parse_qs(urlparse(client.get("/api/auth/google/start").json()["auth_url"]).query)["state"][0]
        cb_c = client.get(f"/api/auth/google/callback?error=access_denied&state={state_c}", follow_redirects=False)
        assert cb_c.status_code == 302
        assert "auth_error=cancelled" in cb_c.headers["location"]
