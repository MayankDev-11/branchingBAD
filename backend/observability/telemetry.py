"""Conflict-safe, thread-safe real-time HTTP telemetry store for RootTrace."""

from __future__ import annotations

import asyncio
import hashlib
import math
import re
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any

RING_BUFFER_MAXLEN = 2000
ACTIVE_WINDOW_SEC = 300
TIMELINE_BUCKET_SEC = 10
TIMELINE_BUCKET_COUNT = 30
LATENCY_BUCKETS_MS = (5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000)

_DEVICE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{4,48}$")
_HTTP_METHODS = {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT"}

_DB_HEALTH_TTL_SEC = 5.0
_db_health_lock = threading.Lock()
_db_health_cache: dict[str, Any] = {"ts": 0.0, "result": None}


def _format_iso_utc(ts: float) -> str:
    dt = datetime.fromtimestamp(ts, tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def _status_class(status_code: int) -> str:
    if 200 <= status_code < 300:
        return "2xx"
    if 300 <= status_code < 400:
        return "3xx"
    if 400 <= status_code < 500:
        return "4xx"
    if 500 <= status_code < 600:
        return "5xx"
    return "other"


def _percentile(sorted_vals: list[float], p: float) -> float:
    n = len(sorted_vals)
    if n == 0:
        return 0.0
    idx = max(0, min(n - 1, math.ceil(p * n) - 1))
    return round(sorted_vals[idx], 2)


def _escape_prom_label(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
    )


def should_skip_observability(method: str, path: str) -> bool:
    """Prevent self-observation pollution and CORS preflight noise."""
    return (
        method.upper() == "OPTIONS"
        or path.startswith("/api/observability")
        or path == "/metrics"
    )


def parse_device_label(user_agent: str) -> str:
    """Map a User-Agent string to a concise, privacy-safe client label."""
    ua = (user_agent or "").strip()
    if not ua:
        return "Browser · Unknown"
    ua_l = ua.lower()

    if "n8n" in ua_l:
        return "n8n / Automation"

    if any(
        tok in ua_l
        for tok in (
            "curl/",
            "httpie",
            "python-requests",
            "httpx",
            "python-urllib",
            "postman",
            "insomnia",
            "testclient",
            "wget",
        )
    ) or ua_l.startswith("curl"):
        return "curl / API Client"

    browser: str | None = None
    if any(tok in ua_l for tok in ("edg/", "edga/", "edgios/", "edge/")):
        browser = "Edge"
    elif "opr/" in ua_l or "opera" in ua_l:
        browser = "Opera"
    elif "firefox/" in ua_l or "fxios/" in ua_l:
        browser = "Firefox"
    elif any(tok in ua_l for tok in ("chrome/", "crios/", "chromium/")):
        browser = "Chrome"
    elif "safari/" in ua_l:
        browser = "Safari"

    os_name: str | None = None
    form: str | None = None
    if "iphone" in ua_l or "ipod" in ua_l:
        os_name, form = "iOS", "Mobile"
    elif "ipad" in ua_l:
        os_name, form = "iOS", "Tablet"
    elif "android" in ua_l:
        os_name = "Android"
        form = "Mobile" if "mobile" in ua_l else "Tablet"
    elif "windows" in ua_l:
        os_name, form = "Windows", "Desktop"
    elif "mac os x" in ua_l or "macintosh" in ua_l:
        os_name, form = "macOS", "Desktop"
    elif "cros" in ua_l:
        os_name, form = "ChromeOS", "Desktop"
    elif "linux" in ua_l:
        os_name, form = "Linux", "Desktop"

    if browser is None and os_name is None:
        return "Browser · Unknown"
    b_label = browser or "Browser"
    if os_name is None:
        return f"{b_label} · Unknown"
    if form is None:
        return f"{b_label} · {os_name}"
    return f"{b_label} · {os_name} · {form}"


def extract_request_identity(request: Any) -> tuple[str, str, str, str]:
    """Derive privacy-safe (user_hash, device_id, device_label, client_type).

    Never returns raw cookies, secrets, IPs, emails, or PII.
    """
    headers = request.headers
    forwarded = headers.get("x-forwarded-for", "")
    if forwarded:
        ip = forwarded.split(",", 1)[0].strip() or "unknown"
    elif request.client and getattr(request.client, "host", None):
        ip = str(request.client.host)
    else:
        ip = "unknown"

    ua = headers.get("user-agent", "") or ""
    fp_digest = hashlib.sha256(f"{ip}|{ua}".encode("utf-8")).hexdigest()[:8]

    session_cookie = request.cookies.get("roottrace_session")
    if session_cookie:
        user_digest = hashlib.sha256(session_cookie.encode("utf-8")).hexdigest()[:8]
        user_hash = f"usr_{user_digest}"
        client_type = "authenticated"
    elif headers.get("x-roottrace-secret"):
        user_hash = "bot_n8n"
        client_type = "automation"
    else:
        user_hash = f"anon_{fp_digest}"
        client_type = "anonymous"

    raw_device_id = (headers.get("x-roottrace-device-id") or "").strip()
    if raw_device_id and _DEVICE_ID_RE.fullmatch(raw_device_id):
        device_id = f"dev_{hashlib.sha256(raw_device_id.encode()).hexdigest()[:8]}"
    else:
        device_id = f"dev_{fp_digest}"

    device_label = parse_device_label(ua)
    return user_hash, device_id, device_label, client_type


def check_db_health() -> dict[str, Any]:
    """Cached (5s TTL) real PostgreSQL SELECT 1 health probe. Never raises."""
    now_mono = time.monotonic()
    with _db_health_lock:
        cached = _db_health_cache["result"]
        if cached is not None and (now_mono - _db_health_cache["ts"]) < _DB_HEALTH_TTL_SEC:
            return dict(cached)

    start = time.perf_counter()
    conn = None
    try:
        from backend.data.db import connect

        conn = connect("auth")
        conn.execute("SELECT 1").fetchone()
        latency_ms = round((time.perf_counter() - start) * 1000.0, 2)
        result = {"status": "ok", "latency_ms": latency_ms}
    except Exception:
        latency_ms = round((time.perf_counter() - start) * 1000.0, 2)
        result = {"status": "error", "latency_ms": latency_ms}
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    with _db_health_lock:
        _db_health_cache["ts"] = time.monotonic()
        _db_health_cache["result"] = result
    return dict(result)


class TelemetryStore:
    """Thread-safe in-memory observability store with SSE fan-out and Prometheus export."""

    def __init__(self, maxlen: int = RING_BUFFER_MAXLEN) -> None:
        self._lock = threading.Lock()
        self._boot_ts = time.time()
        self._maxlen = maxlen
        self._events: deque[dict[str, Any]] = deque(maxlen=maxlen)
        self._next_id = 1

        # Cumulative counters since boot/reset
        self._total_requests = 0
        self._total_errors = 0
        self._total_4xx = 0
        self._total_5xx = 0
        self._route_status_counts: dict[tuple[str, str, str], int] = defaultdict(int)
        self._route_error_counts: dict[tuple[str, str, int], int] = defaultdict(int)
        self._latency_bucket_counts: list[int] = [0] * len(LATENCY_BUCKETS_MS)
        self._latency_sum_ms: float = 0.0
        self._latency_count: int = 0

        # Active async SSE subscribers: set of (loop, queue)
        self._subscribers: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue[str]]] = set()

    def subscribe(
        self, loop: asyncio.AbstractEventLoop
    ) -> tuple[asyncio.AbstractEventLoop, asyncio.Queue[str]]:
        sub: tuple[asyncio.AbstractEventLoop, asyncio.Queue[str]] = (
            loop,
            asyncio.Queue(maxsize=64),
        )
        with self._lock:
            self._subscribers.add(sub)
        return sub

    def unsubscribe(
        self, sub: tuple[asyncio.AbstractEventLoop, asyncio.Queue[str]]
    ) -> None:
        with self._lock:
            self._subscribers.discard(sub)

    @staticmethod
    def _push_nonblocking(queue: asyncio.Queue[str], event_type: str) -> None:
        try:
            queue.put_nowait(event_type)
        except asyncio.QueueFull:
            pass

    def _notify(
        self,
        subs: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[str]]],
        event_type: str,
    ) -> None:
        for loop, queue in subs:
            try:
                if not loop.is_closed():
                    loop.call_soon_threadsafe(self._push_nonblocking, queue, event_type)
            except RuntimeError:
                pass

    def record(
        self,
        *,
        method: str,
        route: str,
        status_code: int,
        duration_ms: float,
        user_hash: str,
        device_id: str,
        device_label: str,
        client_type: str,
        ts: float | None = None,
    ) -> dict[str, Any]:
        now = time.time() if ts is None else float(ts)
        code = int(status_code)
        dur = round(max(0.0, float(duration_ms)), 2)
        is_error = code >= 400
        if 400 <= code < 500:
            error_class = "4xx"
        elif code >= 500:
            error_class = "5xx"
        else:
            error_class = "none"
        s_class = _status_class(code)
        method_u = method.upper()
        if method_u not in _HTTP_METHODS:
            method_u = "OTHER"

        with self._lock:
            event_id = self._next_id
            self._next_id += 1
            event: dict[str, Any] = {
                "id": event_id,
                "ts": now,
                "iso_ts": _format_iso_utc(now),
                "method": method_u,
                "path": route,
                "route": route,
                "status_code": code,
                "duration_ms": dur,
                "is_error": is_error,
                "error_class": error_class,
                "user_hash": user_hash,
                "device_id": device_id,
                "device_label": device_label,
                "client_type": client_type,
            }
            self._events.append(event)

            self._total_requests += 1
            if is_error:
                self._total_errors += 1
                self._route_error_counts[(method_u, route, code)] += 1
            if error_class == "4xx":
                self._total_4xx += 1
            elif error_class == "5xx":
                self._total_5xx += 1

            self._route_status_counts[(method_u, route, s_class)] += 1

            for idx, bound in enumerate(LATENCY_BUCKETS_MS):
                if dur <= bound:
                    self._latency_bucket_counts[idx] += 1
            self._latency_sum_ms += dur
            self._latency_count += 1

            subs = list(self._subscribers)

        self._notify(subs, "update")
        return event

    def reset(self) -> None:
        with self._lock:
            self._events.clear()
            self._next_id = 1
            self._total_requests = 0
            self._total_errors = 0
            self._total_4xx = 0
            self._total_5xx = 0
            self._route_status_counts.clear()
            self._route_error_counts.clear()
            self._latency_bucket_counts = [0] * len(LATENCY_BUCKETS_MS)
            self._latency_sum_ms = 0.0
            self._latency_count = 0
            subs = list(self._subscribers)

        self._notify(subs, "snapshot")

    def snapshot(self, window_minutes: int = 15) -> dict[str, Any]:
        clamped_minutes = max(1, min(1440, int(window_minutes)))
        now = time.time()

        with self._lock:
            events = list(self._events)
            boot_ts = self._boot_ts
            total_requests = self._total_requests
            total_errors = self._total_errors

        window_sec = clamped_minutes * 60.0
        window_events = [ev for ev in events if (now - ev["ts"]) <= window_sec]

        rpm_current = sum(1 for ev in events if (now - ev["ts"]) <= 60.0)
        requests_window = len(window_events)

        # 30 contiguous 10-second buckets aligned so brand-new events land in rightmost bar
        last_bucket_ts = int(now // TIMELINE_BUCKET_SEC) * TIMELINE_BUCKET_SEC
        first_bucket_ts = last_bucket_ts - (TIMELINE_BUCKET_COUNT - 1) * TIMELINE_BUCKET_SEC
        bucket_events: list[list[dict[str, Any]]] = [[] for _ in range(TIMELINE_BUCKET_COUNT)]
        upper_bound_ts = last_bucket_ts + TIMELINE_BUCKET_SEC
        for ev in events:
            ev_ts = ev["ts"]
            if first_bucket_ts <= ev_ts < upper_bound_ts:
                b_idx = int((ev_ts - first_bucket_ts) // TIMELINE_BUCKET_SEC)
                if 0 <= b_idx < TIMELINE_BUCKET_COUNT:
                    bucket_events[b_idx].append(ev)

        timeline: list[dict[str, Any]] = []
        for idx in range(TIMELINE_BUCKET_COUNT):
            b_ts = first_bucket_ts + idx * TIMELINE_BUCKET_SEC
            b_list = bucket_events[idx]
            b_total = len(b_list)
            b_errors = sum(1 for e in b_list if e["is_error"])
            b_ok = b_total - b_errors
            if b_total > 0:
                b_durs = sorted(e["duration_ms"] for e in b_list)
                b_avg = round(sum(b_durs) / b_total, 2)
                b_p95 = _percentile(b_durs, 0.95)
            else:
                b_avg = 0.0
                b_p95 = 0.0
            timeline.append(
                {
                    "ts": b_ts,
                    "label": datetime.fromtimestamp(b_ts, tz=timezone.utc).strftime("%H:%M:%S"),
                    "total": b_total,
                    "ok": b_ok,
                    "errors": b_errors,
                    "avg_ms": b_avg,
                    "p95_ms": b_p95,
                }
            )

        # Errors
        errors_window = sum(1 for ev in window_events if ev["is_error"])
        errors_4xx = sum(1 for ev in window_events if ev["error_class"] == "4xx")
        errors_5xx = sum(1 for ev in window_events if ev["error_class"] == "5xx")
        errors_last_min = sum(
            1 for ev in events if ev["is_error"] and (now - ev["ts"]) <= 60.0
        )
        error_rate_pct = (
            round(100.0 * errors_window / requests_window, 2)
            if requests_window > 0
            else 0.0
        )
        recent_errors = [ev for ev in reversed(events) if ev["status_code"] >= 400][:25]

        # Latency percentiles over rolling window
        durations = sorted(ev["duration_ms"] for ev in window_events)
        if durations:
            avg_latency_ms = round(sum(durations) / len(durations), 2)
            p50_latency_ms = _percentile(durations, 0.50)
            p95_latency_ms = _percentile(durations, 0.95)
            p99_latency_ms = _percentile(durations, 0.99)
            max_latency_ms = round(durations[-1], 2)
        else:
            avg_latency_ms = 0.0
            p50_latency_ms = 0.0
            p95_latency_ms = 0.0
            p99_latency_ms = 0.0
            max_latency_ms = 0.0

        # Active users & devices (last 300s)
        active_events = [ev for ev in events if (now - ev["ts"]) <= ACTIVE_WINDOW_SEC]
        active_users = len({ev["user_hash"] for ev in active_events})
        active_devices = len({ev["device_id"] for ev in active_events})

        sessions_by_device: dict[str, dict[str, Any]] = {}
        for ev in active_events:
            dev_id = ev["device_id"]
            existing = sessions_by_device.get(dev_id)
            if existing is None:
                sessions_by_device[dev_id] = {
                    "device_id": dev_id,
                    "device_label": ev["device_label"],
                    "user_hash": ev["user_hash"],
                    "client_type": ev["client_type"],
                    "last_seen_iso": ev["iso_ts"],
                    "_last_ts": ev["ts"],
                    "request_count": 1,
                }
            else:
                existing["request_count"] += 1
                if ev["ts"] >= existing["_last_ts"]:
                    existing["_last_ts"] = ev["ts"]
                    existing["last_seen_iso"] = ev["iso_ts"]
                    existing["device_label"] = ev["device_label"]
                    existing["user_hash"] = ev["user_hash"]
                    existing["client_type"] = ev["client_type"]

        active_sessions = [
            {
                "device_id": s["device_id"],
                "device_label": s["device_label"],
                "user_hash": s["user_hash"],
                "client_type": s["client_type"],
                "last_seen_iso": s["last_seen_iso"],
                "last_seen_ago_sec": max(0, int(round(now - s["_last_ts"]))),
                "request_count": s["request_count"],
            }
            for s in sorted(
                sessions_by_device.values(),
                key=lambda item: item["_last_ts"],
                reverse=True,
            )
        ]

        # Endpoint breakdown over rolling window
        ep_acc: dict[tuple[str, str], dict[str, Any]] = {}
        for ev in window_events:
            key = (ev["method"], ev["route"])
            entry = ep_acc.get(key)
            if entry is None:
                ep_acc[key] = {
                    "method": ev["method"],
                    "route": ev["route"],
                    "count": 1,
                    "errors": 1 if ev["is_error"] else 0,
                    "durations": [ev["duration_ms"]],
                    "last_status": ev["status_code"],
                    "last_seen_iso": ev["iso_ts"],
                    "_last_ts": ev["ts"],
                }
            else:
                entry["count"] += 1
                if ev["is_error"]:
                    entry["errors"] += 1
                entry["durations"].append(ev["duration_ms"])
                if ev["ts"] >= entry["_last_ts"]:
                    entry["_last_ts"] = ev["ts"]
                    entry["last_status"] = ev["status_code"]
                    entry["last_seen_iso"] = ev["iso_ts"]

        endpoints = []
        for entry in ep_acc.values():
            ep_durs = sorted(entry["durations"])
            cnt = entry["count"]
            errs = entry["errors"]
            endpoints.append(
                {
                    "method": entry["method"],
                    "route": entry["route"],
                    "count": cnt,
                    "errors": errs,
                    "error_rate_pct": round(100.0 * errs / cnt, 2) if cnt > 0 else 0.0,
                    "avg_ms": round(sum(ep_durs) / cnt, 2),
                    "p95_ms": _percentile(ep_durs, 0.95),
                    "last_status": entry["last_status"],
                    "last_seen_iso": entry["last_seen_iso"],
                }
            )
        endpoints.sort(key=lambda item: (-item["count"], item["route"], item["method"]))

        recent_events = list(reversed(events))[:60]

        return {
            "generated_at": _format_iso_utc(now),
            "window_minutes": clamped_minutes,
            "uptime_seconds": round(max(0.0, now - boot_ts), 2),
            "rpm_current": rpm_current,
            "requests_window": requests_window,
            "requests_total": total_requests,
            "timeline": timeline,
            "errors_total": total_errors,
            "errors_window": errors_window,
            "errors_4xx": errors_4xx,
            "errors_5xx": errors_5xx,
            "errors_last_min": errors_last_min,
            "error_rate_pct": error_rate_pct,
            "recent_errors": recent_errors,
            "avg_latency_ms": avg_latency_ms,
            "p50_latency_ms": p50_latency_ms,
            "p95_latency_ms": p95_latency_ms,
            "p99_latency_ms": p99_latency_ms,
            "max_latency_ms": max_latency_ms,
            "active_window_sec": ACTIVE_WINDOW_SEC,
            "active_users": active_users,
            "active_devices": active_devices,
            "active_sessions": active_sessions,
            "endpoints": endpoints,
            "recent_events": recent_events,
        }

    def render_prometheus(self) -> str:
        """Render Prometheus text exposition format (0.0.4)."""
        snap = self.snapshot(window_minutes=15)
        with self._lock:
            route_status = sorted(self._route_status_counts.items())
            route_errors = sorted(self._route_error_counts.items())
            bucket_counts = list(self._latency_bucket_counts)
            latency_sum = self._latency_sum_ms
            latency_count = self._latency_count

        lines: list[str] = []

        lines.append("# HELP roottrace_http_requests_total Total HTTP requests handled by RootTrace.")
        lines.append("# TYPE roottrace_http_requests_total counter")
        for (method, route, status_class), count in route_status:
            m = _escape_prom_label(method)
            r = _escape_prom_label(route)
            sc = _escape_prom_label(status_class)
            lines.append(
                f'roottrace_http_requests_total{{method="{m}",route="{r}",status_class="{sc}"}} {count}'
            )

        lines.append("# HELP roottrace_http_requests_errors_total Total HTTP error responses (4xx and 5xx).")
        lines.append("# TYPE roottrace_http_requests_errors_total counter")
        for (method, route, status_code), count in route_errors:
            m = _escape_prom_label(method)
            r = _escape_prom_label(route)
            lines.append(
                f'roottrace_http_requests_errors_total{{method="{m}",route="{r}",status_code="{status_code}"}} {count}'
            )

        lines.append("# HELP roottrace_http_request_duration_ms HTTP request duration histogram in milliseconds.")
        lines.append("# TYPE roottrace_http_request_duration_ms histogram")
        for bound, count in zip(LATENCY_BUCKETS_MS, bucket_counts):
            lines.append(f'roottrace_http_request_duration_ms_bucket{{le="{bound}"}} {count}')
        lines.append(f'roottrace_http_request_duration_ms_bucket{{le="+Inf"}} {latency_count}')
        lines.append(f"roottrace_http_request_duration_ms_sum {round(latency_sum, 2)}")
        lines.append(f"roottrace_http_request_duration_ms_count {latency_count}")

        lines.append("# HELP roottrace_http_rpm_current Requests observed in the last 60 seconds.")
        lines.append("# TYPE roottrace_http_rpm_current gauge")
        lines.append(f"roottrace_http_rpm_current {snap['rpm_current']}")

        lines.append("# HELP roottrace_http_latency_avg_ms Average HTTP request latency in milliseconds.")
        lines.append("# TYPE roottrace_http_latency_avg_ms gauge")
        lines.append(f"roottrace_http_latency_avg_ms {snap['avg_latency_ms']}")

        lines.append("# HELP roottrace_http_latency_p95_ms 95th percentile HTTP request latency in milliseconds.")
        lines.append("# TYPE roottrace_http_latency_p95_ms gauge")
        lines.append(f"roottrace_http_latency_p95_ms {snap['p95_latency_ms']}")

        lines.append("# HELP roottrace_active_users Distinct active users in the last 5 minutes.")
        lines.append("# TYPE roottrace_active_users gauge")
        lines.append(f"roottrace_active_users {snap['active_users']}")

        lines.append("# HELP roottrace_active_devices Distinct active devices in the last 5 minutes.")
        lines.append("# TYPE roottrace_active_devices gauge")
        lines.append(f"roottrace_active_devices {snap['active_devices']}")

        lines.append("# HELP roottrace_uptime_seconds Server uptime in seconds.")
        lines.append("# TYPE roottrace_uptime_seconds gauge")
        lines.append(f"roottrace_uptime_seconds {snap['uptime_seconds']}")

        return "\n".join(lines) + "\n"


telemetry = TelemetryStore()
