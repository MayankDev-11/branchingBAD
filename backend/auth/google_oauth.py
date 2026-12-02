"""Google Sign-In OAuth 2.0 (Authorization Code + PKCE) for RootTrace accounts.

Endpoints (mounted under /api/auth by backend/auth/router.py):
  GET /api/auth/google/status    -> {"configured": bool}
  GET /api/auth/google/start     -> {"auth_url": "https://accounts.google.com/o/oauth2/v2/auth?..."}
  GET /api/auth/google/callback  -> exchanges code, signs in or creates user, sets HttpOnly session cookie, 302 redirects

Never alters existing email/password/demo auth routes, users/sessions schema, or per-user isolation.
"""

from __future__ import annotations

import base64
import hashlib
import os
import secrets
import time
import uuid
from typing import Optional
from urllib.parse import urlencode

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Cookie, HTTPException, Response, status
from fastapi.responses import RedirectResponse

from backend.data.db import initialize

from .database import get_connection, utc_now_iso
from .dependencies import SESSION_COOKIE_NAME, get_current_user
from .security import GOOGLE_VERIFIED_SESSION_PREFIX, hash_password, normalize_email, validate_email

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
GOOGLE_SCOPES = "openid email profile"

DEFAULT_REDIRECT_URI = "http://localhost:5173/api/auth/google/callback"
DEFAULT_FRONTEND_URL = "http://localhost:5173"
STATE_TTL_SECONDS = 600  # 10 minutes
HTTP_TIMEOUT_SECONDS = 15.0

GOOGLE_AUTH_STATE_SCHEMA = """
CREATE TABLE IF NOT EXISTS google_auth_states (
    state TEXT PRIMARY KEY,
    verifier TEXT NOT NULL,
    mode TEXT NOT NULL,
    data_source TEXT,
    created_at DOUBLE PRECISION NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_google_auth_states_created_at ON google_auth_states(created_at);
CREATE TABLE IF NOT EXISTS google_auth_link_requests (
    state TEXT PRIMARY KEY REFERENCES google_auth_states(state) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
"""

router = APIRouter(prefix="/google", tags=["auth"])


def _settings() -> dict[str, str]:
    load_dotenv()
    client_id = (
        os.environ.get("GOOGLE_AUTH_CLIENT_ID", "").strip()
        or os.environ.get("GOOGLE_HEALTH_CLIENT_ID", "").strip()
    )
    client_secret = (
        os.environ.get("GOOGLE_AUTH_CLIENT_SECRET", "").strip()
        or os.environ.get("GOOGLE_HEALTH_CLIENT_SECRET", "").strip()
    )
    redirect_uri = (
        os.environ.get("GOOGLE_AUTH_REDIRECT_URI", "").strip()
        or DEFAULT_REDIRECT_URI
    )
    frontend_url = (
        os.environ.get("FRONTEND_URL", "").strip().rstrip("/")
        or DEFAULT_FRONTEND_URL
    )
    return {
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri,
        "frontend_url": frontend_url,
    }


def is_configured() -> bool:
    s = _settings()
    return bool(s["client_id"] and s["client_secret"])


def _ensure_state_table(conn) -> None:
    initialize(conn, "google_auth_link_requests", GOOGLE_AUTH_STATE_SCHEMA)


def _pkce_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _auth_error_redirect(frontend_url: str, error_code: str, mode: str = "signin") -> RedirectResponse:
    from .router import _set_no_store

    if mode == "link":
        url = f"{frontend_url}/dashboard?{urlencode({'account_google': error_code})}"
    else:
        safe_mode = "signup" if mode == "signup" else "signin"
        url = f"{frontend_url}/auth?{urlencode({'mode': safe_mode, 'auth_error': error_code})}"
    resp = RedirectResponse(url=url, status_code=status.HTTP_302_FOUND)
    _set_no_store(resp)
    return resp


@router.get("/status")
def google_auth_status(response: Response) -> dict[str, bool]:
    from .router import _set_no_store

    _set_no_store(response)
    return {"configured": is_configured()}


@router.get("/start")
def google_auth_start(
    response: Response,
    mode: str = "signin",
    data_source: Optional[str] = None,
    roottrace_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict[str, str]:
    from .router import _set_no_store

    _set_no_store(response)
    s = _settings()
    if not (s["client_id"] and s["client_secret"]):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Google Sign-In is not configured yet. "
                "Add GOOGLE_AUTH_CLIENT_ID and GOOGLE_AUTH_CLIENT_SECRET to .env."
            ),
        )

    safe_mode = mode if mode in {"signup", "link"} else "signin"
    cleaned_source = data_source.strip()[:80] if data_source and data_source.strip() else None
    link_user = None
    if safe_mode == "link":
        link_user = get_current_user(roottrace_session)
        if link_user.is_demo or roottrace_session.startswith(GOOGLE_VERIFIED_SESSION_PREFIX):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Link Google from an email and password session.")

    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = _pkce_challenge(verifier)
    now = time.time()

    with get_connection() as conn:
        _ensure_state_table(conn)
        conn.execute(
            "DELETE FROM google_auth_states WHERE created_at < %s",
            (now - STATE_TTL_SECONDS,),
        )
        conn.execute(
            """
            INSERT INTO google_auth_states (state, verifier, mode, data_source, created_at)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (state, verifier, safe_mode, cleaned_source, now),
        )
        if link_user is not None:
            conn.execute(
                "INSERT INTO google_auth_link_requests (state, user_id) VALUES (%s, %s)", (state, link_user.id)
            )

    auth_url = f"{GOOGLE_AUTH_URL}?{urlencode({
        'client_id': s['client_id'],
        'redirect_uri': s['redirect_uri'],
        'response_type': 'code',
        'scope': GOOGLE_SCOPES,
        'state': state,
        'code_challenge': challenge,
        'code_challenge_method': 'S256',
        'prompt': 'select_account',
    })}"
    return {"auth_url": auth_url}


@router.get("/callback")
def google_auth_callback(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
    roottrace_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> RedirectResponse:
    from .router import _issue_session_cookie, _set_no_store

    s = _settings()
    frontend_url = s["frontend_url"]

    if error:
        fallback_mode = "signin"
        if state:
            with get_connection() as conn:
                _ensure_state_table(conn)
                row = conn.execute(
                    "DELETE FROM google_auth_states WHERE state = %s RETURNING mode",
                    (state,),
                ).fetchone()
                if row and row["mode"] in {"signin", "signup", "link"}:
                    fallback_mode = row["mode"]
        return _auth_error_redirect(frontend_url, "cancelled", fallback_mode)

    if not (s["client_id"] and s["client_secret"]):
        return _auth_error_redirect(frontend_url, "not_configured")

    if not state or not code:
        return _auth_error_redirect(frontend_url, "expired")

    now = time.time()
    with get_connection() as conn:
        _ensure_state_table(conn)
        conn.execute(
            "DELETE FROM google_auth_states WHERE created_at < %s",
            (now - STATE_TTL_SECONDS,),
        )
        link_row = conn.execute("SELECT user_id FROM google_auth_link_requests WHERE state = %s", (state,)).fetchone()
        state_row = conn.execute(
            """
            DELETE FROM google_auth_states
            WHERE state = %s
            RETURNING state, verifier, mode, data_source, created_at
            """,
            (state,),
        ).fetchone()

    if state_row is None or (now - float(state_row["created_at"])) > STATE_TTL_SECONDS:
        return _auth_error_redirect(frontend_url, "expired")

    mode = state_row["mode"] if state_row["mode"] in {"signin", "signup", "link"} else "signin"
    data_source = state_row["data_source"]
    link_user = None
    if mode == "link":
        try:
            link_user = get_current_user(roottrace_session)
        except HTTPException:
            return _auth_error_redirect(frontend_url, "expired", mode)
        if (
            link_row is None or link_user.id != link_row["user_id"] or link_user.is_demo
            or roottrace_session.startswith(GOOGLE_VERIFIED_SESSION_PREFIX)
        ):
            return _auth_error_redirect(frontend_url, "expired", mode)

    try:
        token_resp = httpx.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": s["client_id"],
                "client_secret": s["client_secret"],
                "redirect_uri": s["redirect_uri"],
                "grant_type": "authorization_code",
                "code_verifier": state_row["verifier"],
            },
            headers={"Accept": "application/json"},
            timeout=HTTP_TIMEOUT_SECONDS,
        )
    except httpx.HTTPError:
        return _auth_error_redirect(frontend_url, "exchange_failed", mode)

    if token_resp.status_code != 200:
        return _auth_error_redirect(frontend_url, "exchange_failed", mode)

    try:
        token_data = token_resp.json()
    except ValueError:
        return _auth_error_redirect(frontend_url, "exchange_failed", mode)

    access_token = token_data.get("access_token")
    if not isinstance(access_token, str) or not access_token:
        return _auth_error_redirect(frontend_url, "exchange_failed", mode)

    try:
        userinfo_resp = httpx.get(
            GOOGLE_USERINFO_URL,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/json",
            },
            timeout=HTTP_TIMEOUT_SECONDS,
        )
    except httpx.HTTPError:
        return _auth_error_redirect(frontend_url, "userinfo_failed", mode)

    if userinfo_resp.status_code != 200:
        return _auth_error_redirect(frontend_url, "userinfo_failed", mode)

    try:
        userinfo = userinfo_resp.json()
    except ValueError:
        return _auth_error_redirect(frontend_url, "userinfo_failed", mode)

    raw_email = userinfo.get("email")
    email_verified = userinfo.get("email_verified")
    if not isinstance(raw_email, str) or not raw_email.strip() or email_verified is not True:
        return _auth_error_redirect(frontend_url, "unverified", mode)

    email = normalize_email(raw_email)
    if not validate_email(email):
        return _auth_error_redirect(frontend_url, "unverified", mode)
    if link_user is not None and email != link_user.email:
        return _auth_error_redirect(frontend_url, "email_mismatch", mode)

    raw_name = userinfo.get("name")
    full_name = (
        raw_name.strip()[:120]
        if isinstance(raw_name, str) and raw_name.strip()
        else email.split("@", 1)[0][:120]
    )

    is_new_user = False
    with get_connection() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (email,))
        existing = conn.execute(
            """
            SELECT u.id, u.is_demo, m.google_linked
            FROM users u LEFT JOIN account_signin_methods m ON m.user_id = u.id
            WHERE u.email = %s FOR UPDATE OF u
            """,
            (email,),
        ).fetchone()
        if existing is not None:
            user_id = existing["id"]
            if existing["is_demo"] or (link_user is not None and user_id != link_user.id):
                return _auth_error_redirect(frontend_url, "email_mismatch", mode)
            if link_user is None and not existing["google_linked"]:
                return _auth_error_redirect(frontend_url, "link_required", mode)
        else:
            if link_user is not None:
                return _auth_error_redirect(frontend_url, "expired", mode)
            is_new_user = True
            user_id = str(uuid.uuid4())
            pw_hash = hash_password(secrets.token_urlsafe(32))
            conn.execute(
                """
                INSERT INTO users (id, full_name, email, password_hash, data_source, is_demo, created_at)
                VALUES (%s, %s, %s, %s, %s, 0, %s)
                """,
                (user_id, full_name, email, pw_hash, data_source, utc_now_iso()),
            )
        conn.execute(
            """
            INSERT INTO account_signin_methods (user_id, google_linked, password_verified)
            VALUES (%s, TRUE, %s) ON CONFLICT (user_id) DO UPDATE
            SET google_linked = TRUE,
                password_verified = account_signin_methods.password_verified OR EXCLUDED.password_verified
            """,
            (user_id, link_user is not None),
        )

    destination = f"{frontend_url}/dashboard"
    if is_new_user:
        destination += "?onboarding=1"
    elif link_user is not None:
        destination += "?account_google=linked"
    redirect = RedirectResponse(url=destination, status_code=status.HTTP_302_FOUND)
    _set_no_store(redirect)
    _issue_session_cookie(redirect, user_id, prefix=GOOGLE_VERIFIED_SESSION_PREFIX)
    return redirect
