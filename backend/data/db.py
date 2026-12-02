"""PostgreSQL connections. Each store has its own schema in the same database."""
import hashlib
import json
import os
import re
from pathlib import Path

import psycopg2
from dotenv import load_dotenv
from psycopg2 import sql
from psycopg2.extensions import connection
from psycopg2.extras import DictCursor

SCHEMA_PATH = Path(__file__).with_name("schema.sql")


class Connection(connection):
    def execute(self, statement, params=None):
        cursor = self.cursor()
        cursor.execute(statement, params)
        return cursor

    def executemany(self, statement, rows):
        cursor = self.cursor()
        cursor.executemany(statement, rows)
        return cursor


def account_store(source: str, user_id: str) -> str:
    digest = hashlib.sha256(user_id.encode()).hexdigest()[:32]
    return f"{source}_{digest}"


def user_health_store(user_id: str) -> str:
    """One unified health schema per user (Apple Health, Google Health, manual logs)."""
    return account_store("user", user_id)


def schema_name(store: str) -> str:
    name = os.environ.get("ROOTTRACE_SCHEMA_PREFIX", "rt_") + store
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,62}", name):
        raise ValueError("Invalid RootTrace schema name")
    return name


def _resolve_dsn() -> str:
    """Resolve PostgreSQL DSN, preferring direct (unpooled) Neon connections for SET search_path & advisory locks."""
    load_dotenv()
    dsn = (
        os.environ.get("ROOTTRACE_DATABASE_URL", "").strip()
        or os.environ.get("DATABASE_URL_UNPOOLED", "").strip()
        or os.environ.get("DATABASE_URL", "").strip()
    )
    if not dsn:
        raise RuntimeError(
            "Configure ROOTTRACE_DATABASE_URL (or Neon DATABASE_URL_UNPOOLED / DATABASE_URL) for PostgreSQL."
        )
    # Neon pooled (-pooler) endpoints use transaction pooling, which resets session search_path & temp tables.
    # Automatically use the direct Neon endpoint when a -pooler Neon URL is passed without an unpooled override.
    if "-pooler." in dsn and ".neon.tech" in dsn:
        dsn = dsn.replace("-pooler.", ".", 1)
    return dsn


def connect(store: str | None = None) -> Connection:
    """With no store, use a session-private PostgreSQL temporary schema."""
    dsn = _resolve_dsn()
    conn = psycopg2.connect(
        dsn,
        connection_factory=Connection,
        cursor_factory=DictCursor,
        connect_timeout=15,
        keepalives=1,
        keepalives_idle=30,
        keepalives_interval=10,
        keepalives_count=5,
        application_name="roottrace",
    )
    try:
        if store is None:
            conn.execute("CREATE TEMP TABLE rt_session_marker (id integer) ON COMMIT DROP")
            conn.execute("SET search_path TO pg_temp")
        else:
            name = schema_name(store)
            if not conn.execute("SELECT to_regnamespace(%s)", (name,)).fetchone()[0]:
                conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (name,))
                conn.execute(sql.SQL("CREATE SCHEMA IF NOT EXISTS {}").format(sql.Identifier(name)))
            conn.execute(sql.SQL("SET search_path TO {}").format(sql.Identifier(name)))
        conn.commit()
        return conn
    except BaseException:
        conn.close()
        raise


def _table_exists(conn: Connection, table: str) -> bool:
    """Check pg_class directly in current_schema() to avoid search_path/regclass cache races."""
    return conn.execute(
        "SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
        "WHERE n.nspname = current_schema() AND c.relname = %s",
        (table,),
    ).fetchone() is not None


def initialize(conn, table, ddl):
    """Serialize first-use DDL across workers within the calling transaction."""
    if not _table_exists(conn, table):
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(current_schema()))")
        if not _table_exists(conn, table):
            # Temporary schemas require an explicit qualifier when resolving functions.
            namespace = conn.execute("SELECT current_schema()").fetchone()[0]
            ddl = ddl.replace("{schema}", sql.Identifier(namespace).as_string(conn))
            conn.execute(ddl)


def init_schema(conn: Connection) -> None:
    initialize(conn, "observations", SCHEMA_PATH.read_text(encoding="utf-8"))


def loads(value: str | None, default=None):
    return json.loads(value) if value else default


def dumps(value) -> str:
    return json.dumps(value, separators=(",", ":"))
