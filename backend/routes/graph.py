"""GET /api/graph: homepage trunk, change events, branches and knowledge.

Shape fixed by contracts/sample_graph.json; data from PostgreSQL, up to the demo clock.
"""

from fastapi import APIRouter, Depends

from backend.auth.dependencies import CurrentUser, get_current_user
from backend.data.queries import build_graph
from backend.data.store import health_connection

router = APIRouter(prefix="/api", tags=["graph"])


@router.get("/graph")
def get_graph(user: CurrentUser = Depends(get_current_user)) -> dict:
    with health_connection(user) as (conn, clock, range_start):
        return build_graph(conn, clock, range_start)
