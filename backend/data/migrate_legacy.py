"""One-time, offline transfer from a read-only legacy SQLite file to PostgreSQL."""
import argparse
import sqlite3
from contextlib import closing
from pathlib import Path

import psycopg2
from psycopg2 import sql
from psycopg2.extras import execute_values

from backend.auth.database import SCHEMA as AUTH_SCHEMA
from backend.data.db import connect, init_schema, initialize, user_health_store
from backend.integrations.branches import initialize_workspace
from backend.integrations.google_health import LINK_SCHEMA
from backend.integrations.workspace_tests import SCHEMA as TEST_SCHEMA

HEALTH = ("source_records", "observations", "notes", "change_events", "branches",
          "hypotheses", "experiments", "evidence", "knowledge")
WORKSPACE = ("workspace_branches", "workspace_knowledge", "workspace_experiment_tests",
             "workspace_experiment_check_ins")


def copy_table(source, target, name):
    # Only known tables are accepted. Stage the source snapshot in a temporary
    # PostgreSQL table so verification covers every value, including NULLs.
    columns = [r[1] for r in source.execute(f'PRAGMA table_info("{name}")')]
    fields = sql.SQL(", ").join(map(sql.Identifier, columns))
    table = sql.Identifier(name)
    target.execute(sql.SQL("CREATE TEMP TABLE rt_transfer ON COMMIT DROP AS SELECT {} FROM {} WITH NO DATA")
                   .format(fields, table))
    source_rows = source.execute(f'SELECT * FROM "{name}" ORDER BY rowid')
    insert = sql.SQL("INSERT INTO rt_transfer ({}) VALUES %s").format(fields)
    while rows := source_rows.fetchmany(500):
        execute_values(target.cursor(), insert, rows)
    if not target.execute(sql.SQL("SELECT 1 FROM {} LIMIT 1").format(table)).fetchone():
        target.execute(sql.SQL("INSERT INTO {} ({}) SELECT {} FROM rt_transfer ORDER BY ctid")
                       .format(table, fields, fields))
    different = target.execute(sql.SQL("""
        (SELECT {0} FROM {1} EXCEPT ALL SELECT {0} FROM rt_transfer)
        UNION ALL
        (SELECT {0} FROM rt_transfer EXCEPT ALL SELECT {0} FROM {1}) LIMIT 1
    """).format(fields, table)).fetchone()
    if different is not None:
        raise ValueError(f"Destination {name} differs from the source. Transfer rolled back.")
    # Explicit legacy IDs do not advance PostgreSQL identity sequences.
    for col in ("sequence", "id"):
        if col in columns:
            seq = target.execute("SELECT pg_get_serial_sequence(%s, %s)", (name, col)).fetchone()[0]
            if seq:
                target.execute(sql.SQL("SELECT setval(%s, COALESCE(MAX({}),1), COUNT(*) > 0) FROM {}")
                               .format(sql.Identifier(col), table), (seq,))
    target.execute("DROP TABLE rt_transfer")


def transfer_audio(directory):
    from backend.integrations.weekly import AUDIO_ID, audio_connection

    if not directory.is_dir():
        raise ValueError("Audio cache directory does not exist.")
    with closing(audio_connection()) as conn, conn:
        for path in directory.glob("*.mp3"):
            if not AUDIO_ID.fullmatch(path.stem):
                raise ValueError("Unexpected audio cache filename.")
            audio = path.read_bytes()
            if not audio:
                raise ValueError("Empty legacy audio file.")
            conn.execute("INSERT INTO weekly_audio VALUES (%s, %s) ON CONFLICT DO NOTHING", (path.stem, audio))
            saved = conn.execute("SELECT audio FROM weekly_audio WHERE id = %s", (path.stem,)).fetchone()
            if bytes(saved[0]) != audio:
                raise ValueError("Cached audio differs. Transfer rolled back.")


def transfer(kind, path, user_id=None):
    if kind == "audio":
        return transfer_audio(path)
    if not path.is_file():
        raise ValueError("Source file does not exist.")
    if kind == "google" and not user_id:
        raise ValueError("Google imports require the owning RootTrace account ID.")
    if user_id and kind != "google":
        raise ValueError("Only a legacy Google store has a known account owner.")
    store = user_health_store(user_id) if kind == "google" else kind
    # Legacy Apple uploads were shared. Never assign them to the current account.
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as src, closing(connect(store)) as dst:
        src.execute("BEGIN")
        if kind in ("workspace", "presentation"):
            initialize_workspace(dst)
            initialize(dst, "workspace_experiment_tests", TEST_SCHEMA)
            tables = WORKSPACE
        elif kind == "auth":
            initialize(dst, "users", AUTH_SCHEMA)
            tables = ("users", "sessions")
        elif kind == "connections":
            initialize(dst, "oauth_states", LINK_SCHEMA)
            tables = ("oauth_states", "google_health_links")
        else:
            init_schema(dst)
            tables = HEALTH
        existing = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'")
                    if not r[0].startswith("sqlite_")}
        if not existing or existing.difference(tables) or tables[0] not in existing:
            raise ValueError("Source schema does not match the selected store.")
        with dst:
            for name in tables:
                if name in existing:
                    copy_table(src, dst, name)
            # Older workspaces might predate the separate resolution ledger.
            if kind in ("workspace", "presentation") and "workspace_knowledge" not in existing:
                from backend.integrations.knowledge_store import remember_resolution
                import json
                for row in dst.execute("SELECT id, user_id, payload FROM workspace_branches"):
                    payload = json.loads(row["payload"])
                    if payload.get("lifecycle") == "resolved":
                        remember_resolution(dst, row["id"], row["user_id"], payload)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=("auth", "workspace", "presentation", "connections", "apple_legacy", "google", "audio"))
    parser.add_argument("source", type=Path)
    parser.add_argument("--user-id")
    args = parser.parse_args()
    try:
        transfer(args.kind, args.source, args.user_id)
    except (sqlite3.Error, psycopg2.Error) as exc:
        # Database exceptions can contain personal record values.
        parser.exit(1, f"Transfer failed ({type(exc).__name__}). Check the database setup and source schema.\n")
    except ValueError as exc:
        parser.exit(1, f"{exc}\n")
    print("Transfer complete. All copied columns and rows verified.")
