"""Real-time observability endpoints (Summary, SSE stream, Reset, Prometheus /metrics)."""

from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import PlainTextResponse, StreamingResponse

from backend.observability.access import require_observability_access
from backend.observability.telemetry import check_db_health, telemetry

observability_router = APIRouter(
    tags=["observability"], dependencies=[Depends(require_observability_access)]
)


def _build_summary(window_minutes: int) -> dict:
    summary = telemetry.snapshot(window_minutes=window_minutes)
    summary["db_health"] = check_db_health()
    return summary


async def _build_summary_async(window_minutes: int) -> dict:
    summary = telemetry.snapshot(window_minutes=window_minutes)
    summary["db_health"] = await asyncio.to_thread(check_db_health)
    return summary


@observability_router.get("/api/observability/summary")
def get_observability_summary(window_minutes: int = 15):
    clamped = max(1, min(1440, window_minutes))
    return _build_summary(clamped)


@observability_router.get("/api/observability/stream")
async def stream_observability(request: Request, window_minutes: int = 15):
    clamped = max(1, min(1440, window_minutes))

    async def event_generator():
        loop = asyncio.get_running_loop()
        sub = telemetry.subscribe(loop)
        _, queue = sub
        try:
            initial = await _build_summary_async(clamped)
            yield f"event: snapshot\ndata: {json.dumps(initial)}\n\n"

            while True:
                if await request.is_disconnected():
                    break
                try:
                    event_type = await asyncio.wait_for(queue.get(), timeout=2.0)
                    # Coalesce rapid bursts into a single fresh summary push.
                    while not queue.empty():
                        try:
                            next_evt = queue.get_nowait()
                            if next_evt == "snapshot":
                                event_type = "snapshot"
                        except asyncio.QueueEmpty:
                            break
                except asyncio.TimeoutError:
                    event_type = "snapshot"

                if await request.is_disconnected():
                    break
                payload = await _build_summary_async(clamped)
                yield f"event: {event_type}\ndata: {json.dumps(payload)}\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            telemetry.unsubscribe(sub)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-store",
            "X-Accel-Buffering": "no",
        },
    )


@observability_router.post("/api/observability/reset")
def reset_observability():
    telemetry.reset()
    return {"ok": True}


@observability_router.get("/metrics")
def prometheus_metrics():
    return PlainTextResponse(
        telemetry.render_prometheus(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )
