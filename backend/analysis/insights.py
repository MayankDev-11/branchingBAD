"""GET /api/insights: every number on the Insights, Profile and Data & help pages.

Rule 9: the frontend shows these numbers as they are and never invents its own.
Nothing after the demo clock is used.
"""

from backend.data.db import Connection
from collections import defaultdict
from datetime import date
from statistics import median

import pandas as pd

from backend.analysis.baselines import get_baseline
from backend.analysis.change_detection import K_MADS, MAD_SCALE, POST_WINDOW_DAYS
from backend.analysis.experiments import progress, window
from backend.analysis.patterns import find_patterns
from backend.analysis.series import OPS, days, iso, load_series, to_date
from backend.analysis.state import branch_patterns
from backend.data.db import loads
from backend.data.metrics import METRICS, num

CHART_DAYS = 28                      # days shown on the sleep chart and the scatter plot
MAX_SHIFT_CHART_DAYS = 60            # cap chart extension when showing an older sleep shift
SHIFT_PRE_BASELINE_DAYS = 14         # pre-shift baseline days shown when extending for an older shift
AUTO_HYPOTHESIS_DAYS = 60            # lookback window for candidate headache drivers when branches is empty
METRIC_SERIES_LIMIT = 30             # latest recorded points per metric for adaptive Insights charts
CHART_METRICS = ("sleep_min", "water_ml", "screen_late_min", "headache")
AUTO_HEADACHE_BRANCH = {
    "id": "auto_headache",
    "title": "Imported headache patterns",
    "outcome_metric": "headache",
    "outcome_op": "==",
    "outcome_threshold": 1,
    "outcome_text": "headache days",
    "control_text": "headache-free days",
}
AUTO_HEADACHE_CANDIDATES = (
    {
        "id": "auto_hy_sleep",
        "label": "Short sleep",
        "metric": "sleep_min",
        "op": "<",
        "threshold": 360,
        "lag_days": 0,
        "exposure_text": "a night under 6 hours",
        "claim_template": "{k} of {n} headache days followed nights under 6 hours",
        "control_template": "{j} of {m} headache-free days also followed nights under 6 hours",
    },
    {
        "id": "auto_hy_water",
        "label": "Low water intake",
        "metric": "water_ml",
        "op": "<",
        "threshold": 1500,
        "lag_days": 0,
        "exposure_text": "water below 1.5 L",
        "claim_template": "{k} of {n} headache days had water below 1.5 L",
        "control_template": "{j} of {m} headache-free days also had water below 1.5 L",
    },
    {
        "id": "auto_hy_caffeine",
        "label": "Late caffeine",
        "metric": "caffeine_pm",
        "op": ">=",
        "threshold": 1,
        "lag_days": 1,
        "exposure_text": "caffeine after 4 PM the day before",
        "claim_template": "{k} of {n} headache days followed caffeine after 4 PM",
        "control_template": "{j} of {m} headache-free days also followed caffeine after 4 PM",
    },
)
METRIC_SERIES_ORDER = (
    "sleep_min", "steps", "active_energy_kcal", "resting_hr_bpm", "hrv_ms", "heart_rate_bpm",
    "exercise_min", "distance_km", "water_ml", "screen_late_min", "lights_out",
    "basal_energy_kcal", "stand_min", "flights_climbed", "audio_db", "vo2_max", "body_mass_kg", "mood",
)
COVERAGE_METRICS = (
    "sleep_min", "steps", "screen_late_min", "water_ml", "headache", "caffeine_pm", "lights_out", "mood",
    "afternoon_energy",
    "active_energy_kcal", "basal_energy_kcal", "distance_km", "exercise_min", "stand_min",
    "flights_climbed", "heart_rate_bpm", "resting_hr_bpm", "hrv_ms", "audio_db", "vo2_max", "body_mass_kg",
)
APPLE_SOURCE_FILES = {"apple_health_export.xml", "export.xml"}


def _change_event(conn: Connection, clock: date):
    return conn.execute(
        "SELECT * FROM change_events WHERE metric = 'sleep_min' AND date <= %s ORDER BY date DESC, id LIMIT 1",
        (iso(clock),),
    ).fetchone()


def _days(conn: Connection, start: date, clock: date) -> list[dict]:
    """One row per day: each chart metric's value and its record id (None when not logged)."""
    placeholders = ",".join(["%s"] * len(CHART_METRICS))
    by_day: dict[str, dict] = defaultdict(dict)
    for r in conn.execute(
        f"SELECT id, date, metric, value FROM observations WHERE is_excluded = 0 AND date BETWEEN %s AND %s"
        f" AND metric IN ({placeholders}) ORDER BY date",
        (iso(start), iso(clock), *CHART_METRICS),
    ):
        by_day[r["date"]][r["metric"]] = (r["value"], r["id"])
    out = []
    for d in sorted(by_day):
        v = by_day[d]
        row = {"date": d}
        for metric, key in (("sleep_min", "sleep"), ("water_ml", "water"), ("screen_late_min", "screen"), ("headache", "headache")):
            value, rid = v.get(metric, (None, None))
            row[key] = None if value is None else (bool(value) if metric == "headache" else num(value))
            row[f"{key}_id"] = rid
        out.append(row)
    return out


def _sleep_shift(conn: Connection, ce, clock: date) -> dict | None:
    if ce is None:
        return None
    before = float(ce["baseline_median"])
    base = get_baseline(conn, "sleep_min", ce["date"], respect_changes=False, clock=clock)
    # The "normal range" is exactly what the change detector treats as normal:
    # the 30-day median ± 2 scaled MADs. Nights below it are the ones that get flagged.
    half_width = K_MADS * MAD_SCALE * base["mad"] if base else None
    return {
        "change_event_id": ce["id"],
        "date": ce["date"],
        "delta_min": int(ce["delta"]),
        # Rounded once, so before − after always shows the same minutes as delta_min.
        "before_median_min": int(round(before)),
        "after_median_min": int(round(before)) + int(ce["delta"]),
        "post_window_days": POST_WINDOW_DAYS,
        "normal_low_min": None if base is None else int(round(base["median"] - half_width)),
        "normal_high_min": None if base is None else int(round(base["median"] + half_width)),
        "normal_median_min": None if base is None else num(round(base["median"])),
        "baseline_days": None if base is None else base["n"],
        "record_ids": loads(ce["record_ids"], [])[:6],
    }


def _screen_weeks(conn: Connection, start: date, clock: date, change_date: str | None) -> dict:
    """Average late screen minutes per week, plus before vs since the sleep change."""
    vals, _ = load_series(conn, "screen_late_min", start, clock)
    weeks = []
    week_start = start
    while week_start <= clock:
        week_end = min(clock, week_start + days(6))
        chunk = vals[(vals.index >= pd.Timestamp(week_start)) & (vals.index <= pd.Timestamp(week_end))]
        if len(chunk):
            weeks.append({"week_start": iso(week_start), "avg_min": int(round(float(chunk.mean()))), "days": int(len(chunk))})
        week_start += days(7)
    out = {"weeks": weeks, "before_avg_min": None, "after_avg_min": None}
    if change_date:
        split = pd.Timestamp(change_date)
        before, after = vals[vals.index < split], vals[vals.index >= split]
        if len(before):
            out["before_avg_min"] = int(round(float(before.mean())))
        if len(after):
            out["after_avg_min"] = int(round(float(after.mean())))
    return out


def _hypotheses(conn: Connection, clock: date, range_start: date | None = None) -> list[dict]:
    out = []
    rows = {r["id"]: r for r in conn.execute("SELECT * FROM hypotheses")}
    for branch in conn.execute("SELECT * FROM branches WHERE start_date <= %s ORDER BY start_date", (iso(clock),)):
        for p in branch_patterns(conn, branch, clock):
            first = p["claims"][0] if p["claims"] else None
            h = rows[p["hypothesis_id"]]
            out.append({
                "branch_id": branch["id"],
                "branch_title": branch["title"],
                "rank": p["rank"],
                "label": p["label"],
                # The exposure rule Python tests ("sleep_min < 360"), so charts draw the same line.
                "metric": h["metric"],
                "op": h["op"],
                "threshold": num(h["threshold"]),
                "exposure_text": h["exposure_text"],
                "confidence": p["confidence"],
                "k": p.get("k"), "n": p.get("n"), "j": p.get("j"), "m": p.get("m"),
                "claim": first["text"] if first else "Not enough data yet",
                "record_ids": (first["record_ids"] if first else [])[:6],
            })
    if out:
        return out

    # Real imported accounts have no seeded `branches` rows: test candidate headache drivers directly.
    window_start = clock - days(AUTO_HYPOTHESIS_DAYS - 1)
    if range_start is not None:
        window_start = max(range_start, window_start)
    candidates = {c["id"]: c for c in AUTO_HEADACHE_CANDIDATES}
    patterns = find_patterns(conn, AUTO_HEADACHE_BRANCH, list(AUTO_HEADACHE_CANDIDATES), window_start, clock)
    rank = 1
    for p in patterns:
        if not p["claims"] or p.get("not_enough_data"):
            continue
        first = p["claims"][0]
        h = candidates[p["hypothesis_id"]]
        out.append({
            "branch_id": AUTO_HEADACHE_BRANCH["id"],
            "branch_title": AUTO_HEADACHE_BRANCH["title"],
            "rank": rank,
            "label": p["label"],
            "metric": h["metric"],
            "op": h["op"],
            "threshold": num(h["threshold"]),
            "exposure_text": h["exposure_text"],
            "confidence": p["confidence"],
            "k": p.get("k"), "n": p.get("n"), "j": p.get("j"), "m": p.get("m"),
            "claim": first["text"],
            "record_ids": first["record_ids"][:6],
        })
        rank += 1
    return out


def _experiment(conn: Connection, clock: date) -> dict | None:
    exp = conn.execute(
        "SELECT * FROM experiments WHERE locked = 1 AND start_date <= %s ORDER BY start_date DESC LIMIT 1", (iso(clock),)
    ).fetchone()
    if exp is None:
        return None
    start, end = window(exp)
    crit = loads(exp["criterion"])
    vals, ids = load_series(conn, crit["metric"], start, min(end, clock))
    nights = []
    for i in range(int(exp["duration_days"])):
        d = iso(start + days(i))
        ts = pd.Timestamp(d)
        if ts in vals.index:
            value = float(vals[ts])
            # count_days criteria name their own comparison; mean_above means "above the threshold".
            hit = bool(OPS[crit["op"]](value, crit["threshold"])) if "op" in crit else value > crit["threshold"]
            nights.append({"date": d, "value": num(value), "record_id": ids[ts], "met": hit})
        else:
            nights.append({"date": d, "value": None, "record_id": None, "met": None})
    prog = progress(conn, exp, clock)
    return {
        "id": exp["id"],
        "branch_id": exp["branch_id"],
        "description": exp["description"],
        "success_criterion": exp["success_criterion"],
        "metric": crit["metric"],
        "threshold": crit["threshold"],
        "min_days": crit.get("min_days"),
        "duration_days": int(exp["duration_days"]),
        "days_elapsed": prog["days_elapsed"],
        "adherence_pct": prog["adherence_pct"],
        "status": exp["status"],
        "nights": nights,
        "nights_met": sum(1 for n in nights if n["met"]),
        "nights_logged": sum(1 for n in nights if n["met"] is not None),
    }


def _coverage(conn: Connection, range_start: date, clock: date) -> dict:
    total = int(conn.execute("SELECT COUNT(*) AS c FROM observations WHERE date <= %s", (iso(clock),)).fetchone()["c"])
    if total == 0:
        return {
            "total_observations": 0,
            "excluded": 0,
            "days": 0,
            "metrics": [],
            "sources": [],
            "weekly": [],
        }
    n_days = (clock - range_start).days + 1
    metrics = []
    for metric in COVERAGE_METRICS:
        row = conn.execute(
            "SELECT COUNT(*) AS c, COUNT(DISTINCT date) AS d FROM observations WHERE metric = %s AND date <= %s",
            (metric, iso(clock)),
        ).fetchone()
        if row["c"]:
            metrics.append({
                "metric": metric,
                "title": METRICS[metric].title,
                "count": int(row["c"]),
                "coverage_pct": int(round(100 * row["d"] / n_days)),
            })
    sources = [
        {"source_file": r["source_file"], "device": r["device"], "count": int(r["c"])}
        for r in conn.execute(
            "SELECT source_file, device, COUNT(*) AS c FROM observations WHERE date <= %s"
            " GROUP BY source_file, device ORDER BY c DESC",
            (iso(clock),),
        )
    ]
    buckets: dict[int, list[int]] = defaultdict(lambda: [0, 0])
    for r in conn.execute(
        "SELECT date, source_file, COUNT(*) AS c FROM observations WHERE date BETWEEN %s AND %s GROUP BY date, source_file",
        (iso(range_start), iso(clock)),
    ):
        idx = (to_date(r["date"]) - range_start).days // 7
        count = int(r["c"])
        if r["source_file"] in APPLE_SOURCE_FILES:
            buckets[idx][0] += count
        else:
            buckets[idx][1] += count
    weekly = []
    week_idx = 0
    week_start = range_start
    while week_start <= clock:
        apple_count, other_count = buckets.get(week_idx, (0, 0))
        weekly.append({
            "week_start": iso(week_start),
            "apple_health": apple_count,
            "other": other_count,
        })
        week_start += days(7)
        week_idx += 1
    excluded = conn.execute(
        "SELECT COUNT(*) AS c FROM observations WHERE is_excluded = 1 AND date <= %s", (iso(clock),)
    ).fetchone()["c"]
    return {
        "total_observations": total,
        "excluded": int(excluded),
        "days": n_days,
        "metrics": metrics,
        "sources": sources,
        "weekly": weekly,
    }


def _metric_series(conn: Connection, clock: date) -> list[dict]:
    """Per-metric recent time series, Python stats, normal band, and latest PELT change event."""
    placeholders = ",".join(["%s"] * len(METRIC_SERIES_ORDER))
    by_metric: dict[str, list[dict]] = defaultdict(list)
    for r in conn.execute(
        f"SELECT id, metric, date, value FROM observations"
        f" WHERE is_excluded = 0 AND date <= %s AND metric IN ({placeholders})"
        f" ORDER BY date ASC, id ASC",
        (iso(clock), *METRIC_SERIES_ORDER),
    ):
        by_metric[r["metric"]].append({
            "date": r["date"],
            "value": num(round(float(r["value"]), 2)),
            "record_id": r["id"],
        })

    if not by_metric:
        return []

    latest_ce: dict[str, dict] = {}
    for r in conn.execute(
        "SELECT * FROM change_events WHERE date <= %s ORDER BY date ASC, id ASC",
        (iso(clock),),
    ):
        latest_ce[r["metric"]] = r

    out = []
    for metric in METRIC_SERIES_ORDER:
        all_points = by_metric.get(metric)
        if not all_points:
            continue
        m = METRICS[metric]
        points = all_points[-METRIC_SERIES_LIMIT:]
        vals = [float(p["value"]) for p in points]
        ce = latest_ce.get(metric)
        ref_date = ce["date"] if ce is not None else points[-1]["date"]
        base = get_baseline(conn, metric, ref_date, respect_changes=False, clock=clock) if len(all_points) >= 7 else None
        half_width = K_MADS * MAD_SCALE * base["mad"] if base else None
        ce_payload = None
        if ce is not None:
            before = float(ce["baseline_median"])
            delta = float(ce["delta"])
            ce_payload = {
                "id": ce["id"],
                "date": ce["date"],
                "delta": num(round(delta, 1)),
                "label": ce["label"],
                "before_median": num(round(before, 1)),
                "after_median": num(round(before + delta, 1)),
                "record_ids": loads(ce["record_ids"], [])[:6],
            }
        out.append({
            "metric": metric,
            "title": m.title,
            "unit": m.unit,
            "total_days": len(all_points),
            "points": points,
            "latest": points[-1],
            "median": num(round(float(median(vals)), 1)),
            "min": num(round(min(vals), 1)),
            "max": num(round(max(vals), 1)),
            "normal_low": None if base is None else num(round(max(0.0, base["median"] - half_width), 1)),
            "normal_high": None if base is None else num(round(base["median"] + half_width, 1)),
            "normal_median": None if base is None else num(round(base["median"], 1)),
            "change_event": ce_payload,
        })
    return out


def _days_start(range_start: date, clock: date, ce) -> date:
    """Default to the last CHART_DAYS; extend up to MAX_SHIFT_CHART_DAYS when an older shift sits before that window."""
    default_start = max(range_start, clock - days(CHART_DAYS - 1))
    if ce is not None:
        shift_date = to_date(ce["date"])
        earliest_cap = clock - days(MAX_SHIFT_CHART_DAYS - 1)
        if earliest_cap <= shift_date < default_start:
            return max(range_start, earliest_cap, shift_date - days(SHIFT_PRE_BASELINE_DAYS))
    return default_start


def build_insights(conn: Connection, clock, range_start) -> dict:
    clock, range_start = to_date(clock), to_date(range_start)
    ce = _change_event(conn, clock)
    knowledge = conn.execute(
        "SELECT COUNT(*) AS c FROM knowledge WHERE date <= %s AND invalidated_at IS NULL", (iso(clock),)
    ).fetchone()["c"]
    return {
        "as_of": iso(clock),
        "sleep_shift": _sleep_shift(conn, ce, clock),
        "days": _days(conn, _days_start(range_start, clock, ce), clock),
        "screen": _screen_weeks(conn, range_start, clock, ce["date"] if ce else None),
        "hypotheses": _hypotheses(conn, clock, range_start),
        "experiment": _experiment(conn, clock),
        "knowledge_count": int(knowledge),
        "coverage": _coverage(conn, range_start, clock),
        "metric_series": _metric_series(conn, clock),
    }
