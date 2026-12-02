"""Signed-in API routes for RootTrace AI and integrations."""

from contextlib import closing
from datetime import date
import re
from typing import Annotated

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ValidationError, field_validator
from starlette.background import BackgroundTask

from backend.ai.ask import Answer, Hypothesis, ModelUnavailable, ask
from backend.ai.demo_questions import MEDICAL, interpret_demo_question
from backend.ai.direct_qa import (
    build_direct_qa,
    build_missing_data_hypothesis,
    detect_direct_kind,
    direct_qa_topic,
    extract_metrics,
    preflight_branch_question,
)
from backend.ai.evidence import UnknownBranch
from backend.ai.gemini import GeminiUnavailable
from backend.ai.knowledge_catalog import DEMO_OUTCOMES, TOPICS, URINARY, medical_request, off_topic_question, question_outcome
from backend.auth.dependencies import CurrentUser, get_current_user
from backend.data.store import health_connection, store
from backend.integrations.account_export import build_account_export
from backend.integrations.branch_evidence import workspace_hypotheses
from backend.integrations.branches import _connect as _workspace_connect, _detail, workspace_branch
from backend.integrations.knowledge_store import remember_direct_answer
from backend.integrations.weekly import AudioUnavailable, cached_audio, weekly_report
from backend.privacy.questions import PrivacyUnavailable, is_red_flag

load_dotenv()

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)], tags=["AI and integrations"])
User = Annotated[CurrentUser, Depends(get_current_user)]
BRANCH_FOLLOW_UP = re.compile(
    r"\b(?:this (?:branch|investigation)|these (?:hypotheses|factors)|"
    r"(?:show|explain|summarize) (?:the |my )?(?:evidence|findings|results))\b",
    re.IGNORECASE,
)


class AskRequest(BaseModel):
    branch_id: str | None = Field(max_length=64)
    question: str = Field(min_length=1, max_length=4000)

    @field_validator("question")
    @classmethod
    def reject_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter a question.")
        return value.strip()


def _persist_direct_qa_knowledge(user: CurrentUser, question: str, answer: Answer, clock: date) -> None:
    """Save verified direct Q&A answers in workspace_knowledge so future Claude calls recall them."""
    if user.is_demo or answer.red_flag or not answer.hypotheses:
        return
    if is_red_flag(question) or medical_request(question):
        return
    cited_hyps = [h for h in answer.hypotheses if h.claims]
    if not cited_hyps:
        return
    top = cited_hyps[0]
    note = f"{top.text}: {top.claims[0].text}".strip()
    if not note:
        return
    topic = direct_qa_topic(question)
    try:
        with closing(_workspace_connect()) as wconn, wconn:
            remember_direct_answer(wconn, user.id, question, note, clock.isoformat(), topic=topic)
    except Exception:
        # Never block returning an answer if knowledge persistence encounters a transient error.
        pass


@router.post("/ask", response_model=Answer)
def ask_route(body: AskRequest, user: User, response: Response) -> Answer:
    response.headers["Cache-Control"] = "no-store"
    try:
        if is_red_flag(body.question):
            return ask(body.question, body.branch_id, user=user)
        workspace = None
        if body.branch_id and body.branch_id.startswith("br_custom_"):
            workspace = workspace_branch(user.id, body.branch_id)
            if workspace is None:
                raise HTTPException(404, "Branch not found.")
        elif body.branch_id is not None and (not user.is_demo or body.branch_id not in DEMO_OUTCOMES.values()):
            raise HTTPException(404, "Branch not found.")
        if off_topic_question(body.question):
            raise HTTPException(422, "RootTrace answers questions about your tracked health patterns. Try asking about sleep, activity, or the evidence in an investigation.")
        outcome = question_outcome(body.question)
        if outcome == URINARY:
            return ask(body.question, body.branch_id, user=user)
        if user.is_demo:
            clock = store.clock
        else:
            with health_connection(user) as (_, clock, _):
                pass
        intent = interpret_demo_question(body.question, None if workspace else body.branch_id, clock)
        direct_metrics = extract_metrics(body.question)
        direct_kind = detect_direct_kind(body.question, direct_metrics)
        if outcome == "untracked" and intent is None and direct_kind is None and not direct_metrics and not (
            workspace and BRANCH_FOLLOW_UP.search(body.question)
        ):
            raise HTTPException(422, "There is no matching outcome in the available logs. Try asking about tracked sleep, headaches, activity, HRV, resting HR, or the evidence for a branch.")
        if not user.is_demo and not workspace and (direct_kind is not None or direct_metrics):
            ans = ask(body.question, None, user.full_name, user.email, user=user)
            _persist_direct_qa_knowledge(user, body.question, ans, clock)
            return ans
        if workspace or (body.branch_id in (None, *DEMO_OUTCOMES.values()) and outcome not in DEMO_OUTCOMES):
            if (workspace and not MEDICAL.search(body.question.casefold())
                    and (intent and intent.kind == "next" or outcome == "untracked" and BRANCH_FOLLOW_UP.search(body.question))):
                return _workspace_follow_up(body.branch_id, workspace, user)
            if intent and intent.kind in {"reading", "change"} and workspace:
                return ask(body.question, None, user.full_name, user.email, user=user)
            if outcome in TOPICS and (not intent or intent.kind == "patterns"):
                text = body.question.casefold()
                if not MEDICAL.search(text) and re.search(
                    r"\b(?:why|reason\w*|relat\w*|affect\w*|influenc\w*|trigger\w*|lead to|caus\w*|"
                    r"contribut\w*|test\w*|track\w*|pattern\w*)\b", text,
                ):
                    return _catalog_answer(body.question, outcome, workspace, user)
            if workspace:
                return Answer(red_flag=False, hypotheses=[], dropped_claims=0, sent_to_ai="")
        return ask(body.question, body.branch_id, user.full_name, user.email, user=user)
    except UnknownBranch:
        raise HTTPException(404, "Branch not found.") from None
    except GeminiUnavailable as exc:
        raise HTTPException(503, str(exc)) from None
    except (ModelUnavailable, PrivacyUnavailable):
        raise HTTPException(503, "Ask is unavailable. Check Bedrock and local privacy setup.") from None
    except (ImportError, ValidationError):
        raise HTTPException(503, "Ask could not produce a validated answer.") from None
    except Exception as exc:
        # Botocore exceptions may contain provider request details, so omit them from HTTP errors.
        if type(exc).__module__.startswith("botocore"):
            raise HTTPException(502, "Bedrock is temporarily unavailable.") from None
        raise


def _catalog_answer(question: str, outcome: str, workspace: dict | None, user: CurrentUser | None = None) -> Answer:
    with health_connection(user) as (conn, clock, _):
        factors = workspace_hypotheses(conn, {
            "title": question, "outcome": outcome, "branch_type": "investigation",
            "start_date": workspace["start_date"] if workspace else clock.isoformat(),
            "metrics": [], "hypotheses": [],
        }, clock)
    return _local_answer(factors)


def _workspace_follow_up(branch_id: str, workspace: dict, user: CurrentUser | None = None) -> Answer:
    detail = _detail(branch_id, workspace, user)
    if detail.get("guidance"):
        guidance = detail["guidance"]
        return _local_answer([{"rank": 1, "label": guidance["title"], "claims": [], "test": guidance["message"]}])
    return _local_answer(detail["hypotheses"])


def _local_answer(factors: list[dict]) -> Answer:
    return Answer(
        red_flag=False, dropped_claims=0, sent_to_ai="",
        hypotheses=[Hypothesis(rank=item["rank"], text=item["label"], claims=item["claims"], test=item["test"][:500])
                    for item in factors[:3]],
    )


class PreflightRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    branch_type: str = Field(default="investigation", max_length=32)

    @field_validator("question")
    @classmethod
    def reject_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter a question.")
        return value.strip()


@router.post("/branches/preflight")
def branch_preflight_route(body: PreflightRequest, user: User, response: Response) -> dict:
    """Check whether a question can be answered directly via Claude + Python before creating a branch."""
    response.headers["Cache-Control"] = "no-store"
    if body.branch_type != "investigation":
        return {
            "mode": "investigate",
            "kind": "habit",
            "reason": "Habit branches are created directly.",
            "answer": None,
            "available_metrics": [],
            "suggested_questions": [],
            "missing_metrics": [],
        }

    with health_connection(user) as (conn, clock, _):
        result = preflight_branch_question(conn, clock, body.question)
        mode = result["mode"]
        if mode == "investigate":
            return {**result, "answer": None}

        if mode == "missing_data":
            hyp = build_missing_data_hypothesis(result["missing_metrics"], conn, clock)
            answer = Answer(red_flag=False, hypotheses=[Hypothesis(**hyp)], dropped_claims=0, sent_to_ai="")
            return {**result, "answer": answer.model_dump()}

        # mode == "direct_answer": try full Claude / Ask pipeline first, fall back to verified Python direct QA.
        fallback_cands = []
        if result["kind"] not in {"red_flag", "guidance"}:
            _, fallback_cands, _ = build_direct_qa(conn, clock, body.question)

    try:
        answer = ask(body.question, None, user.full_name, user.email, user=user)
        if answer.red_flag or answer.hypotheses:
            _persist_direct_qa_knowledge(user, body.question, answer, clock)
            return {**result, "answer": answer.model_dump()}
    except Exception:
        pass

    if fallback_cands:
        answer = Answer(
            red_flag=False,
            dropped_claims=0,
            sent_to_ai="",
            hypotheses=[Hypothesis.model_validate(item) for item in fallback_cands[:3]],
        )
        _persist_direct_qa_knowledge(user, body.question, answer, clock)
        return {**result, "answer": answer.model_dump()}
    return {**result, "mode": "investigate", "answer": None}


@router.get("/report/weekly")
def report_route(user: User, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    try:
        return weekly_report(user)
    except AudioUnavailable as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.get("/report/weekly/audio/{audio_id}")
def report_audio_route(audio_id: str) -> Response:
    audio = cached_audio(audio_id)
    if audio is None:
        raise HTTPException(404, "Audio not found.")
    return Response(audio, media_type="audio/mpeg", headers={"Cache-Control": "private, no-store"})


@router.get("/export/account")
def account_export_route(user: User) -> StreamingResponse:
    archive = build_account_export(user)

    def chunks():
        with archive:
            while chunk := archive.read(64 * 1024):
                yield chunk

    return StreamingResponse(chunks(), media_type="application/zip", headers={
        "Content-Disposition": 'attachment; filename="roottrace-account.zip"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    }, background=BackgroundTask(archive.close))
