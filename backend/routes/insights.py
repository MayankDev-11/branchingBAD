"""GET /api/insights and POST /api/import/apple-health.

/api/insights carries every number on the Insights, Profile and Data & help pages (rule 9).
/api/import/apple-health runs the Apple Health importer on an uploaded export.zip / export.xml.
The import goes into its own per-account PostgreSQL schema, never the
demo one, so the demo story stays the same however many files are uploaded.
"""

import shutil
import tempfile
import threading
import zipfile
from contextlib import closing
from dataclasses import asdict
from datetime import date
from pathlib import Path
from xml.etree.ElementTree import ParseError

from defusedxml.common import DefusedXmlException
from fastapi import Depends, APIRouter, HTTPException, Request
from psycopg2 import sql
from starlette.concurrency import run_in_threadpool

from backend.analysis.change_detection import refresh_change_events
from backend.analysis.insights import build_insights
from backend.auth.dependencies import CurrentUser, get_current_user
from backend.data import db
from backend.data.db import connect, user_health_store
from backend.data.import_universal import ImportMode, import_health_file
from backend.data.store import health_connection

router = APIRouter(prefix="/api", tags=["insights"])

MAX_UPLOAD_BYTES = 2 * 1024**3  # 2 GB: big multi-year exports are a few hundred MB zipped
_IMPORT_LOCK = threading.Lock()
_HEALTH_TABLES = (
    "evidence",
    "knowledge",
    "experiments",
    "hypotheses",
    "branches",
    "change_events",
    "notes",
    "observations",
    "source_records",
)
_WORKSPACE_USER_TABLES = (
    "workspace_habit_notifications",
    "workspace_habit_check_ins",
    "workspace_habits",
    "workspace_experiment_tests",
    "workspace_knowledge",
    "workspace_branches",
)
_CONNECTION_USER_TABLES = (
    "habit_channel_links",
    "google_health_links",
    "oauth_states",
)


@router.get("/insights")
def get_insights(user: CurrentUser = Depends(get_current_user)) -> dict:
    with health_connection(user) as (conn, clock, range_start):
        return build_insights(conn, clock, range_start)


def _import(path: Path, user_id: str, filename: str, mode: ImportMode = "auto") -> dict:
    with _IMPORT_LOCK:
        conn = connect(user_health_store(user_id))
        try:
            summary = import_health_file(conn, path, filename, mode=mode)
            if summary.get("last_date"):
                refresh_change_events(conn, date.fromisoformat(summary["last_date"]))
            conn.commit()
            return summary
        finally:
            conn.close()


async def _handle_health_upload(
    request: Request,
    user: CurrentUser,
    filename: str,
    allowed_suffixes: tuple[str, ...],
    invalid_message: str,
    mode: ImportMode = "auto",
) -> dict:
    suffix = Path(filename).suffix.lower()
    if suffix not in allowed_suffixes:
        raise HTTPException(400, invalid_message)
    tmp_dir = Path(tempfile.mkdtemp(prefix="roottrace_import_"))
    path = tmp_dir / f"upload{suffix}"
    try:
        size = 0
        with open(path, "wb") as fh:
            async for chunk in request.stream():
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, "File is larger than 2 GB")
                fh.write(chunk)
        if size == 0:
            raise HTTPException(400, "The file is empty")
        try:
            summary = await run_in_threadpool(_import, path, user.id, filename, mode)
        except (ValueError, zipfile.BadZipFile, ParseError, DefusedXmlException) as exc:
            raise HTTPException(400, f"Could not read this export: {exc}") from exc
        except Exception:
            raise HTTPException(500, "Could not save this import.") from None
        summary["source_file"] = Path(filename).name
        return summary
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.post("/import/apple-health")
async def import_apple_health(
    request: Request,
    user: CurrentUser = Depends(get_current_user),
    filename: str = "export.zip",
    mode: ImportMode = "auto",
) -> dict:
    """Body: the raw bytes of export.zip or export.xml (not multipart). ?filename= gives the type."""
    return await _handle_health_upload(
        request,
        user,
        filename,
        (".zip", ".xml"),
        "Upload export.zip or export.xml from the Health app",
        mode=mode,
    )


@router.post("/import/health-data")
async def import_health_data(
    request: Request,
    user: CurrentUser = Depends(get_current_user),
    filename: str = "export.zip",
    mode: ImportMode = "auto",
) -> dict:
    """Universal health import: Apple Health (.xml/.zip), Android Health Connect (.zip), or Generic CSV (.csv)."""
    return await _handle_health_upload(
        request,
        user,
        filename,
        (".zip", ".xml", ".csv"),
        "Upload an Apple Health (.xml/.zip), Android Health Connect (.zip), or generic .csv file",
        mode=mode,
    )


def _existing_tables(conn, names: tuple[str, ...]) -> set[str]:
    return {
        r[0]
        for r in conn.execute(
            "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = current_schema() AND c.relkind = 'r' AND c.relname = ANY(%s)",
            (list(names),),
        )
    }


def _wipe_user_data(user_id: str) -> None:
    health_store = user_health_store(user_id)
    health_schema = db.schema_name(health_store)

    with closing(connect("workspace")) as conn, conn:
        has_health_schema = conn.execute("SELECT to_regnamespace(%s)", (health_schema,)).fetchone()[0] is not None
        tables = _existing_tables(conn, (*_WORKSPACE_USER_TABLES, "workspace_experiment_check_ins"))
        if "workspace_habit_notifications" in tables:
            conn.execute("DELETE FROM workspace_habit_notifications WHERE user_id = %s", (user_id,))
        if "workspace_habit_check_ins" in tables:
            conn.execute("DELETE FROM workspace_habit_check_ins WHERE user_id = %s", (user_id,))
        if "workspace_habits" in tables:
            conn.execute("DELETE FROM workspace_habits WHERE user_id = %s", (user_id,))
        if "workspace_experiment_check_ins" in tables and "workspace_experiment_tests" in tables:
            conn.execute(
                "DELETE FROM workspace_experiment_check_ins "
                "WHERE test_id IN (SELECT id FROM workspace_experiment_tests WHERE user_id = %s)",
                (user_id,),
            )
        if "workspace_experiment_tests" in tables:
            conn.execute("DELETE FROM workspace_experiment_tests WHERE user_id = %s", (user_id,))
        if "workspace_knowledge" in tables:
            conn.execute("DELETE FROM workspace_knowledge WHERE user_id = %s", (user_id,))
        if "workspace_branches" in tables:
            conn.execute("DELETE FROM workspace_branches WHERE user_id = %s", (user_id,))

    with closing(connect("connections")) as conn, conn:
        tables = _existing_tables(conn, _CONNECTION_USER_TABLES)
        for table in _CONNECTION_USER_TABLES:
            if table in tables:
                conn.execute(sql.SQL("DELETE FROM {} WHERE user_id = %s").format(sql.Identifier(table)), (user_id,))

    if has_health_schema:
        with _IMPORT_LOCK:
            with closing(connect(health_store)) as conn, conn:
                tables = _existing_tables(conn, _HEALTH_TABLES)
                if tables:
                    targets = sql.SQL(", ").join(sql.Identifier(t) for t in _HEALTH_TABLES if t in tables)
                    conn.execute(sql.SQL("TRUNCATE {} RESTART IDENTITY CASCADE").format(targets))


@router.delete("/account/data")
def delete_account_data(user: CurrentUser = Depends(get_current_user)) -> dict:
    """Wipe all imported health data, workspace items, and connection links for a real user account."""
    if user.is_demo:
        raise HTTPException(403, "Demo account data cannot be wiped; use Reset Demo instead.")
    _wipe_user_data(user.id)
    return {"deleted": True}
