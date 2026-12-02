"""Access control for the observability endpoints.

Telemetry is operator data (every user's hashed id, device and route traffic),
so it is never public. A request is allowed when any of these holds:

1. It carries ``Authorization: Bearer <token>`` or ``X-Observability-Token``
   equal to ``ROOTTRACE_OBSERVABILITY_TOKEN`` (for Prometheus or scripts).
2. It has a valid sign-in session whose email is listed in
   ``ROOTTRACE_ADMIN_EMAILS`` (comma separated, case-insensitive).
3. ENV is development, neither variable is set, and the request comes from
   loopback without proxy headers. Production always requires credentials.
"""

from __future__ import annotations

import hmac
import os

from fastapi import HTTPException, Request, status

from backend.auth.dependencies import SESSION_COOKIE_NAME, get_current_user

_LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost", "testclient"}
_PROXY_HEADERS = ("x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "forwarded")


def _admin_emails() -> set[str]:
    raw = os.getenv("ROOTTRACE_ADMIN_EMAILS", "")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def _presented_token(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return request.headers.get("x-observability-token", "").strip()


def _is_local_request(request: Request) -> bool:
    if any(request.headers.get(h) for h in _PROXY_HEADERS):
        return False
    host = request.client.host if request.client else ""
    return host in _LOOPBACK_HOSTS


def require_observability_access(request: Request) -> None:
    token = os.getenv("ROOTTRACE_OBSERVABILITY_TOKEN", "").strip()
    presented = _presented_token(request)
    if token and presented and hmac.compare_digest(presented.encode(), token.encode()):
        return

    admins = _admin_emails()
    if request.cookies.get(SESSION_COOKIE_NAME):
        try:
            user = get_current_user(request.cookies.get(SESSION_COOKIE_NAME))
        except HTTPException:
            user = None
        if user is not None and user.email.lower() in admins:
            return

    development = os.getenv("ENV", "development").strip().lower() == "development"
    if development and not token and not admins and _is_local_request(request):
        return

    if request.cookies.get(SESSION_COOKIE_NAME) or presented:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Observability access denied.")
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentication required.")
