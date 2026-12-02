"""Habit Branch Engine (PostgreSQL) and machine-to-machine n8n Telegram automation.

RootTrace remains the single source of truth; n8n acts strictly as an external workflow
orchestrator. Telegram chat_ids/targets are encrypted at rest via Fernet in `rt_connections`
(`habit_channel_links`) and never stored inside `rt_workspace` or `sent_payload` audit logs.
"""

import hmac
import json
import os
import re
import secrets
import statistics
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from datetime import date as DateValue
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, Header, HTTPException, Response
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

from backend.analysis.baselines import get_baseline
from backend.analysis.series import OPS
from backend.auth.database import get_connection as get_auth_connection
from backend.auth.dependencies import CurrentUser, get_current_user
from backend.data.db import Connection, connect, dumps, initialize, loads
from backend.data.metrics import METRICS
from backend.data.store import health_connection
from backend.integrations.branches import _connect as _workspace_connect
from backend.integrations.google_health import _open, _seal
from backend.privacy.questions import is_red_flag, scrub_identifiers

router = APIRouter(tags=["habits & n8n automation"])
User = Annotated[CurrentUser, Depends(get_current_user)]

WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
SUPPORTED_HABIT_METRICS = (
    "steps",
    "exercise_min",
    "resting_hr_bpm",
    "sleep_min",
    "hrv_ms",
    "active_energy_kcal",
    "distance_km",
    "water_ml",
    "screen_late_min",
    "caffeine_pm",
    "lights_out",
)
DEFAULT_MONITORED_METRICS = ["steps", "exercise_min", "resting_hr_bpm", "sleep_min"]
DEFAULT_SCHEDULE_DAYS = ["mon", "tue", "wed", "thu", "fri"]
CAUSALITY_NOTE = "Observed change during habit period — not proven causal effect."
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
AUTO_TARGET_BY_UNIT: dict[str, tuple[str, str]] = {
    "steps": ("steps", ">="),
    "km": ("distance_km", ">="),
    "ml": ("water_ml", ">="),
    "kcal": ("active_energy_kcal", ">="),
}

CHANNEL_LINKS_SCHEMA = """
CREATE TABLE IF NOT EXISTS habit_channel_links (
    user_id TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('telegram', 'whatsapp', 'email')),
    target_enc TEXT NOT NULL,
    target_masked TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, channel)
);
"""

HABITS_SCHEMA = """
CREATE TABLE IF NOT EXISTS workspace_habits (
    branch_id TEXT PRIMARY KEY REFERENCES workspace_branches(id),
    user_id TEXT NOT NULL,
    habit_name TEXT NOT NULL,
    target_value DOUBLE PRECISION NOT NULL CHECK (target_value > 0),
    target_unit TEXT NOT NULL,
    target_metric TEXT,
    target_op TEXT CHECK (target_op IS NULL OR target_op IN ('>=', '<=', '==')),
    frequency_per_week INTEGER NOT NULL DEFAULT 5 CHECK (frequency_per_week BETWEEN 1 AND 7),
    schedule_days TEXT NOT NULL DEFAULT '["mon","tue","wed","thu","fri"]',
    reminder_time TEXT NOT NULL DEFAULT '18:00',
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    channel TEXT NOT NULL DEFAULT 'telegram' CHECK (channel IN ('telegram', 'whatsapp', 'email', 'none')),
    n8n_enabled INTEGER NOT NULL DEFAULT 1 CHECK (n8n_enabled IN (0, 1)),
    source_branch_id TEXT,
    source_knowledge_id TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'discontinued')),
    monitored_metrics TEXT NOT NULL DEFAULT '["steps","exercise_min","resting_hr_bpm","sleep_min"]',
    baseline_snapshot TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workspace_habits_owner ON workspace_habits(user_id, status);

CREATE TABLE IF NOT EXISTS workspace_habit_check_ins (
    branch_id TEXT NOT NULL REFERENCES workspace_habits(branch_id),
    date TEXT NOT NULL,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('done', 'skipped', 'auto_verified')),
    source TEXT NOT NULL CHECK (source IN ('ui', 'n8n_telegram', 'n8n_whatsapp', 'biometric')),
    evidence_record_id TEXT,
    logged_at TEXT NOT NULL,
    PRIMARY KEY (branch_id, date)
);

CREATE TABLE IF NOT EXISTS workspace_habit_notifications (
    id TEXT PRIMARY KEY,
    branch_id TEXT NOT NULL REFERENCES workspace_habits(branch_id),
    user_id TEXT NOT NULL,
    scheduled_date TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('primary', 'followup', 'test')),
    idempotency_key TEXT NOT NULL UNIQUE,
    channel TEXT NOT NULL,
    done_token TEXT NOT NULL UNIQUE,
    skip_token TEXT NOT NULL UNIQUE,
    token_expires_at TEXT NOT NULL,
    delivery_status TEXT NOT NULL CHECK (delivery_status IN ('dispatched', 'replied', 'failed')),
    sent_payload TEXT NOT NULL,
    dispatched_at TEXT NOT NULL,
    responded_at TEXT,
    error_code TEXT
);
CREATE INDEX IF NOT EXISTS workspace_habit_notifications_branch
    ON workspace_habit_notifications(branch_id, dispatched_at DESC);
"""


def _connections_db() -> Connection:
    conn = connect("connections")
    try:
        initialize(conn, "habit_channel_links", CHANNEL_LINKS_SCHEMA)
        conn.commit()
        return conn
    except BaseException:
        conn.close()
        raise


def _habits_db() -> Connection:
    # _workspace_connect initializes workspace_branches (FK target) & workspace_knowledge first.
    conn = _workspace_connect()
    try:
        initialize(conn, "workspace_habits", HABITS_SCHEMA)
        conn.commit()
        return conn
    except BaseException:
        conn.close()
        raise


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _now_for_tz(tz_name: str) -> datetime:
    return _now_utc().astimezone(ZoneInfo(tz_name))


def _utc_iso(moment: datetime | None = None) -> str:
    return (moment or _now_utc()).astimezone(timezone.utc).isoformat()


def _mask_target(target: str) -> str:
    clean = target.strip()
    if len(clean) <= 4:
        return "••••"
    return "••••" + clean[-4:]


def _available_metrics() -> list[dict]:
    return [
        {"key": key, "title": METRICS[key].title, "unit": METRICS[key].unit}
        for key in SUPPORTED_HABIT_METRICS
    ]


class HabitConfigInput(BaseModel):
    habit_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    target_value: float = Field(gt=0)
    target_unit: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]
    target_metric: str | None = None
    target_op: Literal[">=", "<=", "=="] | None = None
    frequency_per_week: int = Field(default=5, ge=1, le=7)
    schedule_days: list[Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]] = Field(
        default_factory=lambda: list(DEFAULT_SCHEDULE_DAYS), min_length=1, max_length=7
    )
    reminder_time: str = "18:00"
    timezone: str = "Asia/Kolkata"
    channel: Literal["telegram", "whatsapp", "email", "none"] = "telegram"
    channel_target: str | None = Field(default=None, max_length=200)
    n8n_enabled: bool = True
    source_branch_id: str | None = Field(default=None, max_length=80)
    source_knowledge_id: str | None = Field(default=None, max_length=80)
    monitored_metrics: list[str] = Field(default_factory=lambda: list(DEFAULT_MONITORED_METRICS), max_length=12)

    @field_validator("target_unit")
    @classmethod
    def sanitize_unit(cls, value: str) -> str:
        clean = "".join(ch for ch in value if ch >= " " and ch != "\x7f").strip()
        clean = " ".join(clean.split())
        if not clean:
            raise ValueError("target_unit must be a non-empty unit.")
        if len(clean) > 32:
            raise ValueError("target_unit must be 32 characters or fewer.")
        return clean

    @field_validator("schedule_days")
    @classmethod
    def dedupe_days(cls, values: list[str]) -> list[str]:
        return list(dict.fromkeys(values))

    @field_validator("reminder_time")
    @classmethod
    def check_time(cls, value: str) -> str:
        clean = value.strip()
        if not TIME_RE.fullmatch(clean):
            raise ValueError("reminder_time must use 24-hour HH:MM format.")
        return clean

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, value: str) -> str:
        clean = value.strip()
        try:
            ZoneInfo(clean)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Unknown timezone '{clean}'.") from exc
        return clean

    @field_validator("monitored_metrics")
    @classmethod
    def check_monitored(cls, values: list[str]) -> list[str]:
        deduped = list(dict.fromkeys(values))
        if any(metric not in METRICS for metric in deduped):
            raise ValueError("monitored_metrics may only reference tracked metrics.")
        return deduped

    @model_validator(mode="after")
    def check_target_pair(self):
        if self.target_metric is not None:
            self.target_metric = self.target_metric.strip() or None
        if self.target_metric is None and self.target_op is None:
            unit = self.target_unit.strip().lower()
            inferred = AUTO_TARGET_BY_UNIT.get(unit)
            if inferred is None and unit == "minutes" and "exercise_min" in self.monitored_metrics:
                inferred = ("exercise_min", ">=")
            if inferred is not None:
                self.target_metric, self.target_op = inferred
        if self.target_metric is not None and self.target_metric not in METRICS:
            raise ValueError(f"Unsupported target_metric '{self.target_metric}'.")
        if bool(self.target_metric) != bool(self.target_op):
            raise ValueError("target_metric and target_op must either both be set or both omitted.")
        return self


class HabitCheckInInput(BaseModel):
    date: DateValue | None = None
    status: Literal["done", "skipped"]


class HabitStatusInput(BaseModel):
    status: Literal["active", "paused", "completed", "discontinued"]


class N8nCallbackInput(BaseModel):
    callback_data: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
    channel: Literal["telegram", "whatsapp"] = "telegram"


def verify_n8n_secret(x_roottrace_secret: str = Header(default="")) -> None:
    """Authenticate machine-to-machine requests from n8n via shared X-RootTrace-Secret header."""
    load_dotenv()
    expected = os.environ.get("ROOTTRACE_N8N_SECRET", "").strip()
    if not expected:
        raise HTTPException(503, "ROOTTRACE_N8N_SECRET is not configured.")
    if not x_roottrace_secret or not hmac.compare_digest(x_roottrace_secret, expected):
        raise HTTPException(401, "Invalid n8n automation secret.")


def _load_branch_payload(conn: Connection, user_id: str, branch_id: str, *, require_open: bool = False) -> dict:
    row = conn.execute(
        "SELECT payload FROM workspace_branches WHERE user_id = %s AND id = %s",
        (user_id, branch_id),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "Branch not found.")
    payload = json.loads(row["payload"])
    if payload.get("branch_type") != "habit":
        raise HTTPException(409, "Habit configuration is only supported for habit branches.")
    if require_open and payload.get("lifecycle", "open") != "open":
        raise HTTPException(409, "This branch is closed.")
    return payload


def _load_habit(conn: Connection, user_id: str, branch_id: str):
    return conn.execute(
        "SELECT * FROM workspace_habits WHERE user_id = %s AND branch_id = %s",
        (user_id, branch_id),
    ).fetchone()


def _save_channel_link(user_id: str, channel: str, raw_target: str, now_iso: str) -> tuple[str, str]:
    sealed = _seal(raw_target)
    masked = _mask_target(raw_target)
    with closing(_connections_db()) as cconn, cconn:
        cconn.execute(
            """
            INSERT INTO habit_channel_links (user_id, channel, target_enc, target_masked, updated_at)
            VALUES (%s, %s, %s, %s, %s)
            ON CONFLICT (user_id, channel) DO UPDATE SET
                target_enc = excluded.target_enc,
                target_masked = excluded.target_masked,
                updated_at = excluded.updated_at
            """,
            (user_id, channel, sealed, masked, now_iso),
        )
    return sealed, masked


def _get_channel_link(user_id: str, channel: str) -> tuple[str | None, str | None]:
    if channel == "none":
        return None, None
    with closing(_connections_db()) as cconn:
        row = cconn.execute(
            "SELECT target_enc, target_masked FROM habit_channel_links WHERE user_id = %s AND channel = %s",
            (user_id, channel),
        ).fetchone()
    if row is None:
        return None, None
    return _open(row["target_enc"]), row["target_masked"]


def _capture_baseline_snapshot(
    user: CurrentUser,
    monitored_metrics: list[str],
    existing_snapshot: dict | None = None,
    created_day: date | None = None,
) -> dict:
    snapshot = dict(existing_snapshot or {})
    missing_metrics = [m for m in monitored_metrics if m not in snapshot]
    if not missing_metrics:
        return snapshot
    with health_connection(user) as (hconn, clock, _):
        if created_day is None:
            anchor = clock
        elif user.is_demo:
            anchor = min(created_day, clock)
        else:
            anchor = min(created_day, clock + timedelta(days=1))
        for metric in missing_metrics:
            info = METRICS[metric]
            base = get_baseline(hconn, metric, anchor, clock=clock)
            if base is None:
                snapshot[metric] = {
                    "median": None,
                    "n": 0,
                    "unit": info.unit,
                    "label": info.title,
                    "missing": True,
                    "reason": "Fewer than 7 synced baseline observations",
                }
            else:
                snapshot[metric] = {
                    "median": round(float(base["median"]), 2),
                    "n": int(base["n"]),
                    "unit": info.unit,
                    "label": info.title,
                    "missing": False,
                    "reason": None,
                }
    return snapshot


def _try_auto_verify(user: CurrentUser, habit, scheduled_date: str) -> bool:
    """Verify completion from synced health observations if target_metric & target_op are set."""
    metric = habit["target_metric"]
    op = habit["target_op"]
    if not metric or not op or metric not in METRICS or op not in OPS:
        return False

    with health_connection(user) as (hconn, _clock, _):
        obs = hconn.execute(
            "SELECT id, value FROM observations WHERE metric = %s AND date = %s AND is_excluded = 0 ORDER BY id LIMIT 1",
            (metric, scheduled_date),
        ).fetchone()
    if obs is None:
        return False
    if not OPS[op](float(obs["value"]), float(habit["target_value"])):
        return False

    with closing(_habits_db()) as conn, conn:
        conn.execute(
            """
            INSERT INTO workspace_habit_check_ins (
                branch_id, date, user_id, status, source, evidence_record_id, logged_at
            ) VALUES (%s, %s, %s, 'auto_verified', 'biometric', %s, %s)
            ON CONFLICT (branch_id, date) DO NOTHING
            """,
            (habit["branch_id"], scheduled_date, habit["user_id"], obs["id"], _utc_iso()),
        )
        row = conn.execute(
            "SELECT status FROM workspace_habit_check_ins WHERE branch_id = %s AND date = %s",
            (habit["branch_id"], scheduled_date),
        ).fetchone()
    return row is not None and row["status"] == "auto_verified"


def _compute_streak_and_adherence(
    conn: Connection,
    habit,
    today: date,
) -> tuple[int, int | None, list[dict]]:
    rows = conn.execute(
        "SELECT date, status, source, evidence_record_id FROM workspace_habit_check_ins WHERE branch_id = %s ORDER BY date",
        (habit["branch_id"],),
    ).fetchall()
    by_date = {row["date"]: dict(row) for row in rows}
    schedule = set(loads(habit["schedule_days"], DEFAULT_SCHEDULE_DAYS))
    tz = ZoneInfo(habit["timezone"])
    created_day = datetime.fromisoformat(habit["created_at"]).astimezone(tz).date()

    # Walk backward from today (or yesterday if today has no logged entry yet).
    streak = 0
    if by_date:
        earliest_day = min(created_day, date.fromisoformat(min(by_date)))
        today_entry = by_date.get(today.isoformat())
        if today_entry and today_entry["status"] in ("done", "auto_verified"):
            cursor = today
        elif today_entry and today_entry["status"] == "skipped":
            cursor = earliest_day - timedelta(days=1)  # broken today
        else:
            cursor = today - timedelta(days=1)

        while cursor >= earliest_day:
            entry = by_date.get(cursor.isoformat())
            if entry is not None:
                if entry["status"] in ("done", "auto_verified"):
                    streak += 1
                else:
                    break
            elif WEEKDAYS[cursor.weekday()] in schedule:
                break
            cursor -= timedelta(days=1)

    elapsed_scheduled = 0
    cursor = created_day
    while cursor <= today:
        if WEEKDAYS[cursor.weekday()] in schedule:
            elapsed_scheduled += 1
        cursor += timedelta(days=1)

    if elapsed_scheduled == 0:
        adherence_pct = None
    else:
        completed = sum(
            1
            for d_str, entry in by_date.items()
            if created_day.isoformat() <= d_str <= today.isoformat()
            and entry["status"] in ("done", "auto_verified")
        )
        adherence_pct = min(100, round(100 * completed / elapsed_scheduled))

    check_ins_14d = []
    for offset in range(13, -1, -1):
        day = today - timedelta(days=offset)
        day_iso = day.isoformat()
        wd = WEEKDAYS[day.weekday()]
        entry = by_date.get(day_iso)
        if day < created_day and entry is None:
            scheduled = False
            day_status = "before_start"
        else:
            scheduled = wd in schedule
            day_status = entry["status"] if entry else ("pending" if scheduled else "unscheduled")
        check_ins_14d.append({
            "date": day_iso,
            "weekday": wd,
            "scheduled": scheduled,
            "status": day_status,
            "source": entry["source"] if entry else None,
            "evidence_record_id": entry["evidence_record_id"] if entry else None,
        })

    return streak, adherence_pct, check_ins_14d


def _metric_comparisons(
    user: CurrentUser,
    monitored_metrics: list[str],
    baseline_snapshot: dict,
    created_day: date,
) -> tuple[list[dict], list[str]]:
    comparisons = []
    missing_metrics = []
    with health_connection(user) as (hconn, clock, _):
        start_day = min(created_day, clock) if user.is_demo else created_day
        since = start_day.isoformat()
        until = clock.isoformat()
        for metric in monitored_metrics:
            info = METRICS[metric]
            base = baseline_snapshot.get(metric) or {
                "median": None,
                "n": 0,
                "unit": info.unit,
                "label": info.title,
                "missing": True,
                "reason": "Fewer than 7 synced baseline observations",
            }
            if since <= until:
                rows = hconn.execute(
                    "SELECT value FROM observations WHERE metric = %s AND is_excluded = 0 AND date >= %s AND date <= %s",
                    (metric, since, until),
                ).fetchall()
                recent_vals = [float(r["value"]) for r in rows]
            else:
                recent_vals = []

            if len(recent_vals) >= 1:
                current_median = round(float(statistics.median(recent_vals)), 2)
                delta = round(current_median - float(base["median"]), 2) if base.get("median") is not None else None
                reason = base.get("reason")
            else:
                current_median = None
                delta = None
                reason = base.get("reason") or "Tracking started today — waiting for synced readings from start date"

            is_missing = base.get("median") is None or current_median is None
            if is_missing:
                missing_metrics.append(metric)
            comparisons.append({
                "metric": metric,
                "label": info.title,
                "unit": info.unit,
                "baseline_median": base.get("median"),
                "baseline_n": int(base.get("n") or 0),
                "current_median": current_median,
                "current_n": len(recent_vals),
                "delta": delta,
                "missing": is_missing,
                "reason": reason,
            })
    return comparisons, missing_metrics


def _build_outbound_payload(
    habit,
    user: CurrentUser,
    notification_id: str,
    scheduled_date: str,
    chat_id: str,
    target_masked: str,
    done_token: str,
    skip_token: str,
) -> tuple[dict, dict]:
    scrubbed_name = scrub_identifiers(habit["habit_name"], user.full_name, user.email)
    val = float(habit["target_value"])
    val_str = str(int(val)) if val.is_integer() else str(val)
    unit = habit["target_unit"]
    outbound = {
        "notification_id": notification_id,
        "branch_id": habit["branch_id"],
        "habit_name": scrubbed_name,
        "target_summary": f"{val_str} {unit} · {habit['frequency_per_week']} days/week",
        "scheduled_date": scheduled_date,
        "channel": habit["channel"],
        "chat_id": chat_id,
        "message_text": (
            f"RootTrace Habit Check-In\n\n"
            f"{scrubbed_name} ({val_str} {unit})\n"
            f"Have you completed today's target?"
        ),
        "done_callback_data": done_token,
        "skip_callback_data": skip_token,
    }
    audit_copy = {**outbound, "chat_id": target_masked}
    return outbound, audit_copy


def _format_notification_row(row) -> dict:
    return {
        "id": row["id"],
        "branch_id": row["branch_id"],
        "scheduled_date": row["scheduled_date"],
        "kind": row["kind"],
        "channel": row["channel"],
        "delivery_status": row["delivery_status"],
        "dispatched_at": row["dispatched_at"],
        "responded_at": row["responded_at"],
        "error_code": row["error_code"],
        "sent_payload": loads(row["sent_payload"], {}),
    }


def _build_habit_response(conn: Connection, user: CurrentUser, habit) -> dict:
    today_local = _now_for_tz(habit["timezone"]).date()
    today_iso = today_local.isoformat()
    if habit["status"] == "active":
        existing_today = conn.execute(
            "SELECT 1 FROM workspace_habit_check_ins WHERE branch_id = %s AND date = %s",
            (habit["branch_id"], today_iso),
        ).fetchone()
        if existing_today is None:
            _try_auto_verify(user, habit, today_iso)

    streak_days, adherence_pct, check_ins_14d = _compute_streak_and_adherence(conn, habit, today_local)
    monitored = loads(habit["monitored_metrics"], DEFAULT_MONITORED_METRICS)
    baseline_snapshot = loads(habit["baseline_snapshot"], {})
    created_day = datetime.fromisoformat(habit["created_at"]).astimezone(ZoneInfo(habit["timezone"])).date()
    comparisons, missing_metrics = _metric_comparisons(user, monitored, baseline_snapshot, created_day)
    _, target_masked = _get_channel_link(user.id, habit["channel"])

    notif_rows = conn.execute(
        "SELECT * FROM workspace_habit_notifications WHERE branch_id = %s ORDER BY dispatched_at DESC LIMIT 10",
        (habit["branch_id"],),
    ).fetchall()

    return {
        "configured": True,
        "branch_id": habit["branch_id"],
        "config": {
            "branch_id": habit["branch_id"],
            "habit_name": habit["habit_name"],
            "target_value": habit["target_value"],
            "target_unit": habit["target_unit"],
            "target_metric": habit["target_metric"],
            "target_op": habit["target_op"],
            "frequency_per_week": int(habit["frequency_per_week"]),
            "schedule_days": loads(habit["schedule_days"], DEFAULT_SCHEDULE_DAYS),
            "reminder_time": habit["reminder_time"],
            "timezone": habit["timezone"],
            "channel": habit["channel"],
            "channel_target_masked": target_masked,
            "n8n_enabled": bool(habit["n8n_enabled"]),
            "source_branch_id": habit["source_branch_id"],
            "source_knowledge_id": habit["source_knowledge_id"],
            "status": habit["status"],
            "monitored_metrics": monitored,
            "baseline_snapshot": baseline_snapshot,
            "created_at": habit["created_at"],
            "updated_at": habit["updated_at"],
        },
        "streak_days": streak_days,
        "adherence_pct": adherence_pct,
        "today_status": check_ins_14d[-1]["status"],
        "check_ins_14d": check_ins_14d,
        "metric_comparisons": comparisons,
        "missing_data": bool(missing_metrics),
        "missing_data_metrics": missing_metrics,
        "notifications": [_format_notification_row(r) for r in notif_rows],
        "causality_note": CAUSALITY_NOTE,
        "available_metrics": _available_metrics(),
    }


@router.get("/api/branches/{branch_id}/habit")
def get_branch_habit(branch_id: str, user: User, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    with closing(_habits_db()) as conn:
        _load_branch_payload(conn, user.id, branch_id)
        habit = _load_habit(conn, user.id, branch_id)
        if habit is None:
            return {
                "configured": False,
                "branch_id": branch_id,
                "available_metrics": _available_metrics(),
            }
        return _build_habit_response(conn, user, habit)


@router.put("/api/branches/{branch_id}/habit")
def upsert_branch_habit(branch_id: str, body: HabitConfigInput, user: User, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    if is_red_flag(body.habit_name):
        raise HTTPException(
            422,
            "See a doctor now, or call 112 in an emergency. RootTrace cannot schedule habits for emergency symptoms.",
        )

    now_iso = _utc_iso()
    if body.channel_target is not None:
        raw_target = body.channel_target.strip()
        if raw_target and "••••" not in raw_target:
            if body.channel == "none":
                raise HTTPException(422, "Choose telegram, whatsapp, or email before saving a channel target.")
            _save_channel_link(user.id, body.channel, raw_target, now_iso)

    with closing(_habits_db()) as conn, conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (user.id,))
        _load_branch_payload(conn, user.id, branch_id, require_open=True)
        existing = _load_habit(conn, user.id, branch_id)
        existing_snapshot = loads(existing["baseline_snapshot"], {}) if existing is not None else None
        created_at_iso = existing["created_at"] if existing is not None else now_iso
        created_day = datetime.fromisoformat(created_at_iso).astimezone(ZoneInfo(body.timezone)).date()
        snapshot = _capture_baseline_snapshot(user, body.monitored_metrics, existing_snapshot, created_day=created_day)

        if existing is None:
            conn.execute(
                """
                INSERT INTO workspace_habits (
                    branch_id, user_id, habit_name, target_value, target_unit, target_metric, target_op,
                    frequency_per_week, schedule_days, reminder_time, timezone, channel, n8n_enabled,
                    source_branch_id, source_knowledge_id, status, monitored_metrics, baseline_snapshot,
                    created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'active', %s, %s, %s, %s)
                """,
                (
                    branch_id,
                    user.id,
                    body.habit_name,
                    float(body.target_value),
                    body.target_unit,
                    body.target_metric,
                    body.target_op,
                    body.frequency_per_week,
                    dumps(body.schedule_days),
                    body.reminder_time,
                    body.timezone,
                    body.channel,
                    int(body.n8n_enabled),
                    body.source_branch_id,
                    body.source_knowledge_id,
                    dumps(body.monitored_metrics),
                    dumps(snapshot),
                    now_iso,
                    now_iso,
                ),
            )
        else:
            conn.execute(
                """
                UPDATE workspace_habits SET
                    habit_name = %s, target_value = %s, target_unit = %s, target_metric = %s,
                    target_op = %s, frequency_per_week = %s, schedule_days = %s, reminder_time = %s,
                    timezone = %s, channel = %s, n8n_enabled = %s, source_branch_id = %s,
                    source_knowledge_id = %s, monitored_metrics = %s, baseline_snapshot = %s,
                    updated_at = %s
                WHERE branch_id = %s AND user_id = %s
                """,
                (
                    body.habit_name,
                    float(body.target_value),
                    body.target_unit,
                    body.target_metric,
                    body.target_op,
                    body.frequency_per_week,
                    dumps(body.schedule_days),
                    body.reminder_time,
                    body.timezone,
                    body.channel,
                    int(body.n8n_enabled),
                    body.source_branch_id,
                    body.source_knowledge_id,
                    dumps(body.monitored_metrics),
                    dumps(snapshot),
                    now_iso,
                    branch_id,
                    user.id,
                ),
            )

    with closing(_habits_db()) as conn:
        habit = _load_habit(conn, user.id, branch_id)
        return _build_habit_response(conn, user, habit)


@router.post("/api/branches/{branch_id}/habit/check-ins")
def log_habit_check_in(branch_id: str, body: HabitCheckInInput, user: User, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    with closing(_habits_db()) as conn, conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (user.id,))
        _load_branch_payload(conn, user.id, branch_id, require_open=True)
        habit = _load_habit(conn, user.id, branch_id)
        if habit is None:
            raise HTTPException(404, "Configure this habit before logging check-ins.")
        today_local = _now_for_tz(habit["timezone"]).date()
        target_day = body.date or today_local
        if target_day > today_local:
            raise HTTPException(422, "Cannot log a habit check-in for a future date.")
        day_iso = target_day.isoformat()
        existing = conn.execute(
            "SELECT status FROM workspace_habit_check_ins WHERE branch_id = %s AND date = %s",
            (branch_id, day_iso),
        ).fetchone()
        if existing is not None and existing["status"] == "auto_verified":
            raise HTTPException(409, "This day is already biometrically auto-verified.")
        conn.execute(
            """
            INSERT INTO workspace_habit_check_ins (
                branch_id, date, user_id, status, source, evidence_record_id, logged_at
            ) VALUES (%s, %s, %s, %s, 'ui', NULL, %s)
            ON CONFLICT (branch_id, date) DO UPDATE SET
                status = excluded.status,
                source = 'ui',
                evidence_record_id = NULL,
                logged_at = excluded.logged_at
            """,
            (branch_id, day_iso, user.id, body.status, _utc_iso()),
        )

    with closing(_habits_db()) as conn:
        habit = _load_habit(conn, user.id, branch_id)
        return _build_habit_response(conn, user, habit)


@router.post("/api/branches/{branch_id}/habit/status")
def update_habit_status(branch_id: str, body: HabitStatusInput, user: User, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    with closing(_habits_db()) as conn, conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (user.id,))
        _load_branch_payload(conn, user.id, branch_id, require_open=True)
        habit = _load_habit(conn, user.id, branch_id)
        if habit is None:
            raise HTTPException(404, "Habit configuration not found.")
        conn.execute(
            "UPDATE workspace_habits SET status = %s, updated_at = %s WHERE branch_id = %s AND user_id = %s",
            (body.status, _utc_iso(), branch_id, user.id),
        )

    with closing(_habits_db()) as conn:
        habit = _load_habit(conn, user.id, branch_id)
        return _build_habit_response(conn, user, habit)


@router.post("/api/branches/{branch_id}/habit/nudge-now")
def nudge_habit_now(branch_id: str, user: User, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    load_dotenv()
    webhook_url = os.environ.get("N8N_NUDGE_WEBHOOK_URL", "").strip()
    secret = os.environ.get("ROOTTRACE_N8N_SECRET", "").strip()
    if not webhook_url or not secret:
        raise HTTPException(503, "Set N8N_NUDGE_WEBHOOK_URL and ROOTTRACE_N8N_SECRET to send nudges.")

    with closing(_habits_db()) as conn:
        _load_branch_payload(conn, user.id, branch_id, require_open=True)
        habit = _load_habit(conn, user.id, branch_id)
        if habit is None:
            raise HTTPException(404, "Configure this habit before sending a test nudge.")
        if habit["channel"] == "none":
            raise HTTPException(422, "Select a reminder channel before sending a nudge.")

    chat_id, target_masked = _get_channel_link(user.id, habit["channel"])
    if not chat_id or not target_masked:
        raise HTTPException(422, f"Link a {habit['channel']} destination first.")

    scheduled_date = _now_for_tz(habit["timezone"]).date().isoformat()
    notif_id = "hn_" + secrets.token_hex(8)
    done_token = "rt:d:" + secrets.token_urlsafe(12)
    skip_token = "rt:s:" + secrets.token_urlsafe(12)
    now_utc = _now_utc()
    dispatched_at = now_utc.isoformat()
    expires_at = (now_utc + timedelta(hours=24)).isoformat()
    idem_key = f"{branch_id}:{scheduled_date}:test:{secrets.token_hex(4)}"

    outbound, audit_copy = _build_outbound_payload(
        habit, user, notif_id, scheduled_date, chat_id, target_masked, done_token, skip_token
    )

    with closing(_habits_db()) as conn, conn:
        conn.execute(
            """
            INSERT INTO workspace_habit_notifications (
                id, branch_id, user_id, scheduled_date, kind, idempotency_key, channel,
                done_token, skip_token, token_expires_at, delivery_status, sent_payload, dispatched_at
            ) VALUES (%s, %s, %s, %s, 'test', %s, %s, %s, %s, %s, 'dispatched', %s, %s)
            """,
            (
                notif_id,
                branch_id,
                user.id,
                scheduled_date,
                idem_key,
                habit["channel"],
                done_token,
                skip_token,
                expires_at,
                dumps(audit_copy),
                dispatched_at,
            ),
        )

    error_code = None
    try:
        resp = httpx.post(
            webhook_url,
            json=outbound,
            headers={"X-RootTrace-Secret": secret},
            timeout=8.0,
        )
        if not 200 <= resp.status_code < 300:
            error_code = f"http_{resp.status_code}"
    except httpx.HTTPError as exc:
        error_code = type(exc).__name__[:40]

    if error_code:
        with closing(_habits_db()) as conn, conn:
            conn.execute(
                "UPDATE workspace_habit_notifications SET delivery_status = 'failed', error_code = %s WHERE id = %s",
                (error_code, notif_id),
            )
        raise HTTPException(502, f"n8n webhook delivery failed ({error_code}).")

    with closing(_habits_db()) as conn:
        notif = conn.execute(
            "SELECT * FROM workspace_habit_notifications WHERE id = %s",
            (notif_id,),
        ).fetchone()
        habit_latest = _load_habit(conn, user.id, branch_id)
        return {
            "dispatched": True,
            "notification": _format_notification_row(notif),
            "habit": _build_habit_response(conn, user, habit_latest),
        }


def _lookup_auth_user(user_id: str) -> CurrentUser | None:
    with get_auth_connection() as aconn:
        row = aconn.execute(
            "SELECT id, full_name, email, data_source, is_demo FROM users WHERE id = %s",
            (user_id,),
        ).fetchone()
    if row is None:
        return None
    return CurrentUser(
        id=row["id"],
        full_name=row["full_name"],
        email=row["email"],
        data_source=row["data_source"],
        is_demo=bool(row["is_demo"]),
    )


@router.get("/api/automation/habits/due", dependencies=[Depends(verify_n8n_secret)])
def get_due_habit_reminders(response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    due: list[dict] = []

    with closing(_habits_db()) as conn:
        habits = conn.execute(
            """
            SELECT h.*
            FROM workspace_habits h
            JOIN workspace_branches b ON b.id = h.branch_id
            WHERE h.status = 'active'
              AND h.n8n_enabled = 1
              AND h.channel != 'none'
              AND b.payload::jsonb ->> 'lifecycle' IS DISTINCT FROM 'resolved'
              AND b.payload::jsonb ->> 'lifecycle' IS DISTINCT FROM 'dissolved'
            """
        ).fetchall()

    for habit in habits:
        now_local = _now_for_tz(habit["timezone"])
        scheduled_date = now_local.date().isoformat()
        weekday = WEEKDAYS[now_local.weekday()]
        schedule = set(loads(habit["schedule_days"], DEFAULT_SCHEDULE_DAYS))
        if weekday not in schedule:
            continue
        if now_local.strftime("%H:%M") < habit["reminder_time"]:
            continue

        idem_key = f"{habit['branch_id']}:{scheduled_date}:primary"
        with closing(_habits_db()) as conn:
            has_checkin = conn.execute(
                "SELECT 1 FROM workspace_habit_check_ins WHERE branch_id = %s AND date = %s",
                (habit["branch_id"], scheduled_date),
            ).fetchone()
            has_notif = conn.execute(
                "SELECT 1 FROM workspace_habit_notifications WHERE idempotency_key = %s",
                (idem_key,),
            ).fetchone()
        if has_checkin or has_notif:
            continue

        user_obj = _lookup_auth_user(habit["user_id"])
        if user_obj is None:
            continue
        if _try_auto_verify(user_obj, habit, scheduled_date):
            continue

        chat_id, target_masked = _get_channel_link(habit["user_id"], habit["channel"])
        if not chat_id or not target_masked:
            continue

        notif_id = "hn_" + secrets.token_hex(8)
        done_token = "rt:d:" + secrets.token_urlsafe(12)
        skip_token = "rt:s:" + secrets.token_urlsafe(12)
        now_utc = _now_utc()
        dispatched_at = now_utc.isoformat()
        expires_at = (now_utc + timedelta(hours=24)).isoformat()

        outbound, audit_copy = _build_outbound_payload(
            habit, user_obj, notif_id, scheduled_date, chat_id, target_masked, done_token, skip_token
        )

        with closing(_habits_db()) as conn, conn:
            conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (idem_key,))
            inserted = conn.execute(
                """
                INSERT INTO workspace_habit_notifications (
                    id, branch_id, user_id, scheduled_date, kind, idempotency_key, channel,
                    done_token, skip_token, token_expires_at, delivery_status, sent_payload, dispatched_at
                ) VALUES (%s, %s, %s, %s, 'primary', %s, %s, %s, %s, %s, 'dispatched', %s, %s)
                ON CONFLICT (idempotency_key) DO NOTHING RETURNING id
                """,
                (
                    notif_id,
                    habit["branch_id"],
                    habit["user_id"],
                    scheduled_date,
                    idem_key,
                    habit["channel"],
                    done_token,
                    skip_token,
                    expires_at,
                    dumps(audit_copy),
                    dispatched_at,
                ),
            ).fetchone()
        if inserted is not None:
            due.append(outbound)

    return {
        "due": due,
        "evaluated_at": _utc_iso(),
    }


@router.post("/api/automation/habits/callback", dependencies=[Depends(verify_n8n_secret)])
def handle_habit_callback(body: N8nCallbackInput, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    now_utc = _now_utc()
    now_iso = now_utc.isoformat()

    with closing(_habits_db()) as conn, conn:
        notif = conn.execute(
            "SELECT * FROM workspace_habit_notifications WHERE done_token = %s OR skip_token = %s",
            (body.callback_data, body.callback_data),
        ).fetchone()
        if notif is None:
            raise HTTPException(404, "Unknown habit check-in callback token.")
        if notif["token_expires_at"] <= now_iso:
            raise HTTPException(410, "Habit check-in callback token has expired.")

        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (notif["user_id"],))
        requested_status = "done" if body.callback_data == notif["done_token"] else "skipped"
        source = f"n8n_{body.channel}"

        existing = conn.execute(
            "SELECT status FROM workspace_habit_check_ins WHERE branch_id = %s AND date = %s",
            (notif["branch_id"], notif["scheduled_date"]),
        ).fetchone()
        # The latest tap wins over an earlier manual or Telegram answer, the same as the website's
        # own check-in route; a biometrically auto-verified day is never overwritten. Tapping the
        # same button twice is a replay and changes nothing.
        already_logged = existing is not None and existing["status"] in (requested_status, "auto_verified")
        if not already_logged:
            conn.execute(
                """
                INSERT INTO workspace_habit_check_ins (
                    branch_id, date, user_id, status, source, evidence_record_id, logged_at
                ) VALUES (%s, %s, %s, %s, %s, NULL, %s)
                ON CONFLICT (branch_id, date) DO UPDATE SET
                    status = excluded.status,
                    source = excluded.source,
                    evidence_record_id = NULL,
                    logged_at = excluded.logged_at
                WHERE workspace_habit_check_ins.status <> 'auto_verified'
                """,
                (
                    notif["branch_id"],
                    notif["scheduled_date"],
                    notif["user_id"],
                    requested_status,
                    source,
                    now_iso,
                ),
            )

        saved_ci = conn.execute(
            "SELECT status FROM workspace_habit_check_ins WHERE branch_id = %s AND date = %s",
            (notif["branch_id"], notif["scheduled_date"]),
        ).fetchone()
        effective_status = saved_ci["status"] if saved_ci else requested_status

        conn.execute(
            """
            UPDATE workspace_habit_notifications
            SET delivery_status = 'replied', responded_at = COALESCE(responded_at, %s)
            WHERE id = %s
            """,
            (now_iso, notif["id"]),
        )

        habit = conn.execute(
            "SELECT * FROM workspace_habits WHERE branch_id = %s",
            (notif["branch_id"],),
        ).fetchone()
        today_local = _now_for_tz(habit["timezone"]).date()
        streak_days, adherence_pct, _ = _compute_streak_and_adherence(conn, habit, today_local)

    user_obj = _lookup_auth_user(habit["user_id"])
    habit_name = (
        scrub_identifiers(habit["habit_name"], user_obj.full_name, user_obj.email)
        if user_obj is not None
        else habit["habit_name"]
    )
    status_word = "Done" if effective_status in ("done", "auto_verified") else "Skipped"
    day_word = "day" if streak_days == 1 else "days"
    adherence_segment = f" · Adherence: {adherence_pct}%." if adherence_pct is not None else "."
    reply_text = (
        f"✓ Logged {status_word} for {habit_name} ({notif['scheduled_date']}). "
        f"Streak: {streak_days} {day_word}{adherence_segment}"
    )

    return {
        "ok": True,
        "already_logged": already_logged,
        "branch_id": notif["branch_id"],
        "habit_name": habit_name,
        "date": notif["scheduled_date"],
        "status": effective_status,
        "streak_days": streak_days,
        "adherence_pct": adherence_pct,
        "reply_text": reply_text,
    }
