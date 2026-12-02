"""Prepare read-only, aggregate evidence from the demo or a user's health store."""

from contextlib import closing
from datetime import date
from functools import lru_cache

from backend.analysis.baselines import get_baseline
from backend.ai.demo_questions import DemoQuestion, interpret_demo_question
from backend.ai.direct_qa import build_direct_qa, direct_qa_topic, extract_metrics, metric_coverage_map
from backend.ai.knowledge_catalog import medical_request, question_outcome
from backend.analysis.patterns import compare_periods, fmt, summarize_metric
from backend.analysis.series import days, load_series
from backend.analysis.state import refresh_state
from backend.data import generate_demo
from backend.data.db import connect, loads
from backend.data.metrics import METRICS
from backend.data.queries import build_branch
from backend.data.store import health_connection, store
from backend.privacy.questions import is_red_flag, scrub_question

TOOLS = {
    "branch_patterns": "Ranked candidate hypotheses, exact claim text, citations and experiment proposals.",
    "recent_summary": "Aggregate recent readings for the user's tracked metrics.",
    "personal_baseline": "Personal 30-day rolling baseline for the primary tracked metric.",
    "period_comparison": "Compare the last two 7-day periods for the primary tracked metric.",
    "change_events": "Observed shifts in the tracked timeline.",
    "experiment_status": "Python-computed experiment status and adherence.",
    "prior_knowledge": "Scrubbed notes from previously resolved branches and prior direct answers (context only, not current evidence).",
}
SAFE_TESTS = {
    "sleep_min": "Keep a consistent bedtime and log sleep and symptoms each morning.",
    "water_ml": "Log water intake and symptoms consistently to check whether the pattern repeats.",
    "screen_late_min": "Try a consistent screen-free wind-down and log sleep and symptoms.",
    "caffeine_pm": "Track caffeine timing and compare it with your sleep log.",
    "steps": "Log activity and sleep to see whether the pattern repeats.",
}
DEFAULT_TEST = "Log the suspected factor and outcome to see whether the pattern repeats."


class UnknownBranch(ValueError):
    pass


def _branch_hypotheses(conn, branch_id, clock, metric=None):
    branch = build_branch(conn, branch_id, clock) if branch_id else None
    if branch_id and branch is None:
        raise UnknownBranch(branch_id)
    if branch is None:
        return None, []
    metrics = {
        row["label"]: row["metric"]
        for row in conn.execute("SELECT label, metric FROM hypotheses WHERE branch_id = %s", (branch_id,))
    }
    return branch, [
        {
            "rank": item["rank"], "text": item["label"], "claims": item["claims"],
            "test": SAFE_TESTS.get(metrics.get(item["label"]), DEFAULT_TEST),
        }
        for item in branch["hypotheses"]
        if item["claims"] and (metric is None or metrics.get(item["label"]) == metric)
    ]


def _valid_record_ids(conn, clock, hypotheses):
    cited = {record for h in hypotheses for claim in h["claims"] for record in claim["record_ids"]}
    if not cited:
        return set()
    placeholders = ",".join(["%s"] * len(cited))
    return {
        row["id"] for row in conn.execute(
            f"SELECT id FROM observations WHERE id IN ({placeholders}) AND date <= %s AND is_excluded = 0",
            (*cited, clock.isoformat()),
        )
    }


@lru_cache(maxsize=8)
def synthetic_hypotheses(question: DemoQuestion, clock):
    """Create Gemini evidence from the generator alone, independent of workspace data."""
    with closing(connect()) as conn:
        generate_demo.build(conn)
        if clock != generate_demo.CLOCK_START:
            refresh_state(conn, clock)
        if question.kind == "reading":
            hypotheses = _demo_reading(conn, question, clock)
        elif question.kind == "change":
            hypotheses = _demo_change(conn, question, clock)
        else:
            branch, hypotheses = _branch_hypotheses(conn, question.branch_id, clock, question.metric)
            if question.kind == "next":
                hypotheses = _demo_next_step(branch, hypotheses)
        return hypotheses, _valid_record_ids(conn, clock, hypotheses)


def _demo_reading(conn, question, clock):
    metric = METRICS[question.metric]
    end = question.on_date or clock - days(question.offset)
    values, ids = load_series(conn, metric.key, end - days(question.window - 1), end)
    if values.empty:
        return []
    date_range = f"{values.index[0].date()} to {values.index[-1].date()}"
    if len(values) == 1:
        text = f"{metric.label(float(values.iloc[0]))} on {values.index[0].date()} in the demo."
    elif metric.binary:
        text = f"{metric.title} was recorded on {int(values.sum())} of {len(values)} demo days ({date_range})."
    elif question.total:
        text = f"{metric.title} totalled {fmt(metric.key, values.sum())} across {len(values)} demo readings ({date_range})."
    else:
        text = f"{metric.title} averaged {fmt(metric.key, values.mean())} across {len(values)} demo readings ({date_range})."
    return [{"rank": 1, "text": f"{metric.title} readings", "test": "",
             "claims": [{"text": text, "record_ids": ids.tolist()}]}]


def _demo_change(conn, question, clock):
    on_date = question.on_date.isoformat() if question.on_date else None
    row = conn.execute(
        "SELECT date, label, record_ids FROM change_events "
        "WHERE metric = %s AND detected_on <= %s AND (%s IS NULL OR date = %s) "
        "ORDER BY date DESC LIMIT 1",
        (question.metric, clock.isoformat(), on_date, on_date),
    ).fetchone()
    if row is None:
        return []
    return [{
        "rank": 1, "text": "Detected sleep shift",
        "test": "Open the change event and compare the readings around the shift. The demo does not establish a cause.",
        "claims": [{"text": f"{row['label']} starting {row['date']} in the demo.",
                    "record_ids": loads(row["record_ids"], [])}],
    }]


def _demo_next_step(branch, hypotheses):
    if not hypotheses:
        return []
    experiment = branch["experiment"]
    if not experiment:
        return [{**hypotheses[0], "claims": hypotheses[0]["claims"][:1]}]
    related = next((item for item in hypotheses if item["rank"] == experiment["hypothesis_rank"]), hypotheses[0])
    if experiment["status"] == "active":
        title = "Continue the locked experiment"
        step = (
            "Open the experiment card and follow its existing schedule. Each morning, log your bedtime, "
            "sleep duration and whether you had a headache. Keep the locked success criterion fixed."
        )
    elif experiment["status"] == "draft":
        title = "Review the experiment before starting"
        step = "Review the experiment plan and lock the success criterion before collecting trial data."
    else:
        title = "Review the completed experiment"
        step = "Check the result and its linked records in the investigation before planning another test."
    return [{"rank": 1, "text": title, "claims": related["claims"][:1], "test": step}]


def _is_real_user(user) -> bool:
    return user is not None and not getattr(user, "is_demo", False)


def _user_reading(conn, question: DemoQuestion, clock):
    metric = METRICS[question.metric]
    end = question.on_date or clock - days(question.offset)
    values, ids = load_series(conn, metric.key, end - days(question.window - 1), end)
    if values.empty:
        return []
    date_range = f"{values.index[0].date()} to {values.index[-1].date()}"
    if len(values) == 1:
        text = f"{metric.label(float(values.iloc[0]))} on {values.index[0].date()}."
    elif metric.binary:
        text = f"{metric.title} was recorded on {int(values.sum())} of {len(values)} logged days ({date_range})."
    elif question.total:
        text = f"{metric.title} totalled {fmt(metric.key, values.sum())} across {len(values)} logged readings ({date_range})."
    else:
        text = f"{metric.title} averaged {fmt(metric.key, values.mean())} across {len(values)} logged readings ({date_range})."
    return [{"rank": 1, "text": f"{metric.title} readings", "test": "",
             "claims": [{"text": text, "record_ids": ids.tolist()}]}]


def _user_change(conn, question: DemoQuestion, clock):
    on_date = question.on_date.isoformat() if question.on_date else None
    row = conn.execute(
        "SELECT date, label, record_ids FROM change_events "
        "WHERE metric = %s AND detected_on <= %s AND (%s IS NULL OR date = %s) "
        "ORDER BY date DESC LIMIT 1",
        (question.metric, clock.isoformat(), on_date, on_date),
    ).fetchone()
    if row is None:
        return []
    return [{
        "rank": 1, "text": "Detected sleep shift",
        "test": "Open the change event and compare the readings around the shift. Observed patterns do not establish a cause.",
        "claims": [{"text": f"{row['label']} starting {row['date']}.",
                    "record_ids": loads(row["record_ids"], [])}],
    }]


def _normalize_user_candidates(raw_hypotheses: list[dict], metric: str | None = None) -> list[dict]:
    from backend.integrations.branch_evidence import _factor_metric

    all_metrics = list(METRICS)
    normalized = []
    for item in raw_hypotheses:
        label = str(item.get("label") or item.get("text") or "").strip()
        if metric is not None:
            item_metric = item.get("metric") or _factor_metric(label, all_metrics)
            if item_metric != metric:
                continue
        claims = [
            {"text": str(claim["text"])[:1000], "record_ids": list(claim["record_ids"])[:200]}
            for claim in item.get("claims", [])[:10]
            if claim.get("record_ids")
        ]
        if not claims:
            continue
        normalized.append({
            "rank": len(normalized) + 1,
            "text": label[:300],
            "claims": claims,
            "test": str(item.get("test") or DEFAULT_TEST)[:500],
        })
    return normalized


def _workspace_candidates_for_payload(conn, payload: dict, clock, metric: str | None = None) -> list[dict]:
    from backend.integrations.branch_evidence import add_factor_readings, workspace_hypotheses

    raw = workspace_hypotheses(conn, payload, clock)
    if payload.get("draft_provider") == "bedrock" and raw:
        end = min(date.fromisoformat(payload["start_date"]), clock)
        ids = {rid for item in raw for claim in item.get("claims", []) for rid in claim.get("record_ids", [])}
        if ids:
            available = {row["id"] for row in conn.execute(
                "SELECT id FROM observations WHERE id = ANY(%s) AND is_excluded = 0", (list(ids),)
            )}
            if ids - available:
                raw = [
                    item if all(set(claim["record_ids"]) <= available for claim in item.get("claims", []))
                    else {key: value for key, value in {**item, "claims": []}.items()
                          if key not in {"confidence", "comparison"}}
                    for item in raw
                ]
        raw = [add_factor_readings(conn, item, end) for item in raw]
    return _normalize_user_candidates(raw, metric=metric)


def _user_branch_hypotheses(
    conn,
    branch_id: str | None,
    clock,
    question: str,
    user,
    metric: str | None = None,
) -> list[dict]:
    from backend.integrations.branch_evidence import workspace_outcome
    from backend.integrations.branches import _workspace_entries, workspace_branch

    if branch_id is not None:
        if branch_id.startswith("br_custom_"):
            payload = workspace_branch(user.id, branch_id)
            if payload is None:
                raise UnknownBranch(branch_id)
            return _workspace_candidates_for_payload(conn, payload, clock, metric=metric)
        _, hypotheses = _branch_hypotheses(conn, branch_id, clock, metric=metric)
        return hypotheses

    direct_kind, direct_candidates, direct_missing = build_direct_qa(conn, clock, question)
    if direct_candidates:
        return _normalize_user_candidates(direct_candidates, metric=metric)
    if direct_missing:
        return []

    intent = interpret_demo_question(question, None, clock)
    if intent and intent.kind == "reading":
        reading = _user_reading(conn, intent, clock)
        if reading:
            return reading
    elif intent and intent.kind == "change":
        change = _user_change(conn, intent, clock)
        if change:
            return change

    outcome = question_outcome(question)
    entries = [
        payload for _, payload in _workspace_entries(user.id)
        if payload.get("lifecycle") != "dissolved"
    ]
    matching = [
        payload for payload in entries
        if payload.get("lifecycle", "open") == "open" and workspace_outcome(payload) == outcome
    ]
    if not matching and outcome == "untracked":
        matching = [payload for payload in entries if payload.get("lifecycle", "open") == "open"]
    for payload in reversed(matching):
        candidates = _workspace_candidates_for_payload(conn, payload, clock, metric=metric)
        if candidates:
            return candidates

    target_outcome = (
        outcome
        if outcome not in ("untracked", "urinary_symptoms")
        else ("headache" if "headache" in question.casefold() else "sleep_min")
    )
    ephemeral = {
        "title": question,
        "outcome": target_outcome,
        "branch_type": "investigation",
        "start_date": clock.isoformat(),
        "metrics": [metric] if metric else [],
        "hypotheses": [],
    }
    candidates = _workspace_candidates_for_payload(conn, ephemeral, clock, metric=metric)
    if candidates:
        return candidates

    fallback_metric = metric or (target_outcome if target_outcome in METRICS else None)
    if fallback_metric:
        return _user_reading(conn, DemoQuestion("reading", "user", metric=fallback_metric, window=7), clock)
    return []


def user_gemini_evidence(question: str, branch_id: str | None, user) -> tuple[DemoQuestion | None, list[dict], set[str]]:
    """Collect Gemini Ask candidates strictly from a real user's own health store."""
    from backend.integrations.branches import workspace_branch

    if branch_id is not None:
        if not branch_id.startswith("br_custom_") or workspace_branch(user.id, branch_id) is None:
            raise UnknownBranch(branch_id)
    with health_connection(user) as (conn, clock, _):
        direct_kind, direct_candidates, direct_missing = build_direct_qa(conn, clock, question)
        if direct_candidates and branch_id is None:
            norm = _normalize_user_candidates(direct_candidates)
            return DemoQuestion("reading", "user"), norm, _valid_record_ids(conn, clock, norm)
        if direct_missing and branch_id is None:
            return DemoQuestion("reading", "user"), [], set()
        intent = interpret_demo_question(question, None, clock)
        if intent is None:
            return None, [], set()
        if intent.kind == "reading":
            candidates = _user_reading(conn, intent, clock)
        elif intent.kind == "change":
            candidates = _user_change(conn, intent, clock)
        elif intent.kind == "next":
            candidates = _user_branch_hypotheses(conn, branch_id, clock, question, user, metric=intent.metric)
            candidates = [{**candidates[0], "claims": candidates[0]["claims"][:1]}] if candidates else []
        else:
            candidates = _user_branch_hypotheses(conn, branch_id, clock, question, user, metric=intent.metric)
        valid = _valid_record_ids(conn, clock, candidates)
    return intent, candidates, valid


def _prior_knowledge_for_user(user, question: str) -> list[dict]:
    from backend.integrations.branches import _connect
    from backend.integrations.knowledge_store import recent_knowledge_context

    topic = direct_qa_topic(question)
    try:
        with closing(_connect()) as wconn:
            raw = recent_knowledge_context(wconn, user.id, topic=topic, limit=5)
    except Exception:
        return []
    out = []
    full_name = getattr(user, "full_name", "") or ""
    email = getattr(user, "email", "") or ""
    for item in raw:
        note = item.get("note", "")
        title = item.get("title", "")
        if medical_request(note) or is_red_flag(note) or medical_request(title) or is_red_flag(title):
            continue
        out.append({
            "topic": item.get("topic"),
            "date": item.get("date"),
            "source": item.get("source"),
            "prior_question": scrub_question(title[:200], full_name, email),
            "note": scrub_question(note[:450], full_name, email),
        })
    return out


def collect_evidence(branch_id: str | None, question: str, user=None) -> tuple[dict, set[str]]:
    if _is_real_user(user):
        with health_connection(user) as (conn, clock, _):
            hypotheses = _user_branch_hypotheses(conn, branch_id, clock, question, user)
            coverage = metric_coverage_map(conn, clock)
            mentioned = [m for m in extract_metrics(question) if coverage.get(m, 0) > 0]
            top_tracked = [m for m in coverage if m not in mentioned]
            summary_metrics = (mentioned + top_tracked)[:6] or ["sleep_min", "water_ml", "screen_late_min"]
            primary_metric = summary_metrics[0]
            evidence = {
                "branch_patterns": hypotheses,
                "recent_summary": [
                    summarize_metric(conn, metric, clock - days(13), clock)
                    for metric in summary_metrics
                ],
                "personal_baseline": get_baseline(conn, primary_metric, clock + days(1), clock=clock),
                "period_comparison": compare_periods(
                    conn, primary_metric, (clock - days(13), clock - days(7)), (clock - days(6), clock)
                ),
                "change_events": [
                    {"metric": row["metric"], "date": row["date"], "delta": row["delta"],
                     "record_ids": loads(row["record_ids"], [])}
                    for row in conn.execute(
                        "SELECT metric, date, delta, record_ids FROM change_events "
                        "WHERE date <= %s AND detected_on <= %s ORDER BY date DESC LIMIT 6",
                        (clock.isoformat(), clock.isoformat()),
                    )
                ],
                "experiment_status": None,
                "prior_knowledge": _prior_knowledge_for_user(user, question),
            }
            valid = _valid_record_ids(conn, clock, hypotheses)
        return evidence, valid

    with store.connection() as conn:
        clock = store.clock
        if branch_id is None:
            outcome = "headache" if "headache" in question.casefold() else "sleep_min"
            row = conn.execute(
                "SELECT id FROM branches WHERE start_date <= %s "
                "ORDER BY (outcome_metric = %s) DESC, (status = 'open') DESC, start_date DESC LIMIT 1",
                (clock.isoformat(), outcome),
            ).fetchone()
            branch_id = row["id"] if row else None
        branch, hypotheses = _branch_hypotheses(conn, branch_id, clock)
        experiment = branch["experiment"] if branch else None
        evidence = {
            "branch_patterns": hypotheses,
            "recent_summary": [
                summarize_metric(conn, metric, clock - days(6), clock)
                for metric in ("sleep_min", "water_ml", "screen_late_min")
            ],
            "personal_baseline": get_baseline(conn, "sleep_min", clock + days(1), clock=clock),
            "period_comparison": compare_periods(
                conn, "sleep_min", (clock - days(13), clock - days(7)), (clock - days(6), clock)
            ),
            "change_events": [
                {"metric": row["metric"], "date": row["date"], "delta": row["delta"],
                 "record_ids": loads(row["record_ids"], [])}
                for row in conn.execute(
                    "SELECT metric, date, delta, record_ids FROM change_events "
                    "WHERE date <= %s AND detected_on <= %s ORDER BY date DESC LIMIT 6",
                    (clock.isoformat(), clock.isoformat()),
                )
            ],
            "experiment_status": {
                key: experiment[key]
                for key in ("status", "locked", "duration_days", "days_elapsed", "adherence_pct")
            } if experiment else None,
            "prior_knowledge": [],
        }
        valid = _valid_record_ids(conn, clock, hypotheses)
    return evidence, valid
