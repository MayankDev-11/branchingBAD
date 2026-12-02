from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterator

from backend.data.db import Connection, connect, initialize

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    data_source TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
"""

METHODS_SCHEMA = """
CREATE TABLE IF NOT EXISTS account_signin_methods (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    google_linked BOOLEAN NOT NULL DEFAULT FALSE,
    password_verified BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO account_signin_methods (user_id, google_linked)
SELECT DISTINCT user_id, TRUE FROM sessions WHERE starts_with(session_id, 'google.')
ON CONFLICT (user_id) DO NOTHING;
"""

@contextmanager
def get_connection() -> Iterator[Connection]:
    conn = connect("auth")
    try:
        initialize(conn, "users", SCHEMA)
        initialize(conn, "account_signin_methods", METHODS_SCHEMA)
        with conn:
            yield conn
    finally:
        conn.close()


def init_auth_db() -> None:
    """Create the users and sessions tables if they are missing; never touches other tables."""
    with get_connection():
        pass


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()
