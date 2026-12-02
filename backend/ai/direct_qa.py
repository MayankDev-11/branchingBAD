"""Universal Python-grounded direct Q&A and branch preflight across all tracked metrics.

Answers factual, trend, extreme, change-event, overview, and paired factor-vs-outcome
questions directly from the signed-in user's own observations with real record IDs,
instead of forcing every question into a new graph branch.
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Literal

from backend.ai.knowledge_catalog import CHECK_INS, URINARY, medical_request, question_outcome
from backend.analysis.baselines import get_baseline
from backend.analysis.patterns import fmt
from backend.analysis.series import days, load_frame, load_series
from backend.data.db import loads
from backend.data.metrics import METRICS
from backend.integrations.branch_evidence import _prior_day, score_paired_readings
from backend.privacy.questions import is_red_flag, normalized

# Ordered specifically so multi-word metrics match before broader substrings
# (e.g. "resting heart rate" and "heart rate variability" before "heart rate").
METRIC_PATTERNS: tuple[tuple[str, str], ...] = (
    ("resting_hr_bpm", r"\b(?:resting heart rate|resting hr|rhr)\b"),
    ("hrv_ms", r"\b(?:heart rate variability|hrv)\b"),
    ("heart_rate_bpm", r"\b(?:heart rate|pulse|bpm)\b"),
    ("active_energy_kcal", r"\b(?:active energy|active calories?|calories? burned|burn(?:ed|ing)? calories?|kcal)\b"),
    ("basal_energy_kcal", r"\b(?:basal energy|resting energy|basal calories?|bmr)\b"),
    ("exercise_min", r"\b(?:exercise(?: time| minutes?)?|workouts?|training)\b"),
    ("distance_km", r"\b(?:distance|walk(?:ing)? distance|running distance|kilometers?|km)\b"),
    ("stand_min", r"\b(?:stand(?:ing)? time|stand minutes?|standing)\b"),
    ("flights_climbed", r"\b(?:flights?(?: climbed)?|stairs?)\b"),
    ("audio_db", r"\b(?:environmental audio|audio exposure|noise|decibels?|db|loudness)\b"),
    ("vo2_max", r"\b(?:vo2\s*max|cardio fitness)\b"),
    ("body_mass_kg", r"\b(?:body mass|body weight|weight)\b"),
    ("screen_late_min", r"\b(?:late[- ]night screens?|screens?|screen time|phone use)\b"),
    ("caffeine_pm", r"\b(?:caffeine|coffee|espresso)\b"),
    ("lights_out", r"\b(?:lights out|bedtime)\b"),
    ("water_ml", r"\b(?:water|hydrat\w*|fluids?)\b"),
    ("headache", r"\b(?:headaches?|migraines?)\b"),
    ("sleep_min", r"\b(?:sleep\w*|slept|short night|nights? of sleep)\b"),
    ("steps", r"\b(?:steps?|walk\w*)\b"),
    ("mood", r"\b(?:moods?)\b"),
    ("afternoon_energy", r"\b(?:afternoon energy|3\s*pm energy)\b"),
)

ADDITIVE_METRICS = frozenset({
    "steps", "water_ml", "active_energy_kcal", "basal_energy_kcal",
    "distance_km", "exercise_min", "stand_min", "flights_climbed",
})
LOWER_IS_WORSE = frozenset({
    "sleep_min", "water_ml", "steps", "hrv_ms", "exercise_min",
    "active_energy_kcal", "distance_km", "stand_min", "vo2_max", "mood", "afternoon_energy",
})

WINDOW_RE = re.compile(r"\b(?:last|past)\s+(\d+)\s+(days?|weeks?|months?)\b")
MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
DATE_RE = re.compile(
    r"\b(?P<iso>\d{4}-\d{2}-\d{2})\b|"
    r"\b(?P<month>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|"
    r"aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? "
    r"(?P<day>\d{1,2})(?:st|nd|rd|th)?(?:,? (?P<year>\d{4}))?\b"
)

EXTREME_HIGH_RE = re.compile(r"\b(?:highest|max(?:imum)?|most|peak|best|longest)\b")
EXTREME_LOW_RE = re.compile(r"\b(?:lowest|min(?:imum)?|least|worst|shortest|fewest)\b")
TREND_RE = re.compile(
    r"\b(?:trend\w*|going up|going down|up or down|getting (?:better|worse)|"
    r"improv\w*|increas\w*|decreas\w*|compar\w*.*(?:last|prior|previous|earlier|month|week)|"
    r"vs\.?\s+(?:last|prior|previous))\b"
)
CHANGE_RE = re.compile(r"\b(?:change events?|health changes?|shifts?|drops?|dropped|spik\w*|what changed|when did)\b")
READING_RE = re.compile(
    r"\b(?:what(?:'s| is| was| were)|how (?:much|many|long|high|low|often)|"
    r"average\w*|avg|mean|median|total|count|last night|yesterday|today)\b"
)
COMPARISON_RE = re.compile(
    r"\b(?:do i (?:get|have|sleep|burn|walk)|does\b|is my\b.*\b(?:when|after|on days)|"
    r"are my\b.*\b(?:when|after|linked|associated|correlated)|"
    r"correlat\w*|associat\w*|linked to|after (?:a )?(?:short|poor|bad|late|low|high|more|less)|"
    r"on days (?:i|when|with))\b"
)
OVERVIEW_RE = re.compile(
    r"\b(?:summari[sz]e|summary|overview|how am i doing|"
    r"what (?:data|metrics|signals|readings) do i have|"
    r"what(?:'s| is) (?:tracked|logged)|my health (?:data|stats|metrics|summary)|what stands out)\b"
)
OPEN_WHY_RE = re.compile(r"^\s*why\b|\bwhy (?:do|did|am|is|are)\b")
LOW_DIR_RE = re.compile(r"\b(?:short|low(?:er)?|less|few(?:er)?|poor|drop\w*|bad|under|below)\b")
HIGH_DIR_RE = re.compile(r"\b(?:high(?:er)?|more|long(?:er)?|late|heavy|excess|over|above|increas\w*)\b")

DirectKind = Literal["comparison", "extreme", "trend", "change", "reading", "overview"]


def direct_qa_topic(question: str) -> str:
    """Resolve the canonical topic key for storing/recalling direct Q&A knowledge."""
    metrics = extract_metrics(question)
    if len(metrics) >= 2:
        out, _ = _split_outcome_and_factor(normalized(question).casefold(), metrics)
        return out
    if metrics:
        return metrics[0]
    outcome = question_outcome(question)
    if outcome and outcome != "untracked":
        return outcome
    return "general"


def extract_metrics(question: str) -> list[str]:
    """Return distinct metric keys mentioned in `question`, in appearance order."""
    text = normalized(question).casefold()
    found: list[tuple[int, int, str]] = []
    for key, pattern in METRIC_PATTERNS:
        match = re.search(pattern, text)
        if match:
            found.append((match.start(), -(match.end() - match.start()), key))
    found.sort()
    used_spans: list[tuple[int, int]] = []
    ordered: list[str] = []
    for start, neg_len, key in found:
        end = start - neg_len
        if any(s <= start and end <= e for s, e in used_spans):
            continue
        used_spans.append((start, end))
        if key not in ordered:
            ordered.append(key)
    return ordered


def metric_coverage_map(conn, clock: date) -> dict[str, int]:
    """Count non-excluded daily observations per metric up to `clock`."""
    rows = conn.execute(
        "SELECT metric, COUNT(*) AS c FROM observations "
        "WHERE is_excluded = 0 AND date <= %s GROUP BY metric ORDER BY c DESC, metric ASC",
        (clock.isoformat(),),
    ).fetchall()
    return {row["metric"]: int(row["c"]) for row in rows if row["metric"] in METRICS}


def _parse_date_and_window(text: str, clock: date, default_window: int = 30) -> tuple[date | None, int, bool]:
    on_date = None
    if match := DATE_RE.search(text):
        try:
            on_date = date.fromisoformat(match["iso"]) if match["iso"] else date(
                int(match["year"] or clock.year), MONTHS.index(match["month"][:3]) + 1, int(match["day"]),
            )
            if on_date > clock:
                on_date = None
        except ValueError:
            on_date = None

    all_time = bool(re.search(r"\b(?:ever|all[- ]time|overall|entire|full history)\b", text))
    if all_time:
        return on_date, 3650, True
    if m := WINDOW_RE.search(text):
        n = int(m[1])
        unit = m[2]
        mult = 30 if unit.startswith("month") else (7 if unit.startswith("week") else 1)
        return on_date, max(1, min(365, n * mult)), False
    if re.search(r"\b(?:last|past|this) month\b", text):
        return on_date, 30, False
    if re.search(r"\b(?:last|past|this) week\b", text):
        return on_date, 7, False
    if on_date or "yesterday" in text or "last night" in text or "today" in text:
        return on_date, 1, False
    return on_date, default_window, False


def _format_val(metric_key: str, value: float) -> str:
    if metric_key in {"sleep_min", "water_ml", "screen_late_min", "steps"}:
        return fmt(metric_key, value)
    return METRICS[metric_key].label(value)


def _direction_for_metric(text: str, metric_key: str) -> Literal["low", "high", "present"]:
    if METRICS[metric_key].binary:
        return "present"
    # Look in a small window around the metric mention for low/high cues.
    for key, pattern in METRIC_PATTERNS:
        if key == metric_key:
            m = re.search(pattern, text)
            if m:
                snippet = text[max(0, m.start() - 28):min(len(text), m.end() + 28)]
                if LOW_DIR_RE.search(snippet):
                    return "low"
                if HIGH_DIR_RE.search(snippet):
                    return "high"
            break
    if metric_key in LOWER_IS_WORSE:
        return "low"
    return "high"


def _split_outcome_and_factor(text: str, metrics: list[str]) -> tuple[str, str]:
    """Identify (outcome, factor) from two mentioned metrics."""
    m0, m1 = metrics[0], metrics[1]
    # "after / because of / on days when" -> outcome comes BEFORE the preposition.
    if re.search(r"\b(?:after|because of|from|due to|when|on days)\b", text):
        return m0, m1
    # "does X cause/affect/lower/cut/increase Y" -> factor comes BEFORE the verb.
    if re.search(r"\b(?:affect\w*|caus\w*|trigger\w*|lower\w*|reduc\w*|cut\w*|improv\w*|increas\w*|lead\w* to|impact\w*)\b", text):
        return m1, m0
    # Prefer headache / sleep / hrv / resting_hr as outcome when ambiguous.
    outcome_pref = ("headache", "sleep_min", "hrv_ms", "resting_hr_bpm", "mood")
    if m1 in outcome_pref and m0 not in outcome_pref:
        return m1, m0
    return m0, m1


def detect_direct_kind(question: str, metrics: list[str]) -> DirectKind | None:
    text = normalized(question).casefold()
    if CHANGE_RE.search(text) and not (len(metrics) >= 2 and COMPARISON_RE.search(text)):
        return "change"
    if len(metrics) >= 2 and (COMPARISON_RE.search(text) or not OPEN_WHY_RE.search(text)):
        return "comparison"
    if metrics and (EXTREME_HIGH_RE.search(text) or EXTREME_LOW_RE.search(text)):
        return "extreme"
    if metrics and TREND_RE.search(text):
        return "trend"
    if metrics and (READING_RE.search(text) or DATE_RE.search(text) or WINDOW_RE.search(text)
                    or re.search(r"\b(?:last|past|this) (?:week|month)\b", text)):
        return "reading"
    if OVERVIEW_RE.search(text):
        return "overview"
    return None


def suggest_questions_for_coverage(coverage: dict[str, int]) -> list[str]:
    """Return 3 concrete questions answerable from the user's actually-logged signals."""
    suggestions: list[str] = []
    if coverage.get("hrv_ms", 0) >= 10 and coverage.get("exercise_min", 0) >= 10:
        suggestions.append("Is my HRV higher on days with more exercise?")
    if coverage.get("resting_hr_bpm", 0) >= 10 and coverage.get("steps", 0) >= 10:
        suggestions.append("Is my resting heart rate lower on higher-step days?")
    if coverage.get("sleep_min", 0) >= 10 and coverage.get("headache", 0) >= 10:
        suggestions.append("Do I get more headaches after a short night of sleep?")
    if coverage.get("sleep_min", 0) >= 10 and coverage.get("caffeine_pm", 0) >= 10:
        suggestions.append("Does late caffeine reduce my sleep?")
    if coverage.get("hrv_ms", 0) >= 7:
        suggestions.append("How is my HRV trending this month?")
    if coverage.get("steps", 0) >= 7:
        suggestions.append("What was my highest step day?")
    if coverage:
        suggestions.append("What health changes were detected in my data?")
    return list(dict.fromkeys(suggestions))[:3]


def _missing_data_candidate(missing_keys: list[str], coverage: dict[str, int]) -> dict:
    missing_names = [METRICS[k].title for k in missing_keys]
    missing_str = " and ".join(missing_names)
    top = [(METRICS[k].title, n) for k, n in list(coverage.items())[:5]]
    if top:
        avail = ", ".join(f"{name} ({n}d)" for name, n in top)
        suggestions = suggest_questions_for_coverage(coverage)
        try_hint = f" Try asking: “{suggestions[0]}”" if suggestions else ""
        detail = (
            f"Your account currently has 0 logged days for {missing_str}. "
            f"Your imported data tracks {avail}.{try_hint}"
        )
    else:
        detail = (
            f"Your account has 0 logged days for {missing_str}. "
            "Import Apple Health or connect Google Health in Data & help to answer questions from your records."
        )
    return {
        "rank": 1,
        "text": f"No {missing_str.lower()} readings logged yet",
        "claims": [],
        "test": detail[:500],
    }


def _build_comparison_candidates(conn, clock: date, text: str, metrics: list[str]) -> tuple[list[dict], list[str]]:
    outcome, factor = _split_outcome_and_factor(text, metrics)
    coverage = metric_coverage_map(conn, clock)
    missing = [k for k in (factor, outcome) if coverage.get(k, 0) == 0]
    if missing:
        return [], missing

    lag = int(_prior_day(factor, outcome))
    factor_dir = _direction_for_metric(text, factor)
    outcome_dir = _direction_for_metric(text, outcome)

    # Try recent 60 days first; widen up to 180 days if sparse so longer Watch histories work.
    for lookback in (60, 180):
        start = clock - timedelta(days=lookback - 1)
        f_frame = load_frame(conn, factor, start - timedelta(days=lag), clock - timedelta(days=lag))
        o_frame = load_frame(conn, outcome, start, clock)
        if f_frame.empty or o_frame.empty:
            continue
        aligned = f_frame.copy()
        aligned.index += timedelta(days=lag)
        pairs = aligned.add_suffix("_factor").join(o_frame.add_suffix("_outcome"), how="inner")
        scored = score_paired_readings(pairs, factor, factor_dir, outcome, outcome_dir, lag)
        if scored and scored.get("claims"):
            comp = scored["comparison"]
            k, n, j, m = comp["k"], comp["n"], comp["j"], comp["m"]
            rate_a = round(100 * k / n)
            rate_b = round(100 * j / m)
            if rate_a > rate_b:
                verdict = f"Higher rate observed ({rate_a}% vs {rate_b}%)"
            elif rate_a < rate_b:
                verdict = f"Lower rate observed ({rate_a}% vs {rate_b}%)"
            else:
                verdict = f"Similar rate observed ({rate_a}% vs {rate_b}%)"
            paired_days = scored.get("paired_days", len(pairs))
            return [{
                "rank": 1,
                "text": f"{METRICS[factor].title} vs {METRICS[outcome].title}: {verdict}",
                "claims": scored["claims"],
                "test": (
                    f"Computed across {paired_days} paired days (last {lookback} days). "
                    "Observed association in your logs — not proven causation."
                ),
            }], []

    # Both metrics exist, but too few overlapping days to score: report exact summary of each!
    summaries = []
    for k in (factor, outcome):
        vals, ids = load_series(conn, k, clock - days(59), clock)
        if not vals.empty:
            m_info = METRICS[k]
            if m_info.binary:
                txt = f"{m_info.title}: logged on {int(vals.sum())} of {len(vals)} days in the last 60 days."
            else:
                txt = f"{m_info.title}: median {_format_val(k, float(vals.median()))} across {len(vals)} days in the last 60 days."
            summaries.append({"text": txt, "record_ids": ids.tolist()[:40]})
    if summaries:
        return [{
            "rank": 1,
            "text": f"{METRICS[factor].title} vs {METRICS[outcome].title}: not enough paired days yet",
            "claims": summaries,
            "test": "At least 10 overlapping days (with >= 3 days in each comparison group) are needed to compare these signals.",
        }], []
    return [], []


def _build_reading_candidates(conn, clock: date, text: str, metric: str) -> tuple[list[dict], list[str]]:
    on_date, window, _ = _parse_date_and_window(text, clock, default_window=14)
    offset = int("yesterday" in text and on_date is None)
    end = on_date or (clock - days(offset))
    vals, ids = load_series(conn, metric, end - days(window - 1), end)
    if vals.empty:
        # Check if metric exists anywhere earlier before declaring missing
        all_vals, all_ids = load_series(conn, metric, date(2000, 1, 1), clock)
        if all_vals.empty:
            return [], [metric]
        last_dt = all_vals.index[-1].date()
        m_info = METRICS[metric]
        return [{
            "rank": 1,
            "text": f"{m_info.title}: no readings in requested window",
            "claims": [{
                "text": f"Most recent {m_info.title.lower()} reading was {_format_val(metric, float(all_vals.iloc[-1]))} on {last_dt}.",
                "record_ids": [all_ids.iloc[-1]],
            }],
            "test": f"Latest recorded {m_info.title.lower()} entry is from {last_dt}.",
        }], []

    m_info = METRICS[metric]
    date_range = f"{vals.index[0].date()} to {vals.index[-1].date()}"
    want_total = bool(re.search(r"\btotal\b", text)) and metric in ADDITIVE_METRICS
    if len(vals) == 1:
        claim_text = f"{m_info.title}: {_format_val(metric, float(vals.iloc[0]))} on {vals.index[0].date()}."
    elif m_info.binary:
        claim_text = f"{m_info.title} recorded on {int(vals.sum())} of {len(vals)} logged days ({date_range})."
    elif want_total:
        claim_text = f"{m_info.title} totalled {_format_val(metric, float(vals.sum()))} across {len(vals)} days ({date_range})."
    else:
        claim_text = (
            f"{m_info.title} averaged {_format_val(metric, float(vals.mean()))} "
            f"(median {_format_val(metric, float(vals.median()))}) across {len(vals)} days ({date_range})."
        )
    return [{
        "rank": 1,
        "text": f"{m_info.title} summary",
        "claims": [{"text": claim_text, "record_ids": ids.tolist()[:60]}],
        "test": "Computed directly in Python from your imported readings. Click any chip to verify the raw sensor record.",
    }], []


def _build_extreme_candidates(conn, clock: date, text: str, metric: str) -> tuple[list[dict], list[str]]:
    _, window, _ = _parse_date_and_window(text, clock, default_window=90)
    vals, ids = load_series(conn, metric, clock - days(window - 1), clock)
    if vals.empty:
        return [], [metric]
    m_info = METRICS[metric]
    want_high = bool(EXTREME_HIGH_RE.search(text))
    want_low = bool(EXTREME_LOW_RE.search(text))
    claims = []
    if want_high or not want_low:
        idx = vals.idxmax()
        claims.append({
            "text": f"Highest {m_info.title.lower()}: {_format_val(metric, float(vals[idx]))} on {idx.date()}.",
            "record_ids": [ids[idx]],
        })
    if want_low or not want_high:
        idx = vals.idxmin()
        claims.append({
            "text": f"Lowest {m_info.title.lower()}: {_format_val(metric, float(vals[idx]))} on {idx.date()}.",
            "record_ids": [ids[idx]],
        })
    span_label = f"{vals.index[0].date()} to {vals.index[-1].date()}"
    return [{
        "rank": 1,
        "text": f"{m_info.title} extremes ({len(vals)} days)",
        "claims": claims,
        "test": f"Scanned {len(vals)} logged days ({span_label}).",
    }], []


def _build_trend_candidates(conn, clock: date, text: str, metric: str) -> tuple[list[dict], list[str]]:
    _, window, _ = _parse_date_and_window(text, clock, default_window=14)
    half = min(30, max(7, window))
    recent_vals, recent_ids = load_series(conn, metric, clock - days(half - 1), clock)
    prior_vals, prior_ids = load_series(conn, metric, clock - days(2 * half - 1), clock - days(half))
    if recent_vals.empty and prior_vals.empty:
        return [], [metric]
    if recent_vals.empty or prior_vals.empty:
        return _build_reading_candidates(conn, clock, text, metric)
    m_info = METRICS[metric]
    r_med = float(recent_vals.median())
    p_med = float(prior_vals.median())
    delta = r_med - p_med
    pct = round(100 * delta / p_med) if p_med else 0
    direction = "up" if delta > 0 else ("down" if delta < 0 else "flat")
    sign = "+" if delta > 0 else ""
    claim_text = (
        f"{m_info.title} median moved {direction} ({sign}{pct}%): "
        f"{_format_val(metric, p_med)} (prior {len(prior_vals)}d) → "
        f"{_format_val(metric, r_med)} (last {len(recent_vals)}d)."
    )
    cited = (prior_ids.tolist()[-20:] + recent_ids.tolist()[-20:])
    return [{
        "rank": 1,
        "text": f"{m_info.title} trend ({half}d vs prior {half}d)",
        "claims": [{"text": claim_text, "record_ids": cited}],
        "test": "Observed change between two consecutive windows in your logs — not a diagnosis or causal proof.",
    }], []


def _build_change_candidates(conn, clock: date, metrics: list[str]) -> tuple[list[dict], list[str]]:
    if metrics:
        placeholders = ",".join(["%s"] * len(metrics))
        rows = conn.execute(
            f"SELECT metric, date, delta, baseline_median, label, record_ids FROM change_events "
            f"WHERE metric IN ({placeholders}) AND date <= %s AND detected_on <= %s "
            f"ORDER BY date DESC LIMIT 3",
            (*metrics, clock.isoformat(), clock.isoformat()),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT metric, date, delta, baseline_median, label, record_ids FROM change_events "
            "WHERE date <= %s AND detected_on <= %s ORDER BY date DESC LIMIT 3",
            (clock.isoformat(), clock.isoformat()),
        ).fetchall()

    if not rows:
        if metrics:
            coverage = metric_coverage_map(conn, clock)
            missing = [m for m in metrics if coverage.get(m, 0) == 0]
            if missing:
                return [], missing
            vals, ids = load_series(conn, metrics[0], clock - days(29), clock)
            if not vals.empty:
                m_info = METRICS[metrics[0]]
                return [{
                    "rank": 1,
                    "text": f"No major {m_info.title.lower()} shift detected",
                    "claims": [{
                        "text": f"No sustained PELT change point was flagged for {m_info.title.lower()}. Last {len(vals)} days median: {_format_val(metrics[0], float(vals.median()))}.",
                        "record_ids": ids.tolist()[-10:],
                    }],
                    "test": "RootTrace flags a change only when 5 of 7 days deviate beyond 2 MADs from your 30-day normal.",
                }], []
        return [], []

    out = []
    for idx, row in enumerate(rows, 1):
        m_key = row["metric"]
        m_info = METRICS.get(m_key)
        title = m_info.title if m_info else m_key
        rids = loads(row["record_ids"], [])[:10]
        base = float(row["baseline_median"])
        after = base + float(row["delta"])
        claim_text = (
            f"{row['label']} starting {row['date']} "
            f"({_format_val(m_key, base)} normal → {_format_val(m_key, after)})."
            if m_info else f"{row['label']} starting {row['date']}."
        )
        out.append({
            "rank": idx,
            "text": f"{title} shift on {row['date']}",
            "claims": [{"text": claim_text, "record_ids": rids}] if rids else [],
            "test": "Click a cited reading to inspect the raw sensor entry, or start an investigation if you want to test a cause.",
        })
    return [item for item in out if item["claims"]], []


def _build_overview_candidates(conn, clock: date) -> tuple[list[dict], list[str]]:
    coverage = metric_coverage_map(conn, clock)
    if not coverage:
        return [], []
    # Pick top 3 continuous/informative metrics for a concise cited overview.
    priority = [
        "sleep_min", "hrv_ms", "resting_hr_bpm", "steps", "exercise_min",
        "active_energy_kcal", "water_ml", "heart_rate_bpm", "distance_km",
    ]
    chosen = [m for m in priority if coverage.get(m, 0) >= 3][:3]
    if not chosen:
        chosen = list(coverage)[:3]
    out = []
    for idx, m_key in enumerate(chosen, 1):
        vals, ids = load_series(conn, m_key, clock - days(13), clock)
        if vals.empty:
            vals, ids = load_series(conn, m_key, date(2000, 1, 1), clock)
            vals, ids = vals.iloc[-14:], ids.iloc[-14:]
        if vals.empty:
            continue
        m_info = METRICS[m_key]
        base = get_baseline(conn, m_key, clock + days(1), clock=clock)
        med_str = _format_val(m_key, float(vals.median()))
        base_note = f" vs 30-day normal {_format_val(m_key, float(base['median']))}" if base else ""
        out.append({
            "rank": idx,
            "text": f"{m_info.title} ({coverage[m_key]} total days)",
            "claims": [{
                "text": f"Recent {len(vals)}-day median: {med_str}{base_note}.",
                "record_ids": ids.tolist()[-14:],
            }],
            "test": f"Tracked across {coverage[m_key]} days in your account.",
        })
    return out, []


def build_direct_qa(conn, clock: date, question: str) -> tuple[DirectKind | None, list[dict], list[str]]:
    """Return `(kind, candidates, missing_metrics)` computed strictly from `conn`."""
    text = normalized(question).casefold()
    metrics = extract_metrics(question)
    kind = detect_direct_kind(question, metrics)
    if kind is None:
        return None, [], []
    if kind == "comparison" and len(metrics) >= 2:
        cands, missing = _build_comparison_candidates(conn, clock, text, metrics)
        return kind, cands, missing
    if kind == "extreme" and metrics:
        cands, missing = _build_extreme_candidates(conn, clock, text, metrics[0])
        return kind, cands, missing
    if kind == "trend" and metrics:
        cands, missing = _build_trend_candidates(conn, clock, text, metrics[0])
        return kind, cands, missing
    if kind == "change":
        cands, missing = _build_change_candidates(conn, clock, metrics)
        return kind, cands, missing
    if kind == "reading" and metrics:
        cands, missing = _build_reading_candidates(conn, clock, text, metrics[0])
        return kind, cands, missing
    if kind == "overview":
        cands, missing = _build_overview_candidates(conn, clock)
        return kind, cands, missing
    return kind, [], []


def build_missing_data_hypothesis(missing_keys: list[str], conn, clock: date) -> dict:
    return _missing_data_candidate(missing_keys, metric_coverage_map(conn, clock))


def preflight_branch_question(conn, clock: date, question: str) -> dict:
    """Decide whether a New Branch question should be answered directly or open a branch.

    Returns:
      {
        "mode": "direct_answer" | "missing_data" | "investigate",
        "kind": str | None,
        "reason": str,
        "available_metrics": [{"metric", "title", "days"}],
        "suggested_questions": [str],
        "missing_metrics": [str],
      }
    """
    coverage = metric_coverage_map(conn, clock)
    available = [
        {"metric": k, "title": METRICS[k].title, "days": n}
        for k, n in list(coverage.items())[:8]
    ]
    suggestions = suggest_questions_for_coverage(coverage)

    if is_red_flag(question):
        return {
            "mode": "direct_answer",
            "kind": "red_flag",
            "reason": "Emergency symptoms are answered immediately with safety guidance instead of creating a branch.",
            "available_metrics": available,
            "suggested_questions": suggestions,
            "missing_metrics": [],
        }
    if medical_request(question) or question_outcome(question) == URINARY:
        return {
            "mode": "direct_answer",
            "kind": "guidance",
            "reason": "RootTrace answers this with direct guidance instead of opening an investigation branch.",
            "available_metrics": available,
            "suggested_questions": suggestions,
            "missing_metrics": [],
        }

    text = normalized(question).casefold()
    metrics = extract_metrics(question)
    kind = detect_direct_kind(question, metrics)

    # Open-ended "Why did X drop / Why do I crash at 3pm?" questions with trackable context
    # should create a multi-hypothesis investigation branch — UNLESS all explicitly named
    # metrics have 0 observations and there is no tracked proxy.
    if OPEN_WHY_RE.search(text) and kind not in {"reading", "extreme", "trend", "overview"}:
        if metrics and all(coverage.get(m, 0) == 0 for m in metrics) and len(metrics) >= 2:
            return {
                "mode": "missing_data",
                "kind": "comparison",
                "reason": "None of the metrics named in this question are logged in your account yet.",
                "available_metrics": available,
                "suggested_questions": suggestions,
                "missing_metrics": metrics,
            }
        return {
            "mode": "investigate",
            "kind": "investigate",
            "reason": "Open-ended causal question — best explored as a multi-hypothesis investigation branch.",
            "available_metrics": available,
            "suggested_questions": suggestions,
            "missing_metrics": [],
        }

    if kind in {"reading", "extreme", "trend", "change", "overview"}:
        _, cands, missing = build_direct_qa(conn, clock, question)
        if missing:
            return {
                "mode": "missing_data",
                "kind": kind,
                "reason": "The requested metric has no logged readings in your account yet.",
                "available_metrics": available,
                "suggested_questions": suggestions,
                "missing_metrics": missing,
            }
        if cands:
            return {
                "mode": "direct_answer",
                "kind": kind,
                "reason": "Your existing data can answer this directly without creating a new branch.",
                "available_metrics": available,
                "suggested_questions": suggestions,
                "missing_metrics": [],
            }

    if kind == "comparison" and len(metrics) >= 2:
        _, cands, missing = build_direct_qa(conn, clock, question)
        if missing:
            return {
                "mode": "missing_data",
                "kind": "comparison",
                "reason": "One or both signals in this question have no logged readings yet.",
                "available_metrics": available,
                "suggested_questions": suggestions,
                "missing_metrics": missing,
            }
        if cands:
            return {
                "mode": "direct_answer",
                "kind": "comparison",
                "reason": "Your logged history already has readings to answer this comparison directly.",
                "available_metrics": available,
                "suggested_questions": suggestions,
                "missing_metrics": [],
            }

    return {
        "mode": "investigate",
        "kind": "investigate",
        "reason": "Best tracked as an investigation branch with competing hypotheses.",
        "available_metrics": available,
        "suggested_questions": suggestions,
        "missing_metrics": [],
    }
