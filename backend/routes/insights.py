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
from dataclasses import asdict
from datetime import date
from pathlib import Path
from xml.etree.ElementTree import ParseError

from defusedxml.common import DefusedXmlException
from fastapi import Depends, APIRouter, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from backend.analysis.change_detection import refresh_change_events
from backend.analysis.insights import build_insights
from backend.auth.dependencies import CurrentUser, get_current_user
from backend.data.db import connect, user_health_store
from backend.data.import_apple_health import import_export
from backend.data.store import health_connection

router = APIRouter(prefix="/api", tags=["insights"])

MAX_UPLOAD_BYTES = 2 * 1024**3  # 2 GB: big multi-year exports are a few hundred MB zipped
_IMPORT_LOCK = threading.Lock()


@router.get("/insights")
def get_insights(user: CurrentUser = Depends(get_current_user)) -> dict:
    with health_connection(user) as (conn, clock, range_start):
        return build_insights(conn, clock, range_start)


def _import(path: Path, user_id: str) -> dict:
    with _IMPORT_LOCK:
        conn = connect(user_health_store(user_id))
        try:
            summary = import_export(conn, path)
            if summary.last_date:
                refresh_change_events(conn, date.fromisoformat(summary.last_date))
            conn.commit()
            return asdict(summary)
        finally:
            conn.close()


@router.post("/import/apple-health")
async def import_apple_health(request: Request, user: CurrentUser = Depends(get_current_user), filename: str = "export.zip") -> dict:
    """Body: the raw bytes of export.zip or export.xml (not multipart). ?filename= gives the type."""
    suffix = Path(filename).suffix.lower()
    if suffix not in (".zip", ".xml"):
        raise HTTPException(400, "Upload export.zip or export.xml from the Health app")
    tmp_dir = Path(tempfile.mkdtemp(prefix="roottrace_import_"))
    path = tmp_dir / f"export{suffix}"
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
            summary = await run_in_threadpool(_import, path, user.id)
        except (ValueError, zipfile.BadZipFile, ParseError, DefusedXmlException) as exc:
            raise HTTPException(400, f"Could not read this export: {exc}") from exc
        except Exception:
            raise HTTPException(500, "Could not save this import.") from None
        summary["source_file"] = Path(filename).name
        return summary
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
