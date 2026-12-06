"""Pure deterministic reducer, validator, and timing scheduler for the blackboard.

Zero IO, zero API imports: validates every beat batch before mutating any state,
computes subtitle cues and stroke op timings, and produces compact scene
summaries for prompt-cache-friendly runtime snapshots.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass
import re
from typing import Any
import uuid

from pydantic import TypeAdapter, ValidationError

from .protocol import (
    MAX_BEATS_PER_CALL,
    MAX_ELEMENTS_PER_BOARD,
    LayoutMode,
    OpTiming,
    SubtitleCue,
    WhiteboardBeat,
    WhiteboardElement,
    WhiteboardOp,
    WhiteboardScene,
)

_ELEMENT_ADAPTER: TypeAdapter[WhiteboardElement] = TypeAdapter(WhiteboardElement)
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[。！？；.!?;])\s+|(?<=[，,])\s*(?=.{12,})")
_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")

_PACE_MULTIPLIER: dict[str, float] = {
    "slow": 1.25,
    "normal": 1.0,
    "fast": 0.8,
}


class WhiteboardValidationError(ValueError):
    """Raised when a beat batch violates scene schema or referential invariants."""


@dataclass(frozen=True)
class ScheduledBeat:
    beat_id: str
    beat_index: int
    revision: int
    title: str
    narration: str
    stroke_style: str
    pace: str
    layout: str
    camera_focus: list[str]
    ops: list[dict[str, Any]]
    subtitle_cues: list[dict[str, Any]]
    op_timings: list[dict[str, Any]]
    duration_ms: int
    scene_after_json: str = "{}"


@dataclass(frozen=True)
class ApplyBeatsResult:
    scene: WhiteboardScene
    beats: list[ScheduledBeat]


def _balanced_dollars(latex: str) -> bool:
    """Check whether unescaped `$` delimiters in a LaTeX snippet are balanced."""
    count = 0
    escaped = False
    for ch in latex:
        if escaped:
            escaped = False
            continue
        if ch == "\\":
            escaped = True
            continue
        if ch == "$":
            count += 1
    return count % 2 == 0


def _estimate_duration_ms(narration: str, op_count: int, pace: str = "normal") -> int:
    text = str(narration or "").strip()
    mult = _PACE_MULTIPLIER.get(pace, 1.0)
    if not text:
        base_ms = max(1600, op_count * 750)
        return int(min(12000, base_ms * mult))
    cjk_chars = len(_CJK_RE.findall(text))
    other_chars = max(0, len(text) - cjk_chars)
    # 4.2 CJK chars/s, 14.5 Latin chars/s
    seconds = (cjk_chars / 4.2) + (other_chars / 14.5)
    ms = int(round(seconds * 1000 * mult))
    floor_ms = max(1800, op_count * 450)
    return max(floor_ms, min(22000, ms))


def _build_subtitle_cues(narration: str, duration_ms: int) -> list[SubtitleCue]:
    text = str(narration or "").strip()
    if not text:
        return []
    raw_parts = [part.strip() for part in _SENTENCE_SPLIT_RE.split(text) if part.strip()]
    if not raw_parts:
        raw_parts = [text]
    # Merge tiny trailing fragments (< 4 chars) into their predecessor.
    clauses: list[str] = []
    for part in raw_parts:
        if clauses and len(part) < 4:
            clauses[-1] = f"{clauses[-1]} {part}".strip()
        else:
            clauses.append(part)
    total_weight = sum(max(1, len(c)) for c in clauses)
    cues: list[SubtitleCue] = []
    cursor = 0
    for idx, clause in enumerate(clauses):
        if idx == len(clauses) - 1:
            end = duration_ms
        else:
            share = int(round(duration_ms * (max(1, len(clause)) / total_weight)))
            end = min(duration_ms, cursor + max(300, share))
        cues.append(SubtitleCue(text=clause, start_ms=cursor, end_ms=max(cursor, end)))
        cursor = end
    return cues


def _op_weight(op: WhiteboardOp) -> float:
    if op.op == "add" and op.element is not None:
        kind = op.element.kind
        if kind in {"formula", "axes_plot", "table", "code_block"}:
            return 2.0
        if kind in {"sketch"}:
            return 1.5
        if kind in {"text"}:
            return 0.9
        if kind in {"edge", "highlight_ring"}:
            return 0.65
        return 1.15
    if op.op in {"highlight", "focus", "clear_ephemeral", "remove"}:
        return 0.5
    return 0.9


def _schedule_op_timings(
    ops: list[WhiteboardOp],
    cues: list[SubtitleCue],
    duration_ms: int,
) -> list[OpTiming]:
    if not ops:
        return []
    # Reserve the final 8% of the beat for visual breathing room while narration finishes.
    usable_ms = max(600, int(duration_ms * 0.92))
    weights = [_op_weight(op) for op in ops]
    total_w = sum(weights) or 1.0

    timings: list[OpTiming] = []
    cursor = 0
    for idx, op in enumerate(ops):
        span = max(250, int(round(usable_ms * (weights[idx] / total_w))))
        start = cursor
        if op.at_phrase and cues:
            phrase = op.at_phrase.strip().lower()
            for cue in cues:
                if phrase and phrase in cue.text.lower():
                    start = cue.start_ms
                    break
        end = min(duration_ms, start + span)
        timings.append(OpTiming(op_index=idx, start_ms=start, end_ms=max(start + 120, end)))
        cursor = min(usable_ms, max(cursor, end))
    return timings


def _validate_element_semantics(element: WhiteboardElement, existing_ids: set[str], ctx: str) -> None:
    if element.id in existing_ids:
        raise WhiteboardValidationError(
            f"{ctx}: element id {element.id!r} already exists; use board_update or a new id"
        )
    if element.kind == "edge":
        if element.from_id not in existing_ids:
            raise WhiteboardValidationError(
                f"{ctx}: edge {element.id!r} references missing from_id {element.from_id!r}"
            )
        if element.to_id not in existing_ids:
            raise WhiteboardValidationError(
                f"{ctx}: edge {element.id!r} references missing to_id {element.to_id!r}"
            )
        return
    if element.kind == "highlight_ring":
        missing = [tid for tid in element.target_ids if tid not in existing_ids]
        if missing:
            raise WhiteboardValidationError(
                f"{ctx}: highlight_ring {element.id!r} references missing targets {missing!r}"
            )
        return
    if element.kind == "callout" and element.target_id and element.target_id not in existing_ids:
        raise WhiteboardValidationError(
            f"{ctx}: callout {element.id!r} references missing target_id {element.target_id!r}"
        )
    if element.kind == "formula":
        if not _balanced_dollars(element.latex):
            raise WhiteboardValidationError(
                f"{ctx}: formula {element.id!r} has unbalanced '$' delimiters"
            )
        for step_idx, step_tex in enumerate(element.steps):
            if not _balanced_dollars(step_tex):
                raise WhiteboardValidationError(
                    f"{ctx}: formula {element.id!r} step[{step_idx}] has unbalanced '$'"
                )
    if element.kind == "axes_plot":
        for series in element.series:
            if series.kind == "fn" and not str(series.expr or "").strip():
                raise WhiteboardValidationError(
                    f"{ctx}: axes_plot {element.id!r} series {series.id!r} requires non-empty expr"
                )
            if series.kind != "fn" and not series.coords:
                raise WhiteboardValidationError(
                    f"{ctx}: axes_plot {element.id!r} series {series.id!r} requires coords"
                )
    placement = getattr(element, "placement", None)
    if placement is not None:
        if placement.group_id and placement.group_id not in existing_ids:
            raise WhiteboardValidationError(
                f"{ctx}: element {element.id!r} references missing group_id {placement.group_id!r}"
            )
        if placement.relative_to and placement.relative_to not in existing_ids:
            raise WhiteboardValidationError(
                f"{ctx}: element {element.id!r} references missing relative_to "
                f"{placement.relative_to!r}"
            )


def apply_beats(
    scene: WhiteboardScene,
    raw_beats: list[dict[str, Any]] | list[WhiteboardBeat],
    *,
    layout: LayoutMode | None = None,
    title: str | None = None,
    append: bool = True,
) -> ApplyBeatsResult:
    """Validate and apply an ordered batch of beats to a copy of *scene*."""
    if not raw_beats:
        raise WhiteboardValidationError("beats must contain at least one beat")
    if len(raw_beats) > MAX_BEATS_PER_CALL:
        raise WhiteboardValidationError(
            f"too many beats ({len(raw_beats)}); maximum per call is {MAX_BEATS_PER_CALL}"
        )

    parsed_beats: list[WhiteboardBeat] = []
    for idx, raw in enumerate(raw_beats):
        if isinstance(raw, WhiteboardBeat):
            parsed_beats.append(raw)
        else:
            try:
                parsed_beats.append(WhiteboardBeat.model_validate(raw))
            except ValidationError as exc:
                raise WhiteboardValidationError(f"beat[{idx}] schema error: {exc}") from exc

    next_scene = scene.model_copy(deep=True)
    if not append:
        next_scene.elements = []
    if layout is not None:
        next_scene.layout = layout
    if title is not None and title.strip():
        next_scene.title = title.strip()[:160]

    elements_by_id: dict[str, dict[str, Any]] = {
        str(el["id"]): el for el in next_scene.elements if isinstance(el, dict) and el.get("id")
    }
    ordered_ids: list[str] = [
        str(el["id"]) for el in next_scene.elements if isinstance(el, dict) and el.get("id")
    ]

    scheduled: list[ScheduledBeat] = []
    current_rev = int(next_scene.revision)

    for beat_idx, beat in enumerate(parsed_beats):
        normalized_ops: list[dict[str, Any]] = []
        for op_idx, op in enumerate(beat.ops):
            ctx = f"beat[{beat_idx}].ops[{op_idx}]"
            existing_ids = set(elements_by_id)

            if op.op == "add":
                if op.element is None:
                    raise WhiteboardValidationError(f"{ctx}: 'add' op requires 'element'")
                _validate_element_semantics(op.element, existing_ids, ctx)
                if len(elements_by_id) >= MAX_ELEMENTS_PER_BOARD:
                    raise WhiteboardValidationError(
                        f"{ctx}: board reached maximum element limit ({MAX_ELEMENTS_PER_BOARD}); "
                        "call board_clear first"
                    )
                dumped = op.element.model_dump(mode="json")
                elements_by_id[op.element.id] = dumped
                ordered_ids.append(op.element.id)
                normalized_ops.append(op.model_dump(mode="json", exclude_none=True))

            elif op.op == "update":
                if not op.target_id or op.target_id not in elements_by_id:
                    raise WhiteboardValidationError(
                        f"{ctx}: 'update' target_id {op.target_id!r} not found on board"
                    )
                if not isinstance(op.patch, dict) or not op.patch:
                    raise WhiteboardValidationError(f"{ctx}: 'update' requires non-empty patch")
                merged = copy.deepcopy(elements_by_id[op.target_id])
                for key, val in op.patch.items():
                    if key in {"id", "kind"}:
                        continue
                    merged[key] = val
                try:
                    validated = _ELEMENT_ADAPTER.validate_python(merged)
                except ValidationError as exc:
                    raise WhiteboardValidationError(f"{ctx}: invalid patch: {exc}") from exc
                elements_by_id[op.target_id] = validated.model_dump(mode="json")
                normalized_ops.append(op.model_dump(mode="json", exclude_none=True))

            elif op.op == "remove":
                if not op.target_id or op.target_id not in elements_by_id:
                    raise WhiteboardValidationError(
                        f"{ctx}: 'remove' target_id {op.target_id!r} not found on board"
                    )
                elements_by_id.pop(op.target_id, None)
                ordered_ids = [eid for eid in ordered_ids if eid != op.target_id]
                # Clean up dangling edges pointing at the removed element.
                dangling = [
                    eid
                    for eid, el in elements_by_id.items()
                    if el.get("kind") == "edge"
                    and (el.get("from_id") == op.target_id or el.get("to_id") == op.target_id)
                ]
                for eid in dangling:
                    elements_by_id.pop(eid, None)
                    ordered_ids = [item for item in ordered_ids if item != eid]
                normalized_ops.append(op.model_dump(mode="json", exclude_none=True))

            elif op.op == "reveal_formula_step":
                if not op.target_id or op.target_id not in elements_by_id:
                    raise WhiteboardValidationError(
                        f"{ctx}: 'reveal_formula_step' target_id {op.target_id!r} not found"
                    )
                el = elements_by_id[op.target_id]
                if el.get("kind") != "formula":
                    raise WhiteboardValidationError(
                        f"{ctx}: target_id {op.target_id!r} is not a formula element"
                    )
                steps = el.get("steps") or []
                step_num = (op.step_index + 1) if op.step_index is not None else len(steps)
                el["revealed_steps"] = min(len(steps), max(1, step_num))
                normalized_ops.append(op.model_dump(mode="json", exclude_none=True))

            elif op.op == "highlight":
                targets = list(op.target_ids)
                if op.target_id and op.target_id not in targets:
                    targets.insert(0, op.target_id)
                if not targets:
                    raise WhiteboardValidationError(f"{ctx}: 'highlight' requires target_ids")
                missing = [tid for tid in targets if tid not in elements_by_id]
                if missing:
                    raise WhiteboardValidationError(
                        f"{ctx}: 'highlight' references missing targets {missing!r}"
                    )
                hl_id = f"hl_{uuid.uuid4().hex[:8]}"
                hl_el = {
                    "kind": "highlight_ring",
                    "id": hl_id,
                    "target_ids": targets,
                    "effect": op.effect,
                    "tone": op.tone,
                    "label": op.label,
                    "ephemeral": op.ephemeral,
                }
                elements_by_id[hl_id] = hl_el
                ordered_ids.append(hl_id)
                dumped_op = op.model_dump(mode="json", exclude_none=True)
                dumped_op["element"] = hl_el
                normalized_ops.append(dumped_op)

            elif op.op == "clear_ephemeral":
                to_drop = [
                    eid
                    for eid, el in elements_by_id.items()
                    if el.get("kind") == "highlight_ring" and el.get("ephemeral", True)
                ]
                for eid in to_drop:
                    elements_by_id.pop(eid, None)
                    ordered_ids = [item for item in ordered_ids if item != eid]
                normalized_ops.append({"op": "clear_ephemeral"})

            elif op.op == "focus":
                targets = list(op.target_ids)
                if op.target_id and op.target_id not in targets:
                    targets.insert(0, op.target_id)
                missing = [tid for tid in targets if tid not in elements_by_id]
                if missing:
                    raise WhiteboardValidationError(
                        f"{ctx}: 'focus' references missing targets {missing!r}"
                    )
                normalized_ops.append(op.model_dump(mode="json", exclude_none=True))

        # Validate camera_focus against scene after applying this beat's ops.
        final_ids = set(elements_by_id)
        focus_ids = [fid for fid in beat.camera_focus if fid in final_ids]
        if not focus_ids:
            # Auto-focus newly added/touched elements in this beat.
            touched: list[str] = []
            for op_dict in normalized_ops:
                el = op_dict.get("element")
                if isinstance(el, dict) and el.get("id") in final_ids:
                    touched.append(str(el["id"]))
                elif op_dict.get("target_id") in final_ids:
                    touched.append(str(op_dict["target_id"]))
                for tid in op_dict.get("target_ids") or []:
                    if tid in final_ids:
                        touched.append(str(tid))
            focus_ids = list(dict.fromkeys(touched))[:8]

        current_rev += 1
        duration_ms = _estimate_duration_ms(beat.narration, len(beat.ops), beat.pace)
        cues = _build_subtitle_cues(beat.narration, duration_ms)
        timings = _schedule_op_timings(beat.ops, cues, duration_ms)

        beat_scene_snapshot = WhiteboardScene(
            schema_version=next_scene.schema_version,
            board_id=next_scene.board_id,
            title=next_scene.title,
            layout=next_scene.layout,
            revision=current_rev,
            elements=[elements_by_id[eid] for eid in ordered_ids if eid in elements_by_id],
        ).model_dump_json()

        scheduled.append(
            ScheduledBeat(
                beat_id=f"beat_{current_rev}_{uuid.uuid4().hex[:6]}",
                beat_index=beat_idx,
                revision=current_rev,
                title=beat.title.strip(),
                narration=beat.narration.strip(),
                stroke_style=beat.stroke_style,
                pace=beat.pace,
                layout=next_scene.layout,
                camera_focus=focus_ids,
                ops=normalized_ops,
                subtitle_cues=[c.model_dump(mode="json") for c in cues],
                op_timings=[t.model_dump(mode="json") for t in timings],
                duration_ms=duration_ms,
                scene_after_json=beat_scene_snapshot,
            )
        )

    next_scene.revision = current_rev
    next_scene.elements = [elements_by_id[eid] for eid in ordered_ids if eid in elements_by_id]
    return ApplyBeatsResult(scene=next_scene, beats=scheduled)


def clear_scene(
    scene: WhiteboardScene,
    *,
    mode: str = "all",
    zone: str | None = None,
) -> WhiteboardScene:
    """Return a copy of *scene* cleared by mode ('all', 'ephemeral', or 'zone')."""
    next_scene = scene.model_copy(deep=True)
    if mode == "all":
        next_scene.elements = []
    elif mode == "ephemeral":
        next_scene.elements = [
            el
            for el in next_scene.elements
            if not (el.get("kind") == "highlight_ring" and el.get("ephemeral", True))
        ]
    elif mode == "zone":
        if not zone:
            raise WhiteboardValidationError("mode='zone' requires a zone name")
        removed_ids = {
            str(el.get("id"))
            for el in next_scene.elements
            if isinstance(el.get("placement"), dict) and el["placement"].get("zone") == zone
        }
        next_scene.elements = [
            el
            for el in next_scene.elements
            if str(el.get("id")) not in removed_ids
            and not (
                el.get("kind") == "edge"
                and (el.get("from_id") in removed_ids or el.get("to_id") in removed_ids)
            )
        ]
    else:
        raise WhiteboardValidationError(f"unsupported clear mode: {mode!r}")
    next_scene.revision = int(next_scene.revision) + 1
    return next_scene


def render_scene_summary(scene: WhiteboardScene, *, language: str = "en") -> str:
    """Compact manifest of the active board for append-only runtime snapshots."""
    is_zh = str(language or "").lower().startswith("zh")
    if not scene.elements:
        if is_zh:
            return (
                f"当前黑板（board_id={scene.board_id}，revision={scene.revision}）为空白画布，"
                "可以随时调用 board_draw 开始分节拍画图。"
            )
        return (
            f"Active blackboard (board_id={scene.board_id}, revision={scene.revision}) is empty. "
            "Call board_draw to start teaching visually beat by beat."
        )

    lines: list[str] = []
    if is_zh:
        lines.append(
            f"当前黑板：board_id={scene.board_id}，标题=「{scene.title or '未命名'}」，"
            f"布局={scene.layout}，revision={scene.revision}，共 {len(scene.elements)} 个元素："
        )
    else:
        lines.append(
            f"Active blackboard: board_id={scene.board_id}, title={scene.title!r}, "
            f"layout={scene.layout}, revision={scene.revision}, {len(scene.elements)} elements:"
        )
    for el in scene.elements[:60]:
        kind = str(el.get("kind") or "")
        eid = str(el.get("id") or "")
        if kind == "edge":
            label = f" ({el.get('label')})" if el.get("label") else ""
            lines.append(f"- edge `{eid}`: `{el.get('from_id')}` -> `{el.get('to_id')}`{label}")
        elif kind == "highlight_ring":
            lines.append(
                f"- highlight `{eid}` ({el.get('effect')}): targets={el.get('target_ids')}"
            )
        else:
            zone = (
                el.get("placement", {}).get("zone", "main")
                if isinstance(el.get("placement"), dict)
                else "main"
            )
            caption = (
                el.get("text")
                or el.get("label")
                or el.get("title")
                or (str(el.get("latex") or "")[:60] if kind == "formula" else "")
                or (str(el.get("body") or "")[:60] if kind == "callout" else "")
                or (f"sketch:{el.get('shape')}" if kind == "sketch" else "")
                or ""
            )
            lines.append(f"- {kind} `{eid}` [zone={zone}]: {str(caption)[:80]}")
    if len(scene.elements) > 60:
        lines.append(f"... (+{len(scene.elements) - 60} more elements)")
    return "\n".join(lines)


__all__ = [
    "ApplyBeatsResult",
    "ScheduledBeat",
    "WhiteboardValidationError",
    "apply_beats",
    "clear_scene",
    "render_scene_summary",
]
