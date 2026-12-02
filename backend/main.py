import os
import time
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from backend.auth import auth_router, get_current_user, init_auth_db
from backend.integrations.branches import router as workspace_router
from backend.integrations.connect import router as google_health_router
from backend.integrations.habits import router as habits_router
from backend.integrations.routes import router as integrations_router
from backend.integrations.voice import router as voice_router
from backend.integrations.workspace_tests import router as workspace_tests_router
from backend.observability import observability_router, telemetry
from backend.observability.telemetry import extract_request_identity, should_skip_observability
from backend.routes import branches, experiments, insights

# Exact origins only: cookies are sent with allow_credentials, so never '*'.
FRONTEND_ORIGINS = list(dict.fromkeys(
    ["http://localhost:5173", "http://127.0.0.1:5173"]
    + [o.strip() for o in os.getenv("FRONTEND_ORIGINS", "").split(",") if o.strip()]
))


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_auth_db()
    yield


app = FastAPI(
    title="RootTrace API",
    description="Backend for RootTrace health intelligence platform",
    version="0.3.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=FRONTEND_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_api_no_store_header(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/") or request.url.path == "/metrics":
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.middleware("http")
async def observe_http_requests(request: Request, call_next):
    if should_skip_observability(request.method, request.url.path):
        return await call_next(request)
    start = time.perf_counter()
    status_code = 500
    try:
        response = await call_next(request)
        status_code = response.status_code
        return response
    finally:
        duration_ms = (time.perf_counter() - start) * 1000.0
        route_obj = request.scope.get("route")
        route = getattr(route_obj, "path", None) or "<unmatched>"
        user_hash, device_id, device_label, client_type = extract_request_identity(request)
        telemetry.record(
            method=request.method,
            route=route,
            status_code=status_code,
            duration_ms=duration_ms,
            user_hash=user_hash,
            device_id=device_id,
            device_label=device_label,
            client_type=client_type,
        )


# Sign-in routes: /api/auth/register, /login, /logout, /me, /demo.
app.include_router(auth_router)
app.include_router(observability_router)

# Mount workspace_router before core fallback routes so /api/branches/history,
# /api/graph, and /api/demo/* resolve cleanly without path shadowing.
app.include_router(workspace_router)
app.include_router(workspace_tests_router)
app.include_router(habits_router)
app.include_router(integrations_router)
app.include_router(voice_router)
# Fitbit / Pixel Watch through the Google Health API. Each route checks sign-in itself
# (the OAuth callback redirects to the dashboard instead of returning a 401 page).
app.include_router(google_health_router)

core_routes = APIRouter()
for source, paths in (
    (branches.router, {"/api/records/{record_id}"}),
    (experiments.router, {"/api/experiments/{experiment_id}/lock"}),
    (insights.router, {"/api/insights", "/api/import/apple-health", "/api/import/health-data", "/api/account/data"}),
):
    core_routes.routes.extend(route for route in source.routes if route.path in paths)
app.include_router(core_routes, dependencies=[Depends(get_current_user)])


@app.get("/")
def root():
    return {
        "message": "Welcome to RootTrace API",
        "status": "running",
    }


@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "project": "RootTrace",
        "version": "0.3.0",
    }
