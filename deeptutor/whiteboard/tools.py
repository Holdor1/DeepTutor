"""Coexisting agent tools for Sitor-grade interactive blackboard teaching."""

from __future__ import annotations

import asyncio
from typing import Any
import uuid

from deeptutor.core.tool_protocol import BaseTool, ToolDefinition, ToolResult

from .engine import WhiteboardValidationError, apply_beats, clear_scene
from .protocol import (
    MAX_BEATS_PER_CALL,
    WHITEBOARD_SCHEMA_VERSION,
    WhiteboardScene,
)
from .store import WhiteboardStore

WHITEBOARD_TOOL_NAMES: tuple[str, ...] = (
    "board_draw",
    "board_update",
    "board_clear",
    "board_checkpoint",
)

_ELEMENT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "description": (
        "Semantic board element. Required: 'kind' and ASCII 'id'. "
        "Kinds: text(text,variant?:title|heading|label|caption,align?), "
        "sketch(shape:curve|wave|line|polyline|ellipse|rays,points:[[x,y],...],wavelength?,amplitude?,stroke_width?,arrow?,dashed?,label?), "
        "section(title), node(label?,sublabel?,shape?:rect|pill|diamond|circle|cylinder|sun|dot|cloud,fill_style?:none|tint|hachure,badge?,code_ref?), "
        "edge(from_id,to_id,label?,style?,arrow?), formula(latex,label?,steps?), "
        "code_block(language,code,title?,highlight_lines?), callout(variant,title,body,target_id?), "
        "table(headers,rows,title?), bullet_list(items,title?,ordered?), "
        "axes_plot(x_range,y_range,series), highlight_ring(target_ids,effect?,label?,tone?,ephemeral?)."
    ),
    "properties": {
        "kind": {
            "type": "string",
            "enum": [
                "text",
                "sketch",
                "section",
                "node",
                "edge",
                "formula",
                "code_block",
                "callout",
                "table",
                "bullet_list",
                "axes_plot",
                "highlight_ring",
            ],
        },
        "id": {"type": "string"},
        "tone": {
            "type": "string",
            "enum": ["neutral", "blue", "teal", "green", "amber", "coral", "purple", "red"],
        },
        "placement": {
            "type": "object",
            "properties": {
                "zone": {
                    "type": "string",
                    "enum": ["header", "main", "left", "right", "bottom", "sidebar"],
                },
                "group_id": {"type": "string"},
                "relative_to": {"type": "string"},
                "position": {
                    "type": "string",
                    "enum": ["below", "right_of", "left_of", "above", "inside", "align_top"],
                },
                "order": {"type": "integer"},
                "x": {"type": "number", "minimum": 0, "maximum": 100},
                "y": {"type": "number", "minimum": 0, "maximum": 100},
                "w": {"type": "number", "minimum": 1, "maximum": 100},
                "h": {"type": "number", "minimum": 1, "maximum": 100},
            },
        },
    },
    "required": ["kind", "id"],
}

_OP_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "op": {
            "type": "string",
            "enum": [
                "add",
                "update",
                "remove",
                "reveal_formula_step",
                "highlight",
                "clear_ephemeral",
                "focus",
            ],
        },
        "element": _ELEMENT_SCHEMA,
        "target_id": {"type": "string"},
        "target_ids": {"type": "array", "items": {"type": "string"}},
        "patch": {"type": "object"},
        "step_index": {"type": "integer"},
        "effect": {
            "type": "string",
            "enum": ["ring", "underline", "bracket", "pulse", "dim_others"],
        },
        "tone": {
            "type": "string",
            "enum": ["neutral", "blue", "teal", "green", "amber", "coral", "purple", "red"],
        },
        "label": {"type": "string"},
        "ephemeral": {"type": "boolean"},
        "zoom": {"type": "string", "enum": ["fit", "tight", "overview"]},
        "at_phrase": {"type": "string"},
    },
    "required": ["op"],
}

_BEAT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "title": {"type": "string", "description": "Short beat heading (2-10 words)."},
        "narration": {
            "type": "string",
            "description": "Concise spoken explanation synchronized with this beat's strokes.",
        },
        "stroke_style": {"type": "string", "enum": ["hand_drawn", "clean"]},
        "pace": {"type": "string", "enum": ["slow", "normal", "fast"]},
        "camera_focus": {"type": "array", "items": {"type": "string"}},
        "ops": {
            "type": "array",
            "items": _OP_SCHEMA,
            "minItems": 1,
        },
    },
    "required": ["ops"],
}


def _resolve_store(kwargs: dict[str, Any]) -> WhiteboardStore:
    db_path = kwargs.get("_whiteboard_db_path")
    return WhiteboardStore(db_path=db_path)


def _ensure_board(store: WhiteboardStore, kwargs: dict[str, Any]) -> tuple[str, WhiteboardScene]:
    session_id = str(kwargs.get("_whiteboard_session_id") or kwargs.get("_session_id") or "")
    board = store.get_or_create_board(
        session_id,
        workspace_id=str(kwargs.get("_whiteboard_workspace_id") or ""),
        mastery_path_id=str(kwargs.get("_whiteboard_mastery_path_id") or ""),
        mastery_kp_id=str(kwargs.get("_whiteboard_mastery_kp_id") or ""),
        reading_material_id=str(kwargs.get("_whiteboard_reading_material_id") or ""),
    )
    return str(board["board_id"]), board["scene"]


async def _run_beats_tool(
    *,
    op_kind: str,
    kwargs: dict[str, Any],
    allow_replace: bool,
) -> ToolResult:
    event_sink = kwargs.get("event_sink")
    raw_beats = kwargs.get("beats")
    if not isinstance(raw_beats, list) or not raw_beats:
        return ToolResult(
            content="Validation error: 'beats' must be a non-empty list of beat objects.",
            success=False,
        )

    store = _resolve_store(kwargs)
    board_id, current_scene = await asyncio.to_thread(_ensure_board, store, kwargs)
    prev_rev = int(current_scene.revision)

    layout = kwargs.get("layout") if allow_replace else None
    title = kwargs.get("title") if allow_replace else None
    append = bool(kwargs.get("append", True)) if allow_replace else True

    try:
        applied = apply_beats(
            current_scene,
            raw_beats,
            layout=layout,
            title=title,
            append=append,
        )
    except WhiteboardValidationError as exc:
        return ToolResult(
            content=f"Whiteboard validation failed: {exc}. Fix the schema/id reference and retry.",
            success=False,
            metadata={"whiteboard_error": str(exc)},
        )

    step_rows = [
        {
            "revision": beat.revision,
            "beat_id": beat.beat_id,
            "op_kind": op_kind,
            "payload": {
                "title": beat.title,
                "layout": beat.layout,
                "stroke_style": beat.stroke_style,
                "pace": beat.pace,
                "camera_focus": beat.camera_focus,
                "ops": beat.ops,
            },
            "scene_after_json": beat.scene_after_json,
            "narration": beat.narration,
            "subtitle_cues": beat.subtitle_cues,
            "op_timings": beat.op_timings,
            "duration_ms": beat.duration_ms,
        }
        for beat in applied.beats
    ]

    committed_scene = await asyncio.to_thread(
        store.commit_steps,
        board_id,
        scene=applied.scene,
        steps=step_rows,
        turn_id=str(kwargs.get("_whiteboard_turn_id") or kwargs.get("_turn_id") or ""),
        mastery_kp_id=str(kwargs.get("_whiteboard_mastery_kp_id") or ""),
    )

    total_beats = len(applied.beats)
    if callable(event_sink):
        for beat in applied.beats:
            beat_payload = {
                "schema_version": WHITEBOARD_SCHEMA_VERSION,
                "board_id": board_id,
                "revision": beat.revision,
                "beat_id": beat.beat_id,
                "beat_index": beat.beat_index,
                "total_beats": total_beats,
                "title": beat.title or committed_scene.title,
                "board_title": committed_scene.title,
                "layout": beat.layout,
                "stroke_style": beat.stroke_style,
                "pace": beat.pace,
                "camera_focus": beat.camera_focus,
                "ops": beat.ops,
                "narration": beat.narration,
                "subtitle_cues": beat.subtitle_cues,
                "op_timings": beat.op_timings,
                "duration_ms": beat.duration_ms,
                "audio_mode": "silent_estimated",
                "audio_url": None,
                "replaced": not append and beat.beat_index == 0,
            }
            label = beat.title or f"Blackboard step {beat.beat_index + 1}/{total_beats}"
            await event_sink(
                "whiteboard_beat",
                message=label,
                metadata={"whiteboard": beat_payload},
            )

    patch_meta = {
        "schema_version": WHITEBOARD_SCHEMA_VERSION,
        "board_id": board_id,
        "title": committed_scene.title,
        "layout": committed_scene.layout,
        "from_revision": prev_rev,
        "to_revision": committed_scene.revision,
        "beat_ids": [b.beat_id for b in applied.beats],
        "element_count": len(committed_scene.elements),
    }
    summary = (
        f"Committed {total_beats} blackboard beat(s) to board {board_id} "
        f"(revision {prev_rev} -> {committed_scene.revision}, "
        f"{len(committed_scene.elements)} elements total)."
    )
    return ToolResult(
        content=summary,
        success=True,
        terminate_turn=False,
        metadata={"whiteboard_patch": patch_meta},
        public_result={"content": summary, "metadata": {"whiteboard_patch": patch_meta}},
    )


class BoardDrawTool(BaseTool):
    """Draw one or more ordered teaching beats onto the session's persistent blackboard."""

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name="board_draw",
            description=(
                "Draw ordered visual teaching beats on the learner's interactive blackboard "
                "while continuing your explanation in chat. Emit semantic elements (nodes, edges, "
                "formulas, code blocks, callouts, tables, bullet lists, 2D plots) without raw pixel "
                "coordinates. Defaults to appending onto the infinite canvas so prior context stays."
            ),
            raw_parameters={
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "Optional board title."},
                    "layout": {
                        "type": "string",
                        "enum": [
                            "flow_tb",
                            "flow_lr",
                            "split_lr",
                            "grid_2x2",
                            "derivation_stack",
                            "radial",
                            "axes_2d",
                            "free_zone",
                            "architecture",
                            "roadmap",
                        ],
                        "description": "High-level layout strategy for newly added elements.",
                    },
                    "append": {
                        "type": "boolean",
                        "default": True,
                        "description": "True (default) adds incrementally; False starts a fresh canvas.",
                    },
                    "beats": {
                        "type": "array",
                        "items": _BEAT_SCHEMA,
                        "minItems": 1,
                        "maxItems": MAX_BEATS_PER_CALL,
                    },
                },
                "required": ["beats"],
                "additionalProperties": False,
            },
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        return await _run_beats_tool(op_kind="draw", kwargs=kwargs, allow_replace=True)


class BoardUpdateTool(BaseTool):
    """Incrementally update, annotate, highlight, or reveal steps on the current blackboard."""

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name="board_update",
            description=(
                "Incrementally update existing elements on the blackboard: highlight key nodes, "
                "reveal the next formula derivation step, attach a callout next to a framed item, "
                "or patch/remove elements without redrawing the whole board."
            ),
            raw_parameters={
                "type": "object",
                "properties": {
                    "beats": {
                        "type": "array",
                        "items": _BEAT_SCHEMA,
                        "minItems": 1,
                        "maxItems": MAX_BEATS_PER_CALL,
                    },
                },
                "required": ["beats"],
                "additionalProperties": False,
            },
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        return await _run_beats_tool(op_kind="update", kwargs=kwargs, allow_replace=False)


class BoardClearTool(BaseTool):
    """Clear ephemeral highlights, one zone, or the full blackboard (auto-checkpointing first)."""

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name="board_clear",
            description=(
                "Clear temporary highlights ('ephemeral'), one logical zone ('zone'), "
                "or reset the whole board ('all'). Clearing 'all' automatically saves a "
                "checkpoint if the board has existing elements."
            ),
            raw_parameters={
                "type": "object",
                "properties": {
                    "mode": {
                        "type": "string",
                        "enum": ["all", "ephemeral", "zone"],
                        "default": "ephemeral",
                    },
                    "zone": {
                        "type": "string",
                        "enum": ["header", "main", "left", "right", "bottom", "sidebar"],
                    },
                    "auto_checkpoint_title": {"type": "string"},
                },
                "required": ["mode"],
                "additionalProperties": False,
            },
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        event_sink = kwargs.get("event_sink")
        mode = str(kwargs.get("mode") or "ephemeral").strip().lower()
        zone = kwargs.get("zone")
        store = _resolve_store(kwargs)
        board_id, current_scene = await asyncio.to_thread(_ensure_board, store, kwargs)
        prev_rev = int(current_scene.revision)

        checkpoint_id = ""
        if mode == "all" and current_scene.elements:
            cp = await asyncio.to_thread(
                store.save_checkpoint,
                board_id,
                scene=current_scene,
                title=str(kwargs.get("auto_checkpoint_title") or current_scene.title or "Before clear"),
                summary="Auto-saved before clearing the blackboard.",
                turn_id=str(kwargs.get("_whiteboard_turn_id") or kwargs.get("_turn_id") or ""),
                mastery_kp_id=str(kwargs.get("_whiteboard_mastery_kp_id") or ""),
            )
            checkpoint_id = cp.checkpoint_id

        try:
            next_scene = clear_scene(current_scene, mode=mode, zone=zone)
        except WhiteboardValidationError as exc:
            return ToolResult(content=f"board_clear failed: {exc}", success=False)

        beat_id = f"clear_{next_scene.revision}_{uuid.uuid4().hex[:6]}"
        committed = await asyncio.to_thread(
            store.commit_steps,
            board_id,
            scene=next_scene,
            steps=[
                {
                    "revision": next_scene.revision,
                    "beat_id": beat_id,
                    "op_kind": "clear",
                    "payload": {"mode": mode, "zone": zone, "ops": []},
                    "scene_after_json": next_scene.model_dump_json(),
                    "narration": "",
                    "subtitle_cues": [],
                    "op_timings": [],
                    "duration_ms": 0,
                }
            ],
            turn_id=str(kwargs.get("_whiteboard_turn_id") or kwargs.get("_turn_id") or ""),
            mastery_kp_id=str(kwargs.get("_whiteboard_mastery_kp_id") or ""),
        )

        clear_payload = {
            "schema_version": WHITEBOARD_SCHEMA_VERSION,
            "board_id": board_id,
            "revision": committed.revision,
            "beat_id": beat_id,
            "mode": mode,
            "zone": zone,
            "checkpoint_id": checkpoint_id or None,
        }
        if callable(event_sink):
            await event_sink(
                "whiteboard_clear",
                message=f"Cleared blackboard ({mode})",
                metadata={"whiteboard": clear_payload},
            )

        patch_meta = {
            "schema_version": WHITEBOARD_SCHEMA_VERSION,
            "board_id": board_id,
            "from_revision": prev_rev,
            "to_revision": committed.revision,
            "cleared_mode": mode,
            "checkpoint_id": checkpoint_id or None,
        }
        summary = f"Cleared blackboard ({mode}); board {board_id} is now at revision {committed.revision}."
        return ToolResult(
            content=summary,
            success=True,
            terminate_turn=False,
            metadata={"whiteboard_patch": patch_meta},
            public_result={"content": summary, "metadata": {"whiteboard_patch": patch_meta}},
        )


class BoardCheckpointTool(BaseTool):
    """Save a named milestone checkpoint (and optional comprehension check question) on the board."""

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name="board_checkpoint",
            description=(
                "Save a named milestone checkpoint on the blackboard timeline after completing "
                "a cohesive concept. Include 'question' and 'expected_concepts' to pause and verify "
                "the learner truly understands before moving on (Sitor 'Your turn' check)."
            ),
            raw_parameters={
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "Short milestone title."},
                    "summary": {"type": "string", "description": "1-2 sentence synthesis."},
                    "takeaways": {
                        "type": "array",
                        "items": {"type": "string"},
                        "maxItems": 8,
                    },
                    "question": {
                        "type": "string",
                        "description": (
                            "Concise comprehension question prompting the learner to explain "
                            "the mechanism in their own words before unlocking the next beat."
                        ),
                    },
                    "expected_concepts": {
                        "type": "array",
                        "items": {"type": "string"},
                        "maxItems": 8,
                        "description": "Key concepts expected in a passing learner explanation.",
                    },
                },
                "required": ["title"],
                "additionalProperties": False,
            },
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        event_sink = kwargs.get("event_sink")
        title = str(kwargs.get("title") or "").strip()
        if not title:
            return ToolResult(content="board_checkpoint requires a non-empty title.", success=False)
        store = _resolve_store(kwargs)
        board_id, current_scene = await asyncio.to_thread(_ensure_board, store, kwargs)
        cp = await asyncio.to_thread(
            store.save_checkpoint,
            board_id,
            scene=current_scene,
            title=title,
            summary=str(kwargs.get("summary") or ""),
            takeaways=kwargs.get("takeaways") if isinstance(kwargs.get("takeaways"), list) else [],
            question=str(kwargs.get("question") or ""),
            expected_concepts=(
                kwargs.get("expected_concepts")
                if isinstance(kwargs.get("expected_concepts"), list)
                else []
            ),
            turn_id=str(kwargs.get("_whiteboard_turn_id") or kwargs.get("_turn_id") or ""),
            mastery_kp_id=str(kwargs.get("_whiteboard_mastery_kp_id") or ""),
        )
        cp_dict = cp.model_dump(mode="json")
        if callable(event_sink):
            await event_sink(
                "whiteboard_checkpoint",
                message=f"Checkpoint: {cp.title}",
                metadata={"whiteboard_checkpoint": cp_dict},
            )
        summary = f"Saved blackboard checkpoint '{cp.title}' at revision {cp.revision}."
        return ToolResult(
            content=summary,
            success=True,
            terminate_turn=False,
            metadata={"whiteboard_checkpoint": cp_dict},
            public_result={"content": summary, "metadata": {"whiteboard_checkpoint": cp_dict}},
        )


WHITEBOARD_TOOL_TYPES: tuple[type[BaseTool], ...] = (
    BoardDrawTool,
    BoardUpdateTool,
    BoardClearTool,
    BoardCheckpointTool,
)

__all__ = [
    "BoardCheckpointTool",
    "BoardClearTool",
    "BoardDrawTool",
    "BoardUpdateTool",
    "WHITEBOARD_TOOL_NAMES",
    "WHITEBOARD_TOOL_TYPES",
]
