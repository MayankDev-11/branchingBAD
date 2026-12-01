"""Persist account-owned resolution notes in the workspace PostgreSQL database."""

import json
from backend.data.db import Connection

from backend.ai.knowledge_catalog import question_outcome


def initialize_knowledge(conn: Connection) -> None:
    if conn.execute("SELECT to_regclass('workspace_knowledge')").fetchone()[0]:
        return
    with conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(current_schema()))")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS workspace_knowledge (
                branch_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                topic TEXT NOT NULL,
                title TEXT NOT NULL,
                closed_date TEXT NOT NULL,
                note TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE INDEX IF NOT EXISTS workspace_knowledge_owner
              ON workspace_knowledge(user_id, closed_date DESC, branch_id)
        """)
        rows = conn.execute("""
            SELECT id, user_id, payload FROM workspace_branches
            WHERE payload::jsonb ->> 'lifecycle' = 'resolved'
        """)
        for row in rows:
            remember_resolution(conn, row["id"], row["user_id"], json.loads(row["payload"]))


def remember_resolution(conn: Connection, branch_id: str, user_id: str, payload: dict) -> None:
    conn.execute("""
        INSERT INTO workspace_knowledge(branch_id, user_id, topic, title, closed_date, note)
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT(branch_id) DO NOTHING
    """, (branch_id, user_id, payload.get("draft_outcome") or question_outcome(payload["title"], payload.get("outcome", "auto")),
          payload["title"], payload["closed_date"], payload["resolution"]))


def knowledge_entries(conn: Connection, user_id: str, *, topic=None, exclude=None) -> list[dict]:
    fields = "branch_id AS id, topic, title, closed_date AS date, note"
    if topic is None:
        rows = conn.execute(f"""
            SELECT {fields} FROM workspace_knowledge WHERE user_id = %s
            ORDER BY closed_date DESC, branch_id
        """, (user_id,))
    else:
        rows = conn.execute(f"""
            SELECT {fields} FROM workspace_knowledge
            WHERE user_id = %s AND topic = %s AND branch_id IS DISTINCT FROM %s
            ORDER BY closed_date DESC, branch_id LIMIT 3
        """, (user_id, topic, exclude))
    return [dict(row) for row in rows]


def resolution_context(conn: Connection, user_id: str, topic: str, exclude: str | None) -> list[dict]:
    rows = conn.execute("""
        SELECT k.title, k.note, b.payload FROM workspace_knowledge k
        JOIN workspace_branches b ON b.id = k.branch_id AND b.user_id = k.user_id
        WHERE k.user_id = %s AND k.topic = %s AND k.branch_id IS DISTINCT FROM %s
        ORDER BY k.closed_date DESC, b.sequence DESC LIMIT 3
    """, (user_id, topic, exclude))
    entries = []
    for row in rows:
        payload = json.loads(row["payload"])
        entries.append({"title": row["title"], "note": row["note"], "source": payload.get("resolution_source"),
                        "test": payload.get("resolution_test")})
    return entries
