"""REST routes for the Sitor-grade interactive blackboard."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from deeptutor.whiteboard.protocol import WHITEBOARD_SCHEMA_VERSION
from deeptutor.whiteboard.store import WhiteboardStore

router = APIRouter()


class RevertBoardRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: int = Field(ge=0)


class StudentStrokeItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stroke_id: str | None = Field(default=None, max_length=64)
    color: str = Field(default="#f472b6", max_length=24)
    width: float = Field(default=2.5, ge=0.5, le=24.0)
    points: list[tuple[float, float]] = Field(default_factory=list, max_length=4000)
    created_at: float | None = None


class SaveStudentStrokesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    strokes: list[StudentStrokeItem] = Field(default_factory=list, max_length=500)


class CheckpointEvaluateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    board_id: str = Field(default="", max_length=120)
    question: str = Field(min_length=1, max_length=800)
    learner_answer: str = Field(min_length=1, max_length=2000)
    expected_concepts: list[str] = Field(default_factory=list, max_length=12)
    board_context: str = Field(default="", max_length=2400)
    language: str = Field(default="zh", max_length=16)


class QuickAskMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=1500)


class QuickAskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=1200)
    board_title: str = Field(default="", max_length=200)
    element_summaries: list[str] = Field(default_factory=list, max_length=24)
    narration_context: str = Field(default="", max_length=1200)
    history: list[QuickAskMessage] = Field(default_factory=list, max_length=10)
    language: str = Field(default="zh", max_length=16)


class SaveReviewCardRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    board_id: str = Field(default="", max_length=120)
    session_id: str = Field(default="", max_length=120)
    title: str = Field(min_length=1, max_length=160)
    summary: str = Field(default="", max_length=1000)
    takeaways: list[str] = Field(default_factory=list, max_length=12)
    layout: str = Field(default="flow_tb", max_length=40)
    theme: str = Field(default="whiteboard", max_length=24)
    beats: list[dict[str, Any]] = Field(min_length=1, max_length=80)
    initial_delay_days: float = Field(default=1.0, ge=0.0, le=365.0)


class GradeReviewCardRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    quality: Literal["again", "hard", "good", "easy"] = "good"


def _extract_json_object(raw: str) -> dict[str, Any] | None:
    text = (raw or "").strip()
    if not text:
        return None
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    candidate = fenced.group(1) if fenced else text
    start = candidate.find("{")
    end = candidate.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        parsed = json.loads(candidate[start : end + 1])
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _fallback_evaluate_checkpoint(req: CheckpointEvaluateRequest) -> dict[str, Any]:
    answer = req.learner_answer.strip()
    answer_lower = answer.lower()
    concepts = [c.strip() for c in req.expected_concepts if c.strip()]
    is_zh = req.language.lower().startswith("zh")

    if concepts:
        hits = sum(1 for c in concepts if c.lower() in answer_lower)
        ratio = hits / len(concepts)
        passed = ratio >= 0.4 or (hits >= 1 and len(answer) >= 14)
        score = min(100, max(35, int(round(ratio * 100))))
    else:
        passed = len(answer) >= 8 and answer_lower not in {"不知道", "不懂", "idk", "no idea", "?"}
        score = 82 if passed else 30

    if passed:
        feedback = (
            "抓到核心逻辑了！表述得很清晰，可以继续往下一拍推进。"
            if is_zh
            else "You captured the core mechanism clearly. Ready to move on!"
        )
        hint = ""
    else:
        missing = concepts[0] if concepts else ""
        feedback = (
            "还差一点关键点，试着用自己的话把因果关系串起来。"
            if is_zh
            else "Almost there — try connecting the cause and effect in your own words."
        )
        hint = (
            f"提示：可以重点想想「{missing}」在这里起了什么作用。"
            if (is_zh and missing)
            else (f"Hint: think about the role of '{missing}' here." if missing else "")
        )
    return {
        "passed": passed,
        "score": score,
        "feedback": feedback,
        "hint": hint,
        "evaluated_by": "heuristic",
    }


@router.post("/checkpoint/evaluate")
async def evaluate_whiteboard_checkpoint(
    body: CheckpointEvaluateRequest,
) -> dict[str, Any]:
    """Evaluate a learner's own-words answer at a Sitor whiteboard checkpoint."""
    is_zh = body.language.lower().startswith("zh")
    concepts_str = ", ".join(body.expected_concepts) if body.expected_concepts else "(infer from question & board)"
    system_prompt = (
        "You are a warm, rigorous 1-on-1 Sitor whiteboard tutor evaluating a learner's "
        "short answer at a mid-lesson comprehension checkpoint. "
        "Judge conceptual understanding (NOT verbatim wording). "
        "Return ONLY a JSON object with keys: "
        '{"passed": boolean, "score": integer 0..100, "feedback": "1-2 warm direct sentences", "hint": "optional 1-sentence hint if not passed else empty string"}. '
        + ("Respond in Simplified Chinese." if is_zh else "Respond in English.")
    )
    user_prompt = (
        f"Board context:\n{body.board_context or '(none)'}\n\n"
        f"Checkpoint question:\n{body.question}\n\n"
        f"Key concepts to look for: {concepts_str}\n\n"
        f"Learner's answer:\n{body.learner_answer}"
    )

    try:
        from deeptutor.services.llm import complete

        raw = await asyncio.wait_for(
            complete(user_prompt, system_prompt=system_prompt, max_retries=1),
            timeout=25.0,
        )
        parsed = _extract_json_object(str(raw or ""))
        if parsed and "passed" in parsed and "feedback" in parsed:
            return {
                "passed": bool(parsed["passed"]),
                "score": max(0, min(100, int(parsed.get("score", 85 if parsed["passed"] else 45)))),
                "feedback": str(parsed["feedback"]).strip()[:500],
                "hint": str(parsed.get("hint") or "").strip()[:300],
                "evaluated_by": "llm",
            }
    except Exception:
        pass

    return _fallback_evaluate_checkpoint(body)


@router.post("/quick-ask")
async def quick_ask_whiteboard_region(body: QuickAskRequest) -> dict[str, Any]:
    """Side-channel lightweight Q&A for a box-selected whiteboard region without touching chat history."""
    is_zh = body.language.lower().startswith("zh")
    framed_lines = (
        "\n".join(f"- {item}" for item in body.element_summaries)
        if body.element_summaries
        else "- (learner framed an unlabeled region on the board)"
    )
    history_block = ""
    if body.history:
        history_block = "\nRecent side-bubble Q&A:\n" + "\n".join(
            f"{m.role}: {m.content}" for m in body.history[-6:]
        )

    system_prompt = (
        "You are a 1-on-1 Sitor whiteboard tutor answering a quick side-bubble question about "
        "one framed detail on the whiteboard. Do NOT restart the lesson or write a long essay. "
        "Give a crisp, intuitive explanation in 2-4 plain sentences (plus a short analogy or "
        "concrete example if helpful) so the learner immediately unblocks and resumes the board. "
        + ("Answer in Simplified Chinese." if is_zh else "Answer in English.")
    )
    user_prompt = (
        f"Board title: {body.board_title or 'Whiteboard'}\n"
        f"Framed elements inside selection box:\n{framed_lines}\n\n"
        f"Tutor narration at this moment:\n{body.narration_context or '(none)'}\n"
        f"{history_block}\n\n"
        f"Learner's quick question:\n{body.question}"
    )

    try:
        from deeptutor.services.llm import complete

        answer = await asyncio.wait_for(
            complete(user_prompt, system_prompt=system_prompt, max_retries=1),
            timeout=25.0,
        )
        cleaned = str(answer or "").strip()
        if cleaned:
            return {"answer": cleaned, "source": "llm"}
    except Exception as exc:
        err_msg = str(exc)
        if is_zh:
            fallback = (
                f"当前未能直连模型生成旁路解答（{err_msg[:120]}）。"
                "你可以点击下方「转入主白板展开画图」，或在终端确认 `agy` 登录状态后重试。"
            )
        else:
            fallback = (
                f"Could not reach the tutor model right now ({err_msg[:120]}). "
                "You can escalate this to the main whiteboard or retry once your model is connected."
            )
        return {"answer": fallback, "source": "fallback"}

    return {
        "answer": (
            "这块内容暂时没有返回解释，请换个问法或点击下方转入主白板展开讲解。"
            if is_zh
            else "No explanation returned — try rephrasing or escalate to the main board."
        ),
        "source": "fallback",
    }


@router.get("/reviews")
async def list_whiteboard_reviews(
    due_only: bool = Query(default=False),
) -> dict[str, Any]:
    """List archived whiteboard lessons with spaced-repetition due status."""
    store = WhiteboardStore()
    all_cards = await asyncio.to_thread(store.list_review_cards, due_only=False)
    due_count = sum(1 for c in all_cards if c.get("is_due"))
    cards = [c for c in all_cards if c.get("is_due")] if due_only else all_cards
    return {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "cards": cards,
        "due_count": due_count,
        "total_count": len(all_cards),
    }


@router.post("/reviews")
async def save_whiteboard_review(body: SaveReviewCardRequest) -> dict[str, Any]:
    """Archive a whiteboard lesson snapshot into the spaced-repetition review library."""
    store = WhiteboardStore()
    card = await asyncio.to_thread(
        store.save_review_card,
        title=body.title,
        beats=body.beats,
        board_id=body.board_id,
        session_id=body.session_id,
        summary=body.summary,
        takeaways=body.takeaways,
        layout=body.layout,
        theme=body.theme,
        initial_delay_days=body.initial_delay_days,
    )
    return {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "card": card,
    }


@router.post("/reviews/{review_id}/grade")
async def grade_whiteboard_review(
    review_id: str,
    body: GradeReviewCardRequest,
) -> dict[str, Any]:
    """Record a spaced-repetition recall outcome and compute the next review date."""
    store = WhiteboardStore()
    card = await asyncio.to_thread(store.grade_review_card, review_id, body.quality)
    if card is None:
        raise HTTPException(status_code=404, detail="Whiteboard review card not found")
    return {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "card": card,
    }


@router.delete("/reviews/{review_id}")
async def delete_whiteboard_review(review_id: str) -> dict[str, Any]:
    """Remove an archived whiteboard review card."""
    store = WhiteboardStore()
    deleted = await asyncio.to_thread(store.delete_review_card, review_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Whiteboard review card not found")
    return {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "deleted": True,
        "review_id": review_id,
    }


@router.get("/sessions/{session_id}")
async def get_session_whiteboard(session_id: str) -> dict[str, Any]:
    """Return the active blackboard state, checkpoints, and strokes for a session."""
    store = WhiteboardStore()
    board = await asyncio.to_thread(store.get_board_for_session, session_id)
    if board is None:
        return {
            "schema_version": WHITEBOARD_SCHEMA_VERSION,
            "board": None,
            "steps": [],
            "checkpoints": [],
            "student_strokes": [],
        }
    board_id = str(board["board_id"])
    steps, checkpoints, strokes = await asyncio.gather(
        asyncio.to_thread(store.list_steps, board_id, from_rev=0),
        asyncio.to_thread(store.list_checkpoints, board_id),
        asyncio.to_thread(store.list_student_strokes, board_id),
    )
    return {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "board": {
            "board_id": board_id,
            "session_id": board["session_id"],
            "title": board["title"],
            "layout": board["layout"],
            "current_revision": board["current_revision"],
            "scene": board["scene"].model_dump(mode="json"),
            "created_at": board["created_at"],
            "updated_at": board["updated_at"],
        },
        "steps": steps,
        "checkpoints": checkpoints,
        "student_strokes": strokes,
    }


@router.get("/boards/{board_id}/steps")
async def list_whiteboard_steps(
    board_id: str,
    from_rev: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    """List incremental beat steps after *from_rev* for timeline replay or reconnect."""
    store = WhiteboardStore()
    board = await asyncio.to_thread(store.get_board, board_id)
    if board is None:
        raise HTTPException(status_code=404, detail="Whiteboard not found")
    steps = await asyncio.to_thread(store.list_steps, board_id, from_rev=from_rev)
    return {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "board_id": board_id,
        "current_revision": board["current_revision"],
        "steps": steps,
    }


@router.post("/boards/{board_id}/revert")
async def revert_whiteboard(board_id: str, body: RevertBoardRequest) -> dict[str, Any]:
    """Revert a blackboard cleanly to an earlier revision."""
    store = WhiteboardStore()
    restored = await asyncio.to_thread(store.revert_to_revision, board_id, body.revision)
    if restored is None:
        raise HTTPException(status_code=404, detail="Whiteboard or target revision not found")
    return {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "board_id": board_id,
        "scene": restored.model_dump(mode="json"),
    }


@router.put("/boards/{board_id}/student-strokes")
async def save_student_strokes(
    board_id: str,
    body: SaveStudentStrokesRequest,
) -> dict[str, Any]:
    """Persist learner freehand chalk/pen annotations independently of AI beats."""
    store = WhiteboardStore()
    board = await asyncio.to_thread(store.get_board, board_id)
    if board is None:
        raise HTTPException(status_code=404, detail="Whiteboard not found")
    payload = [item.model_dump(mode="json", exclude_none=True) for item in body.strokes]
    await asyncio.to_thread(store.replace_student_strokes, board_id, payload)
    saved = await asyncio.to_thread(store.list_student_strokes, board_id)
    return {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "board_id": board_id,
        "student_strokes": saved,
    }
