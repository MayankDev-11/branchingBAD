# Lets `python -m pytest` run from inside backend/ as well as from the repo root.
# Because backend/ is a package, pytest puts its parent (the repo root) on
# sys.path when it loads this file, so `from backend.main import app` resolves.

import os
import tempfile

import pytest

from uuid import uuid4
from contextlib import closing

from dotenv import load_dotenv
from psycopg2 import sql
from backend.data import db

load_dotenv()
if not os.getenv("ROOTTRACE_TEST_DATABASE_URL"):
    raise RuntimeError("Configure ROOTTRACE_TEST_DATABASE_URL for the PostgreSQL tests.")
os.environ["ROOTTRACE_DATABASE_URL"] = os.environ["ROOTTRACE_TEST_DATABASE_URL"]
_TEST_PREFIX = "test_" + uuid4().hex[:10] + "_"
os.environ["ROOTTRACE_SCHEMA_PREFIX"] = _TEST_PREFIX
os.environ["ROOTTRACE_TOKEN_KEY_FILE"] = os.path.join(tempfile.mkdtemp(), "token.key")


@pytest.fixture(autouse=True)
def isolated_stores(request, monkeypatch):
    # Some modules sign their clients in during collection. Keep their auth store
    # shared, except for the auth suite which tests registration from scratch.
    original = db.schema_name
    suffix = uuid4().hex[:6]
    def test_name(store):
        name = original(store)
        if store == "demo" or (store == "auth" and request.module.__name__.split(".")[-1] not in {"test_auth", "test_legacy_migration"}):
            return name
        return name + "_" + suffix
    monkeypatch.setattr(db, "schema_name", test_name)


def pytest_sessionfinish(session, exitstatus):
    with closing(db.connect()) as conn, conn:
        rows = conn.execute("SELECT nspname FROM pg_namespace WHERE starts_with(nspname, %s)", (_TEST_PREFIX,))
        for (name,) in rows:
            conn.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(name)))


@pytest.fixture
def fresh_store():
    """For tests that move the demo clock or write to the database: start and end from a clean demo."""
    from backend.data.store import store

    store.reset()
    yield store
    store.reset()


@pytest.fixture(scope="module")
def _seeded_conn():
    """A freshly generated demo database in a session-private PostgreSQL temp schema, as of the demo clock start."""
    from backend.data import generate_demo
    from backend.data.db import connect

    conn = connect()
    generate_demo.build(conn)
    conn.commit()
    yield conn
    conn.close()


@pytest.fixture
def demo_conn(_seeded_conn):
    try:
        yield _seeded_conn
    finally:
        _seeded_conn.rollback()
