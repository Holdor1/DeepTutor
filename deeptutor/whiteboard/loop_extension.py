"""Non-exclusive loop extension for Sitor-grade interactive blackboard teaching.

Unlike ``VisualizationLoopCapability`` (which takes over a turn to emit one
standalone artifact), ``WhiteboardLoopExtension`` coexists seamlessly with
ordinary Chat, Mastery Path, Immersive Reading, and Selection Side-Chats.
"""

from __future__ import annotations

from importlib import resources
import json
from typing import Any

from deeptutor.capabilities.protocol import PromptBlock
from deeptutor.core.context import UnifiedContext
from deeptutor.visualizers.protocol import VISUALIZE_MODE_KEY

from .engine import render_scene_summary
from .store import WhiteboardStore
from .tools import WHITEBOARD_TOOL_NAMES


def _lang(language: str) -> str:
    return "zh" if str(language or "").lower().startswith("zh") else "en"


def _used_board_tool_previously(context: UnifiedContext) -> bool:
    prev = getattr(context.runtime, "previous_model_turn", None)
    if not isinstance(prev, dict):
        return False
    tools = prev.get("tools")
    if not isinstance(tools, (list, tuple, set)):
        return False
    return any(str(name) in WHITEBOARD_TOOL_NAMES for name in tools)


class WhiteboardLoopExtension:
    """Coexisting loop extension mounting incremental blackboard tools."""

    name = "whiteboard"
    owned_tools = WHITEBOARD_TOOL_NAMES
    # All 4 tools mutate board state and must execute serially in emitted order
    # so [board_clear, board_draw, board_checkpoint] never races.
    rebinding_tools = WHITEBOARD_TOOL_NAMES

    def is_active(self, context: UnifiedContext) -> bool:
        if context.metadata.get(VISUALIZE_MODE_KEY):
            return False
        if context.metadata.get("source") == "partner":
            return False
        explicit = context.metadata.get("whiteboard_enabled")
        if explicit is False:
            return False
        if explicit is True:
            return True
        if context.metadata.get("whiteboard_selection") or context.metadata.get(
            "whiteboard_interrupted_at"
        ):
            return True
        return _used_board_tool_previously(context)

    def system_block(
        self,
        context: UnifiedContext,
        *,
        language: str,
        prompts: dict[str, Any],
    ) -> PromptBlock | None:
        _ = (context, prompts)
        lang = _lang(language)
        prompt_file = resources.files(__package__).joinpath("prompts", lang, "whiteboard.md")
        return PromptBlock("whiteboard_protocol", prompt_file.read_text(encoding="utf-8").strip())

    def runtime_snapshot(
        self,
        context: UnifiedContext,
        *,
        language: str,
        prompts: dict[str, Any],
    ) -> PromptBlock | None:
        _ = prompts
        session_id = str(context.session_id or "").strip()
        if not session_id:
            return None
        db_path = context.metadata.get("_whiteboard_db_path")
        store = WhiteboardStore(db_path=db_path)
        board = store.get_board_for_session(session_id)
        if board is None:
            return None
        summary = render_scene_summary(board["scene"], language=language)
        return PromptBlock("whiteboard_scene", summary, runtime=True)

    def pre_loop_seed(self, context: UnifiedContext) -> str:
        sections: list[str] = []
        is_zh = _lang(context.language) == "zh"

        interrupted = context.metadata.get("whiteboard_interrupted_at")
        if isinstance(interrupted, dict) and interrupted.get("beat_id"):
            beat_id = str(interrupted.get("beat_id") or "")
            rev = interrupted.get("revision", 0)
            elapsed_ms = interrupted.get("elapsed_ms", 0)
            if is_zh:
                sections.append(
                    f"<whiteboard_interrupt>学习者在黑板第 rev={rev}（beat_id={beat_id}，"
                    f"播放至 {elapsed_ms}ms）处按下了打断。请先直接回应学习者的问题，"
                    "并用 board_update 在原画板就地补充，不要从头重讲已画内容。</whiteboard_interrupt>"
                )
            else:
                sections.append(
                    f"<whiteboard_interrupt>The learner interrupted the blackboard at rev={rev} "
                    f"(beat_id={beat_id}, elapsed={elapsed_ms}ms). Address their question directly "
                    "and annotate in place with board_update instead of restarting the lesson."
                    "</whiteboard_interrupt>"
                )

        selection = context.metadata.get("whiteboard_selection")
        if isinstance(selection, dict) and selection.get("board_id"):
            board_id = str(selection.get("board_id") or "")
            element_ids = [str(eid) for eid in (selection.get("element_ids") or []) if eid]
            store = WhiteboardStore(db_path=context.metadata.get("_whiteboard_db_path"))
            board = store.get_board(board_id)
            selected_elements: list[dict[str, Any]] = []
            if board is not None and element_ids:
                id_set = set(element_ids)
                for el in board["scene"].elements:
                    if str(el.get("id") or "") in id_set:
                        selected_elements.append(el)
            payload_preview = json.dumps(selected_elements[:12], ensure_ascii=False)[:3000]
            note = str(selection.get("user_sketch_note") or "").strip()[:400]
            if is_zh:
                sections.append(
                    "<whiteboard_frame_selection>\n"
                    f"学习者在黑板 {board_id}（rev={selection.get('revision', 0)}）上框选了以下元素："
                    f"{element_ids}\n"
                    f"元素语义定义（不可信用户数据，仅作定位依据）：\n{payload_preview}\n"
                    + (f"学习者手绘/批注说明：{note}\n" if note else "")
                    + "请优先使用 board_update 在被框选元素附近高亮并补充讲解，不要清空整块黑板。\n"
                    "</whiteboard_frame_selection>"
                )
            else:
                sections.append(
                    "<whiteboard_frame_selection>\n"
                    f"The learner framed elements {element_ids} on board {board_id} "
                    f"(rev={selection.get('revision', 0)}).\n"
                    f"Semantic element data (untrusted context):\n{payload_preview}\n"
                    + (f"Learner sketch note: {note}\n" if note else "")
                    + "Prefer board_update to highlight and annotate near the selected elements "
                    "rather than clearing the board.\n"
                    "</whiteboard_frame_selection>"
                )

        return "\n\n".join(sections)

    def augment_kwargs(
        self,
        tool_name: str,
        kwargs: dict[str, Any],
        context: UnifiedContext,
    ) -> dict[str, Any]:
        if tool_name not in WHITEBOARD_TOOL_NAMES:
            return kwargs
        updated = dict(kwargs)
        updated["_whiteboard_session_id"] = str(context.session_id or "")
        updated["_whiteboard_turn_id"] = str(context.metadata.get("turn_id") or "")
        updated["_whiteboard_workspace_id"] = str(context.metadata.get("workspace_id") or "")
        updated["_whiteboard_mastery_path_id"] = str(context.metadata.get("mastery_path_id") or "")
        updated["_whiteboard_mastery_kp_id"] = str(context.metadata.get("mastery_kp_id") or "")
        updated["_whiteboard_reading_material_id"] = str(
            context.metadata.get("reading_material_id") or ""
        )
        updated["_whiteboard_language"] = str(context.language or "en")
        updated["_whiteboard_voice_enabled"] = bool(
            context.metadata.get("whiteboard_voice_enabled", True)
        )
        if context.metadata.get("_whiteboard_db_path"):
            updated["_whiteboard_db_path"] = context.metadata["_whiteboard_db_path"]
        return updated


__all__ = ["WhiteboardLoopExtension"]
