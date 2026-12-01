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

@contextmanager
def get_connection() -> Iterator[Connection]:
    conn = connect("auth")
    try:
        initialize(conn, "users", SCHEMA)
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
