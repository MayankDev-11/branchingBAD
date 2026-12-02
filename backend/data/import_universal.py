"""Universal health data importer: Apple Health (.xml/.zip), Android Health Connect (.zip), and Generic CSV (.csv).

Also provides smart continuation-vs-replacement detection (`mode="auto" | "merge" | "replace"`):
- Different sources (e.g. Apple Health + CSV + Google Health) always merge cleanly.
- Same source with overlapping or contiguous dates (<= 30 day gap) merges as a continuation.
- Same source with completely disjoint dates (> 30 day gap) automatically replaces old rows from that source.
- Explicit `mode="replace"` wipes prior health records; `mode="merge"` always merges.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import re
import shutil
import sqlite3
import tempfile
import zipfile
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Literal

from defusedxml.ElementTree import iterparse
from psycopg2.extras import execute_values

from backend.data.db import Connection, init_schema
from backend.data.import_apple_health import (
    IST,
    PLAUSIBLE,
    USED_TYPES,
    _next_numbers,
    import_export as import_apple_health_export,
)
from backend.data.metrics import METRICS

ImportMode = Literal["auto", "merge", "replace"]
UploadKind = Literal["apple_health", "health_connect", "csv"]

MAX_MEMBER_BYTES = 250 * 1024 * 1024  # 250 MB safety cap for Health Connect DB / CSV extraction
CONTINUATION_GAP_DAYS = 30

# Columns stripped immediately so PII never touches PostgreSQL.
PII_COLUMNS = {
    "name", "full_name", "fullname", "first_name", "last_name", "email", "e_mail",
    "phone", "phone_number", "mobile", "dob", "date_of_birth", "birth_date", "birthday",
    "address", "street", "ssn", "aadhaar", "pan", "patient_name", "user_name", "username",
}

# Aliases mapping normalized CSV header -> (metric_key, unit_hint)
CSV_METRIC_ALIASES: dict[str, tuple[str, str | None]] = {
    "sleep": ("sleep_min", None),
    "sleep_min": ("sleep_min", "min"),
    "sleep_mins": ("sleep_min", "min"),
    "sleep_minutes": ("sleep_min", "min"),
    "sleep_duration": ("sleep_min", None),
    "sleep_duration_min": ("sleep_min", "min"),
    "sleep_duration_hours": ("sleep_min", "hr"),
    "sleep_hours": ("sleep_min", "hr"),
    "sleep_hr": ("sleep_min", "hr"),
    "sleep_hrs": ("sleep_min", "hr"),
    "hours_slept": ("sleep_min", "hr"),
    "lights_out": ("lights_out", "min"),
    "bedtime": ("lights_out", None),
    "steps": ("steps", "steps"),
    "step_count": ("steps", "steps"),
    "daily_steps": ("steps", "steps"),
    "water": ("water_ml", None),
    "water_ml": ("water_ml", "ml"),
    "hydration": ("water_ml", None),
    "hydration_ml": ("water_ml", "ml"),
    "water_l": ("water_ml", "l"),
    "water_liters": ("water_ml", "l"),
    "water_litres": ("water_ml", "l"),
    "hydration_l": ("water_ml", "l"),
    "caffeine_pm": ("caffeine_pm", "flag"),
    "late_caffeine": ("caffeine_pm", "flag"),
    "caffeine_after_4pm": ("caffeine_pm", "flag"),
    "caffeine": ("caffeine_pm", "flag"),
    "headache": ("headache", "flag"),
    "headaches": ("headache", "flag"),
    "migraine": ("headache", "flag"),
    "screen_late_min": ("screen_late_min", "min"),
    "late_screen_min": ("screen_late_min", "min"),
    "late_screen": ("screen_late_min", "min"),
    "screen_time_min": ("screen_late_min", "min"),
    "screen_time_late": ("screen_late_min", "min"),
    "mood": ("mood", "score"),
    "afternoon_energy": ("afternoon_energy", "score"),
    "energy": ("afternoon_energy", "score"),
    "energy_score": ("afternoon_energy", "score"),
    "hrv": ("hrv_ms", "ms"),
    "hrv_ms": ("hrv_ms", "ms"),
    "hrv_sdnn": ("hrv_ms", "ms"),
    "hrv_rmssd": ("hrv_ms", "ms"),
    "heart_rate_variability": ("hrv_ms", "ms"),
    "resting_hr": ("resting_hr_bpm", "bpm"),
    "resting_hr_bpm": ("resting_hr_bpm", "bpm"),
    "resting_heart_rate": ("resting_hr_bpm", "bpm"),
    "rhr": ("resting_hr_bpm", "bpm"),
    "heart_rate": ("heart_rate_bpm", "bpm"),
    "heart_rate_bpm": ("heart_rate_bpm", "bpm"),
    "avg_heart_rate": ("heart_rate_bpm", "bpm"),
    "hr": ("heart_rate_bpm", "bpm"),
    "bpm": ("heart_rate_bpm", "bpm"),
    "active_energy": ("active_energy_kcal", "kcal"),
    "active_energy_kcal": ("active_energy_kcal", "kcal"),
    "active_calories": ("active_energy_kcal", "kcal"),
    "calories_burned": ("active_energy_kcal", "kcal"),
    "active_kcal": ("active_energy_kcal", "kcal"),
    "basal_energy": ("basal_energy_kcal", "kcal"),
    "basal_energy_kcal": ("basal_energy_kcal", "kcal"),
    "resting_energy": ("basal_energy_kcal", "kcal"),
    "basal_calories": ("basal_energy_kcal", "kcal"),
    "bmr": ("basal_energy_kcal", "kcal"),
    "exercise_min": ("exercise_min", "min"),
    "exercise_minutes": ("exercise_min", "min"),
    "exercise": ("exercise_min", "min"),
    "workout_min": ("exercise_min", "min"),
    "workout_minutes": ("exercise_min", "min"),
    "active_minutes": ("exercise_min", "min"),
    "distance": ("distance_km", "km"),
    "distance_km": ("distance_km", "km"),
    "distance_m": ("distance_km", "m"),
    "distance_meters": ("distance_km", "m"),
    "distance_mi": ("distance_km", "mi"),
    "distance_miles": ("distance_km", "mi"),
    "stand_min": ("stand_min", "min"),
    "stand_minutes": ("stand_min", "min"),
    "standing_minutes": ("stand_min", "min"),
    "flights_climbed": ("flights_climbed", "flights"),
    "floors_climbed": ("flights_climbed", "flights"),
    "floors": ("flights_climbed", "flights"),
    "flights": ("flights_climbed", "flights"),
    "audio_db": ("audio_db", "dB"),
    "environmental_audio": ("audio_db", "dB"),
    "noise_db": ("audio_db", "dB"),
    "vo2_max": ("vo2_max", "mL/kg/min"),
    "vo2max": ("vo2_max", "mL/kg/min"),
    "body_mass_kg": ("body_mass_kg", "kg"),
    "weight": ("body_mass_kg", "kg"),
    "weight_kg": ("body_mass_kg", "kg"),
    "weight_lb": ("body_mass_kg", "lb"),
    "weight_lbs": ("body_mass_kg", "lb"),
    "body_weight": ("body_mass_kg", "kg"),
}

DATE_COLUMN_NAMES = {"date", "day", "recorded_at", "timestamp", "datetime", "start_date", "logged_at"}


@dataclass
class UniversalSummary:
    source_file: str
    source_type: str
    import_mode: str
    import_reason: str
    records_read: int = 0
    records_used: int = 0
    records_skipped: int = 0
    profile_skipped: bool = False
    raw_inserted: int = 0
    observations: dict[str, int] = field(default_factory=dict)
    excluded: int = 0
    already_present: int = 0
    first_date: str | None = None
    last_date: str | None = None


def _norm_header(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")


def _safe_zip_members(zf: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
    members = []
    for info in zf.infolist():
        if info.is_dir():
            continue
        p = Path(info.filename)
        if p.is_absolute() or ".." in p.parts:
            raise ValueError("Archive contains an unsafe file path.")
        members.append(info)
    return members


def detect_upload_kind(path: Path, filename: str) -> UploadKind:
    suffix = Path(filename).suffix.lower() or path.suffix.lower()
    if suffix == ".csv":
        return "csv"
    if suffix == ".xml":
        return "apple_health"
    if suffix == ".zip":
        with zipfile.ZipFile(path) as zf:
            members = _safe_zip_members(zf)
            names = [m.filename.lower() for m in members]
            if any(n.endswith("export.xml") or n.endswith("apple_health_export.xml") for n in names):
                return "apple_health"
            if any(n.endswith((".db", ".sqlite", ".sqlite3", ".csv", ".json")) for n in names):
                return "health_connect"
            if any(n.endswith(".xml") for n in names):
                return "apple_health"
        raise ValueError(
            "Unsupported ZIP archive. Upload an Apple Health export.zip, Android Health Connect .zip, or a .csv file."
        )
    raise ValueError("Upload Apple Health (.xml / .zip), Android Health Connect (.zip), or a .csv file.")


def _existing_source_stats(conn: Connection, kind: UploadKind) -> tuple[date | None, date | None, int, bool]:
    """Return (min_date, max_date, count_for_source, has_other_sources)."""
    init_schema(conn)
    if kind == "apple_health":
        cond = "(source_file IN ('export.xml', 'export.zip', 'apple_health_export.xml') OR source_file LIKE '%.xml')"
        other_cond = f"NOT {cond}"
    elif kind == "health_connect":
        cond = "source_id = 'health_connect'"
        other_cond = "source_id <> 'health_connect'"
    else:
        cond = "source_id = 'csv_import'"
        other_cond = "source_id <> 'csv_import'"

    row = conn.execute(f"SELECT MIN(date) AS dmin, MAX(date) AS dmax, COUNT(*) AS cnt FROM observations WHERE {cond}").fetchone()
    other = conn.execute(f"SELECT COUNT(*) AS cnt FROM observations WHERE {other_cond}").fetchone()
    dmin = date.fromisoformat(row["dmin"]) if row and row["dmin"] else None
    dmax = date.fromisoformat(row["dmax"]) if row and row["dmax"] else None
    return dmin, dmax, int(row["cnt"] or 0), int(other["cnt"] or 0) > 0


def _clear_source_rows(conn: Connection, kind: UploadKind | None) -> None:
    """Delete prior observations & source_records for either one source family or all health data."""
    if kind is None:
        conn.execute("DELETE FROM evidence")
        conn.execute("DELETE FROM change_events")
        conn.execute("DELETE FROM observations")
        conn.execute("DELETE FROM source_records")
        return

    if kind == "apple_health":
        obs_cond = "(source_file IN ('export.xml', 'export.zip', 'apple_health_export.xml') OR source_file LIKE '%.xml')"
    elif kind == "health_connect":
        obs_cond = "source_id = 'health_connect'"
    else:
        obs_cond = "source_id = 'csv_import'"

    conn.execute(f"DELETE FROM evidence WHERE observation_id IN (SELECT id FROM observations WHERE {obs_cond})")
    conn.execute(f"DELETE FROM observations WHERE {obs_cond}")
    conn.execute(f"DELETE FROM source_records WHERE {obs_cond}")
    conn.execute("DELETE FROM change_events")


def decide_import_mode(
    existing_min: date | None,
    existing_max: date | None,
    new_min: date | None,
    new_max: date | None,
    requested_mode: ImportMode,
    has_other_sources: bool,
) -> tuple[str, str, bool, bool]:
    """Return (resolved_mode, reason, clear_all, clear_same_source)."""
    if requested_mode == "replace":
        return "replaced", "Replaced existing health data before importing.", True, False
    if requested_mode == "merge":
        return "merged", "Merged new readings with your existing timeline.", False, False

    # requested_mode == "auto"
    if existing_min is None or existing_max is None:
        if has_other_sources:
            return "merged", "Added alongside your existing connected health sources.", False, False
        return "initial", "Imported your initial health dataset.", False, False

    if new_min is None or new_max is None:
        return "merged", "Checked against existing timeline — no dated readings found.", False, False

    overlaps = new_min <= existing_max and existing_min <= new_max
    if overlaps:
        return (
            "merged",
            f"Detected continuation of your timeline ({existing_min} to {existing_max}) — merged new readings.",
            False,
            False,
        )

    gap_days = (new_min - existing_max).days if new_min > existing_max else (existing_min - new_max).days
    if gap_days <= CONTINUATION_GAP_DAYS:
        return (
            "merged",
            f"Detected continuation ({gap_days}d from existing data) — merged new readings.",
            False,
            False,
        )

    return (
        "replaced",
        f"Detected a fresh dataset ({new_min} to {new_max}, disjoint from {existing_min} to {existing_max}) — replaced previous records from this source.",
        False,
        True,
    )


def _peek_apple_health_date_range(path: Path) -> tuple[date | None, date | None]:
    """Fast streaming pass to find [min_date, max_date] for Apple Health auto-continuation check."""
    dmin: date | None = None
    dmax: date | None = None

    def _scan(fh) -> None:
        nonlocal dmin, dmax
        for _, elem in iterparse(fh, events=("end",)):
            if elem.tag == "Record":
                rtype = elem.attrib.get("type", "")
                if rtype in USED_TYPES:
                    raw = elem.attrib.get("startDate", "")
                    if len(raw) >= 10:
                        try:
                            d = date.fromisoformat(raw[:10])
                            if dmin is None or d < dmin:
                                dmin = d
                            if dmax is None or d > dmax:
                                dmax = d
                        except ValueError:
                            pass
            elem.clear()

    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as zf:
            members = _safe_zip_members(zf)
            xml_member = next(
                (m for m in members if m.filename.lower().endswith("export.xml")),
                next((m for m in members if m.filename.lower().endswith(".xml")), None),
            )
            if xml_member is None:
                return None, None
            with zf.open(xml_member) as fh:
                _scan(fh)
    else:
        with open(path, "rb") as fh:
            _scan(fh)
    return dmin, dmax


def _parse_date(raw: str | int | float | None) -> date | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        if not math.isfinite(val):
            return None
        # Epoch ms vs seconds
        ts = val / 1000.0 if val > 1e11 else val
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone(IST).date()
        except (OverflowError, OSError, ValueError):
            return None
    s = str(raw).strip()
    if not s:
        return None
    if s.isdigit():
        return _parse_date(float(s))
    # ISO date / datetime
    try:
        if len(s) >= 10 and s[4] == "-" and s[7] == "-":
            return date.fromisoformat(s[:10])
    except ValueError:
        pass
    for fmt in ("%Y/%m/%d", "%m/%d/%Y", "%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(s[:19], fmt).date()
        except ValueError:
            continue
    return None


def _parse_timestamp_dt(raw: str | int | float | None) -> datetime | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        if not math.isfinite(val):
            return None
        ts = val / 1000.0 if val > 1e11 else val
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone(IST)
        except (OverflowError, OSError, ValueError):
            return None
    s = str(raw).strip()
    if not s:
        return None
    if s.isdigit():
        return _parse_timestamp_dt(float(s))
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=IST)
        return dt.astimezone(IST)
    except ValueError:
        return None


def _parse_number(raw: str | int | float | None, binary: bool = False) -> float | None:
    if raw is None:
        return None
    if isinstance(raw, bool):
        return 1.0 if raw else 0.0
    if isinstance(raw, (int, float)):
        val = float(raw)
        return val if math.isfinite(val) else None
    s = str(raw).strip().lower()
    if not s or s in {"na", "n/a", "null", "none", "-", "—"}:
        return None
    if binary:
        if s in {"yes", "true", "y", "1", "present", "mild", "moderate", "severe"}:
            return 1.0
        if s in {"no", "false", "n", "0", "absent", "none"}:
            return 0.0
    # Support HH:MM bedtime or duration like 7:30
    m_time = re.fullmatch(r"(\d{1,2}):(\d{2})", s)
    if m_time:
        return int(m_time.group(1)) * 60.0 + int(m_time.group(2))
    try:
        val = float(s.replace(",", ""))
        return val if math.isfinite(val) else None
    except ValueError:
        return None


def _normalize_value(metric: str, value: float, unit_hint: str | None) -> float:
    hint = (unit_hint or "").lower().strip()
    if metric == "sleep_min":
        if hint in {"hr", "hrs", "h", "hour", "hours"} or (not hint and 0 < value <= 24):
            return round(value * 60.0, 1)
        return round(value, 1)
    if metric == "water_ml":
        if hint in {"l", "liter", "liters", "litre", "litres"} or (not hint and 0 < value <= 15):
            return round(value * 1000.0, 1)
        return round(value, 1)
    if metric == "distance_km":
        if hint in {"m", "meter", "meters", "metre", "metres"}:
            return round(value / 1000.0, 2)
        if hint in {"mi", "mile", "miles"}:
            return round(value * 1.60934, 2)
        return round(value, 2)
    if metric == "body_mass_kg":
        if hint in {"g", "gram", "grams"} or (not hint and value > 500):
            return round(value / 1000.0, 1)
        if hint in {"lb", "lbs", "pound", "pounds"}:
            return round(value * 0.45359237, 1)
        return round(value, 1)
    if metric in {"active_energy_kcal", "basal_energy_kcal"}:
        if hint in {"cal", "calories"} and value > 20000:
            return round(value / 1000.0, 1)
        if hint == "kj":
            return round(value / 4.184, 1)
        return round(value, 1)
    if metric in {"headache", "caffeine_pm"}:
        return 1.0 if value > 0 else 0.0
    if metric == "steps":
        return float(round(value))
    return round(value, 1)


def _check_plausible(metric: str, value: float) -> str | None:
    if metric not in PLAUSIBLE:
        return None
    lo, hi = PLAUSIBLE[metric]
    if value < lo or value > hi:
        label = METRICS[metric].title if metric in METRICS else metric
        return f"Implausible {label} reading ({value}); kept in source_records and excluded."
    return None


def _collect_csv_rows(text: str) -> tuple[list[tuple[date, str, float, str, str]], int, int, bool]:
    """Parse wide or long CSV text into [(day, metric, value, raw_value, normalization), ...]."""
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    if not reader.fieldnames:
        raise ValueError("CSV file has no header row.")

    headers = {h: _norm_header(h) for h in reader.fieldnames if h is not None}
    profile_skipped = any(norm in PII_COLUMNS for norm in headers.values())

    date_col = next((orig for orig, norm in headers.items() if norm in DATE_COLUMN_NAMES), None)
    if not date_col:
        raise ValueError("CSV must contain a date column (e.g. 'date', 'day', or 'timestamp').")

    # Detect long/tidy format: date, metric, value[, unit]
    metric_col = next((orig for orig, norm in headers.items() if norm in {"metric", "type", "signal", "measure"}), None)
    value_col = next((orig for orig, norm in headers.items() if norm in {"value", "reading", "amount", "val"}), None)
    unit_col = next((orig for orig, norm in headers.items() if norm in {"unit", "units"}), None)

    wide_cols: list[tuple[str, str, str | None]] = []
    if not (metric_col and value_col):
        for orig, norm in headers.items():
            if orig == date_col or norm in PII_COLUMNS:
                continue
            if norm in CSV_METRIC_ALIASES:
                m_key, u_hint = CSV_METRIC_ALIASES[norm]
                wide_cols.append((orig, m_key, u_hint))
            elif norm in METRICS:
                wide_cols.append((orig, norm, None))

    if not (metric_col and value_col) and not wide_cols:
        raise ValueError(
            "No recognized health metric columns found in CSV. Use columns like date, sleep_hours, steps, water_ml, hrv_ms, resting_hr, headache."
        )

    rows_out: list[tuple[date, str, float, str, str]] = []
    records_read = 0
    records_skipped = 0

    for row in reader:
        records_read += 1
        day = _parse_date(row.get(date_col))
        if day is None:
            records_skipped += 1
            continue

        if metric_col and value_col:
            raw_m = _norm_header(str(row.get(metric_col) or ""))
            mapped = CSV_METRIC_ALIASES.get(raw_m)
            if mapped:
                m_key, u_hint = mapped
            elif raw_m in METRICS:
                m_key, u_hint = raw_m, None
            else:
                records_skipped += 1
                continue
            u_hint = str(row.get(unit_col) or "").strip() or u_hint if unit_col else u_hint
            raw_val = str(row.get(value_col) or "").strip()
            num = _parse_number(raw_val, binary=METRICS[m_key].binary)
            if num is None:
                records_skipped += 1
                continue
            norm_val = _normalize_value(m_key, num, u_hint)
            rows_out.append((day, m_key, norm_val, raw_val, f"CSV long import ({raw_m})"))
        else:
            matched_any = False
            for orig, m_key, u_hint in wide_cols:
                raw_val = str(row.get(orig) or "").strip()
                if not raw_val:
                    continue
                num = _parse_number(raw_val, binary=METRICS[m_key].binary)
                if num is None:
                    continue
                norm_val = _normalize_value(m_key, num, u_hint)
                rows_out.append((day, m_key, norm_val, raw_val, f"CSV column '{orig}'"))
                matched_any = True
            if not matched_any:
                records_skipped += 1

    return rows_out, records_read, records_skipped, profile_skipped


def _collect_health_connect_db(db_path: Path) -> tuple[list[tuple[date, str, float, str, str]], int]:
    """Read standard Android Health Connect export SQLite tables into normalized daily readings."""
    uri = f"file:{db_path.as_posix()}?mode=ro"
    sconn = sqlite3.connect(uri, uri=True)
    sconn.row_factory = sqlite3.Row
    try:
        tables = {
            r[0] for r in sconn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }

        def cols(table: str) -> set[str]:
            return {r[1] for r in sconn.execute(f'PRAGMA table_info("{table}")').fetchall()}

        daily_sum: dict[tuple[date, str], float] = defaultdict(float)
        daily_mean: dict[tuple[date, str], list[float]] = defaultdict(list)
        daily_lights_out: dict[date, list[float]] = defaultdict(list)
        records_read = 0

        # 1. Sleep sessions
        for t in ("sleep_session_record_table", "sleep_sessions"):
            if t in tables:
                c = cols(t)
                if {"start_time", "end_time"} <= c:
                    for r in sconn.execute(f'SELECT start_time, end_time FROM "{t}"'):
                        records_read += 1
                        s_dt = _parse_timestamp_dt(r["start_time"])
                        e_dt = _parse_timestamp_dt(r["end_time"])
                        if s_dt and e_dt and e_dt > s_dt:
                            mins = (e_dt - s_dt).total_seconds() / 60.0
                            if 30 <= mins <= 1200:
                                wake_day = e_dt.date()
                                daily_sum[(wake_day, "sleep_min")] += mins
                                noon = datetime.combine(s_dt.date(), time(12, 0), tzinfo=IST)
                                if s_dt.hour < 12:
                                    noon -= timedelta(days=1)
                                lo_min = (s_dt - noon).total_seconds() / 60.0
                                if 0 <= lo_min <= 1440:
                                    daily_lights_out[wake_day].append(lo_min)

        # 2. Steps
        for t in ("steps_record_table", "steps"):
            if t in tables:
                c = cols(t)
                val_col = "count" if "count" in c else ("steps" if "steps" in c else None)
                time_col = "start_time" if "start_time" in c else ("time" if "time" in c else None)
                if val_col and time_col:
                    for r in sconn.execute(f'SELECT "{time_col}" AS ts, "{val_col}" AS v FROM "{t}"'):
                        records_read += 1
                        d = _parse_date(r["ts"])
                        v = _parse_number(r["v"])
                        if d and v is not None and v >= 0:
                            daily_sum[(d, "steps")] += v

        # 3. Hydration (Health Connect stores liters)
        for t in ("hydration_record_table", "hydration"):
            if t in tables:
                c = cols(t)
                val_col = "volume" if "volume" in c else ("volume_liters" if "volume_liters" in c else None)
                time_col = "start_time" if "start_time" in c else ("time" if "time" in c else None)
                if val_col and time_col:
                    for r in sconn.execute(f'SELECT "{time_col}" AS ts, "{val_col}" AS v FROM "{t}"'):
                        records_read += 1
                        d = _parse_date(r["ts"])
                        v = _parse_number(r["v"])
                        if d and v is not None and v > 0:
                            ml = v * 1000.0 if v <= 15 else v
                            daily_sum[(d, "water_ml")] += ml

        # 4. Resting heart rate
        for t in ("resting_heart_rate_record_table", "resting_heart_rate"):
            if t in tables:
                c = cols(t)
                val_col = "beats_per_minute" if "beats_per_minute" in c else ("bpm" if "bpm" in c else None)
                time_col = "time" if "time" in c else ("start_time" if "start_time" in c else None)
                if val_col and time_col:
                    for r in sconn.execute(f'SELECT "{time_col}" AS ts, "{val_col}" AS v FROM "{t}"'):
                        records_read += 1
                        d = _parse_date(r["ts"])
                        v = _parse_number(r["v"])
                        if d and v is not None and v > 0:
                            daily_mean[(d, "resting_hr_bpm")].append(v)

        # 5. HRV RMSSD
        for t in ("heart_rate_variability_rmssd_record_table", "heart_rate_variability"):
            if t in tables:
                c = cols(t)
                val_col = next((x for x in ("heart_rate_variability_millis", "rmssd_millis", "hrv_ms") if x in c), None)
                time_col = "time" if "time" in c else ("start_time" if "start_time" in c else None)
                if val_col and time_col:
                    for r in sconn.execute(f'SELECT "{time_col}" AS ts, "{val_col}" AS v FROM "{t}"'):
                        records_read += 1
                        d = _parse_date(r["ts"])
                        v = _parse_number(r["v"])
                        if d and v is not None and v > 0:
                            daily_mean[(d, "hrv_ms")].append(v)

        # 6. Heart rate series
        if "heart_rate_record_series_table" in tables:
            c = cols("heart_rate_record_series_table")
            val_col = "beats_per_minute" if "beats_per_minute" in c else None
            time_col = "epoch_millis" if "epoch_millis" in c else ("time" if "time" in c else None)
            if val_col and time_col:
                for r in sconn.execute(f'SELECT "{time_col}" AS ts, "{val_col}" AS v FROM "heart_rate_record_series_table"'):
                    records_read += 1
                    d = _parse_date(r["ts"])
                    v = _parse_number(r["v"])
                    if d and v is not None and v > 0:
                        daily_mean[(d, "heart_rate_bpm")].append(v)

        # 7. Active calories / Distance / Floors / Exercise / Weight / VO2 Max
        simple_sums = [
            ("active_calories_burned_record_table", ("energy", "calories"), "active_energy_kcal", "cal"),
            ("distance_record_table", ("distance",), "distance_km", "m"),
            ("floors_climbed_record_table", ("floors",), "flights_climbed", None),
        ]
        for t, val_candidates, m_key, u_hint in simple_sums:
            if t in tables:
                c = cols(t)
                val_col = next((x for x in val_candidates if x in c), None)
                time_col = "start_time" if "start_time" in c else ("time" if "time" in c else None)
                if val_col and time_col:
                    for r in sconn.execute(f'SELECT "{time_col}" AS ts, "{val_col}" AS v FROM "{t}"'):
                        records_read += 1
                        d = _parse_date(r["ts"])
                        v = _parse_number(r["v"])
                        if d and v is not None and v >= 0:
                            daily_sum[(d, m_key)] += _normalize_value(m_key, v, u_hint)

        if "exercise_session_record_table" in tables:
            c = cols("exercise_session_record_table")
            if {"start_time", "end_time"} <= c:
                for r in sconn.execute('SELECT start_time, end_time FROM "exercise_session_record_table"'):
                    records_read += 1
                    s_dt = _parse_timestamp_dt(r["start_time"])
                    e_dt = _parse_timestamp_dt(r["end_time"])
                    if s_dt and e_dt and e_dt > s_dt:
                        mins = (e_dt - s_dt).total_seconds() / 60.0
                        if 1 <= mins <= 720:
                            daily_sum[(s_dt.date(), "exercise_min")] += mins

        simple_means = [
            ("weight_record_table", ("weight",), "body_mass_kg", "g"),
            ("vo2_max_record_table", ("vo2_milliliters_per_minute_kilogram", "vo2_max"), "vo2_max", None),
        ]
        for t, val_candidates, m_key, u_hint in simple_means:
            if t in tables:
                c = cols(t)
                val_col = next((x for x in val_candidates if x in c), None)
                time_col = "time" if "time" in c else ("start_time" if "start_time" in c else None)
                if val_col and time_col:
                    for r in sconn.execute(f'SELECT "{time_col}" AS ts, "{val_col}" AS v FROM "{t}"'):
                        records_read += 1
                        d = _parse_date(r["ts"])
                        v = _parse_number(r["v"])
                        if d and v is not None and v > 0:
                            daily_mean[(d, m_key)].append(_normalize_value(m_key, v, u_hint))

        rows_out: list[tuple[date, str, float, str, str]] = []
        for (day, metric), total in sorted(daily_sum.items()):
            val = round(total, 1) if metric != "steps" else float(round(total))
            rows_out.append((day, metric, val, str(val), "Health Connect daily aggregate"))
        for (day, metric), vals in sorted(daily_mean.items()):
            if vals:
                avg = round(sum(vals) / len(vals), 1)
                rows_out.append((day, metric, avg, str(avg), "Health Connect daily mean"))
        for day, los in sorted(daily_lights_out.items()):
            if los:
                earliest = round(min(los), 1)
                rows_out.append((day, "lights_out", earliest, str(earliest), "Health Connect main sleep start"))
        return rows_out, records_read
    finally:
        sconn.close()


def _collect_health_connect_zip(path: Path) -> tuple[list[tuple[date, str, float, str, str]], int, int, bool]:
    """Extract and parse Android Health Connect ZIP (SQLite .db, .csv, or .json inside)."""
    all_rows: list[tuple[date, str, float, str, str]] = []
    records_read = 0
    records_skipped = 0
    profile_skipped = False

    with zipfile.ZipFile(path) as zf:
        members = _safe_zip_members(zf)
        db_members = [m for m in members if m.filename.lower().endswith((".db", ".sqlite", ".sqlite3"))]
        csv_members = [m for m in members if m.filename.lower().endswith(".csv")]
        json_members = [m for m in members if m.filename.lower().endswith(".json")]

        tmp_dir = Path(tempfile.mkdtemp(prefix="rt_hc_"))
        try:
            for info in db_members:
                if info.file_size > MAX_MEMBER_BYTES:
                    raise ValueError("Health Connect database inside ZIP exceeds 250 MB limit.")
                out_path = tmp_dir / Path(info.filename).name
                with zf.open(info) as src, open(out_path, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                rows, read_cnt = _collect_health_connect_db(out_path)
                all_rows.extend(rows)
                records_read += read_cnt

            for info in csv_members:
                if info.file_size > MAX_MEMBER_BYTES:
                    continue
                text = zf.read(info).decode("utf-8", errors="replace")
                try:
                    rows, r_cnt, s_cnt, p_skip = _collect_csv_rows(text)
                    all_rows.extend(rows)
                    records_read += r_cnt
                    records_skipped += s_cnt
                    profile_skipped = profile_skipped or p_skip
                except ValueError:
                    continue

            for info in json_members:
                if info.file_size > MAX_MEMBER_BYTES:
                    continue
                try:
                    payload = json.loads(zf.read(info).decode("utf-8", errors="replace"))
                except ValueError:
                    continue
                items = payload if isinstance(payload, list) else (payload.get("records") if isinstance(payload, dict) else [])
                if not isinstance(items, list):
                    continue
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    records_read += 1
                    day = _parse_date(item.get("date") or item.get("start_time") or item.get("timestamp"))
                    raw_m = _norm_header(str(item.get("metric") or item.get("type") or ""))
                    mapped = CSV_METRIC_ALIASES.get(raw_m)
                    m_key, u_hint = mapped if mapped else ((raw_m, None) if raw_m in METRICS else (None, None))
                    if day and m_key:
                        num = _parse_number(item.get("value"), binary=METRICS[m_key].binary)
                        if num is not None:
                            norm = _normalize_value(m_key, num, str(item.get("unit") or u_hint or ""))
                            all_rows.append((day, m_key, norm, str(item.get("value")), "Health Connect JSON"))
                        else:
                            records_skipped += 1
                    else:
                        records_skipped += 1
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    return all_rows, records_read, records_skipped, profile_skipped


def _write_daily_rows(
    conn: Connection,
    rows: list[tuple[date, str, float, str, str]],
    *,
    source_id: str,
    source_file: str,
    device: str,
    summary: UniversalSummary,
) -> None:
    """Persist normalized daily readings into source_records + observations honoring Rule 5."""
    init_schema(conn)
    if not rows:
        return

    # Deduplicate incoming rows by (day, metric) keeping last value in file
    dedup: dict[tuple[date, str], tuple[float, str, str]] = {}
    for day, metric, value, raw_val, norm_note in rows:
        dedup[(day, metric)] = (value, raw_val, norm_note)

    existing_pairs = {
        (r["metric"], r["date"])
        for r in conn.execute("SELECT metric, date FROM observations")
    }
    next_nums = _next_numbers(conn)
    imported_at = datetime.now(IST).isoformat(timespec="seconds")

    raw_batch = []
    obs_batch = []
    for (day, metric), (value, raw_val, norm_note) in sorted(dedup.items()):
        day_iso = day.isoformat()
        if summary.first_date is None or day_iso < summary.first_date:
            summary.first_date = day_iso
        if summary.last_date is None or day_iso > summary.last_date:
            summary.last_date = day_iso

        if (metric, day_iso) in existing_pairs:
            summary.already_present += 1
            continue

        m_info = METRICS[metric]
        src_id = hashlib.sha256(f"{source_id}|{day_iso}|{metric}|{raw_val}".encode()).hexdigest()
        rec_at = f"{day_iso}T08:00:00+05:30"
        raw_batch.append((src_id, source_id, source_file, device, metric, raw_val, m_info.unit, rec_at, None, imported_at))

        excl_reason = _check_plausible(metric, value)
        is_excl = 1 if excl_reason else 0
        if is_excl:
            summary.excluded += 1

        next_nums[metric] += 1
        obs_id = f"{m_info.prefix}_{next_nums[metric]:04d}"
        obs_batch.append((
            obs_id, src_id, metric, value, m_info.unit, day_iso, "08:00:00",
            device, source_id, source_file, 1.0, norm_note, is_excl, excl_reason,
        ))
        existing_pairs.add((metric, day_iso))
        if not is_excl:
            summary.observations[metric] = summary.observations.get(metric, 0) + 1
        summary.records_used += 1

    if raw_batch:
        execute_values(
            conn.cursor(),
            "INSERT INTO source_records (id, source_id, source_file, device, raw_type, raw_value, raw_unit, recorded_at, ended_at, imported_at) "
            "VALUES %s ON CONFLICT (id) DO NOTHING",
            raw_batch,
        )
        summary.raw_inserted += len(raw_batch)

    if obs_batch:
        execute_values(
            conn.cursor(),
            "INSERT INTO observations (id, source_record_id, metric, value, unit, date, time, device, source_id, source_file, data_quality, normalization, is_excluded, exclusion_reason) "
            "VALUES %s ON CONFLICT (id) DO NOTHING",
            obs_batch,
        )


def import_health_file(
    conn: Connection,
    path: Path,
    filename: str,
    mode: ImportMode = "auto",
) -> dict:
    """Import Apple Health (.xml/.zip), Android Health Connect (.zip), or Generic CSV (.csv) with smart merge/replace."""
    kind = detect_upload_kind(path, filename)
    existing_min, existing_max, existing_cnt, has_other = _existing_source_stats(conn, kind)

    if kind == "apple_health":
        if mode == "replace":
            resolved_mode, reason, clear_all, clear_same = decide_import_mode(
                existing_min, existing_max, None, None, mode, has_other
            )
        elif mode == "auto" and existing_cnt > 0:
            new_min, new_max = _peek_apple_health_date_range(path)
            resolved_mode, reason, clear_all, clear_same = decide_import_mode(
                existing_min, existing_max, new_min, new_max, mode, has_other
            )
        else:
            resolved_mode, reason, clear_all, clear_same = decide_import_mode(
                existing_min, existing_max, None, None, mode, has_other
            )

        if clear_all:
            _clear_source_rows(conn, None)
        elif clear_same:
            _clear_source_rows(conn, "apple_health")

        apple_sum = import_apple_health_export(conn, path)
        out = asdict(apple_sum)
        out["source_file"] = Path(filename).name
        out["source_type"] = "apple_health"
        out["import_mode"] = resolved_mode
        out["import_reason"] = reason
        return out

    if kind == "health_connect":
        rows, read_cnt, skip_cnt, prof_skip = _collect_health_connect_zip(path)
        source_id = "health_connect"
        device = "Android Health Connect"
    else:
        text = path.read_text(encoding="utf-8", errors="replace")
        rows, read_cnt, skip_cnt, prof_skip = _collect_csv_rows(text)
        source_id = "csv_import"
        device = "CSV Import"

    new_min = min((r[0] for r in rows), default=None)
    new_max = max((r[0] for r in rows), default=None)
    resolved_mode, reason, clear_all, clear_same = decide_import_mode(
        existing_min, existing_max, new_min, new_max, mode, has_other
    )
    if clear_all:
        _clear_source_rows(conn, None)
    elif clear_same:
        _clear_source_rows(conn, kind)

    summary = UniversalSummary(
        source_file=Path(filename).name,
        source_type=kind,
        import_mode=resolved_mode,
        import_reason=reason,
        records_read=read_cnt,
        records_skipped=skip_cnt,
        profile_skipped=prof_skip,
    )
    _write_daily_rows(
        conn,
        rows,
        source_id=source_id,
        source_file=Path(filename).name,
        device=device,
        summary=summary,
    )
    return asdict(summary)
