"""Declarative semantic DSL and Pydantic v2 models for the interactive blackboard.

The model never emits raw pixel coordinates. It emits semantic elements with
logical placement hints grouped into ordered teaching beats; the backend
validates referential integrity and schedules beat timings while the frontend
computes deterministic layout and 60fps stroke-by-stroke animation.
"""

from __future__ import annotations

import re
from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, field_validator

WHITEBOARD_SCHEMA_VERSION = "deeptutor.whiteboard/v1"

MAX_ELEMENTS_PER_BOARD = 200
MAX_BEATS_PER_CALL = 8
MAX_OPS_PER_BEAT = 24
MAX_NARRATION_CHARS = 600

ELEMENT_ID_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,63}$")

LayoutMode = Literal[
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
]

Tone = Literal[
    "neutral",
    "blue",
    "teal",
    "green",
    "amber",
    "coral",
    "purple",
    "red",
]

ZoneName = Literal["header", "main", "left", "right", "bottom", "sidebar"]
RelativePosition = Literal["below", "right_of", "left_of", "above", "inside", "align_top"]
NodeShape = Literal["rect", "pill", "diamond", "circle", "cylinder", "sun", "dot", "cloud"]
FillStyle = Literal["none", "tint", "hachure"]
TextVariant = Literal["title", "heading", "label", "caption"]
SketchShape = Literal["curve", "wave", "line", "polyline", "ellipse", "rays"]
EdgeStyle = Literal["solid", "dashed", "curved"]
ArrowKind = Literal["end", "both", "none"]
CalloutVariant = Literal["note", "tip", "warning", "intuition", "pitfall"]
HighlightEffect = Literal["ring", "underline", "bracket", "pulse", "dim_others"]
BeatPace = Literal["slow", "normal", "fast"]


def _validate_element_id(value: str) -> str:
    cleaned = str(value or "").strip()
    if not ELEMENT_ID_RE.match(cleaned):
        raise ValueError(
            f"invalid element id {value!r}; must start with a letter and use 1-64 ASCII "
            "alphanumerics, '_' or '-'"
        )
    return cleaned


class WhiteboardPlacement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    zone: ZoneName = "main"
    group_id: str | None = None
    relative_to: str | None = None
    position: RelativePosition | None = None
    order: int | None = Field(default=None, ge=0, le=999)
    # Optional normalized 0..100 stage coordinates on a 1000x560 Sitor whiteboard
    # for freehand illustrations alongside Dagre auto-layout.
    x: float | None = Field(default=None, ge=0.0, le=100.0)
    y: float | None = Field(default=None, ge=0.0, le=100.0)
    w: float | None = Field(default=None, ge=1.0, le=100.0)
    h: float | None = Field(default=None, ge=1.0, le=100.0)

    @field_validator("group_id", "relative_to")
    @classmethod
    def _check_optional_id(cls, value: str | None) -> str | None:
        if value is None or not str(value).strip():
            return None
        return _validate_element_id(value)


class _BaseElement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    placement: WhiteboardPlacement = Field(default_factory=WhiteboardPlacement)
    tone: Tone = "neutral"

    @field_validator("id")
    @classmethod
    def _check_id(cls, value: str) -> str:
        return _validate_element_id(value)


class SectionElement(_BaseElement):
    kind: Literal["section"] = "section"
    title: str = Field(min_length=1, max_length=160)
    collapsed: bool = False


class NodeElement(_BaseElement):
    kind: Literal["node"] = "node"
    label: str = Field(default="", max_length=200)
    sublabel: str | None = Field(default=None, max_length=240)
    shape: NodeShape = "rect"
    fill_style: FillStyle = "tint"
    badge: str | None = Field(default=None, max_length=32)
    code_ref: str | None = Field(default=None, max_length=180)


class TextElement(_BaseElement):
    """Frameless handwritten whiteboard title, heading, or floating annotation."""

    kind: Literal["text"] = "text"
    text: str = Field(min_length=1, max_length=240)
    variant: TextVariant = "label"
    align: Literal["left", "center", "right"] = "center"


class SketchElement(_BaseElement):
    """Freehand whiteboard curve, sine wave, arc, polyline, or burst rays."""

    kind: Literal["sketch"] = "sketch"
    shape: SketchShape = "curve"
    points: list[tuple[float, float]] = Field(min_length=2, max_length=64)
    wavelength: float | None = Field(default=None, gt=0.5, le=40.0)
    amplitude: float | None = Field(default=None, ge=0.2, le=20.0)
    stroke_width: float | None = Field(default=None, ge=0.8, le=8.0)
    fill_style: FillStyle = "none"
    arrow: ArrowKind = "none"
    dashed: bool = False
    label: str | None = Field(default=None, max_length=120)


class EdgeElement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["edge"] = "edge"
    id: str
    from_id: str
    to_id: str
    label: str | None = Field(default=None, max_length=120)
    style: EdgeStyle = "solid"
    arrow: ArrowKind = "end"
    tone: Tone = "neutral"

    @field_validator("id", "from_id", "to_id")
    @classmethod
    def _check_ids(cls, value: str) -> str:
        return _validate_element_id(value)


class FormulaElement(_BaseElement):
    kind: Literal["formula"] = "formula"
    latex: str = Field(min_length=1, max_length=2000)
    label: str | None = Field(default=None, max_length=160)
    steps: list[str] = Field(default_factory=list, max_length=16)
    revealed_steps: int | None = Field(default=None, ge=0)
    highlight_terms: list[str] = Field(default_factory=list, max_length=12)


class CodeBlockElement(_BaseElement):
    kind: Literal["code_block"] = "code_block"
    language: str = Field(default="text", max_length=40)
    code: str = Field(min_length=1, max_length=4000)
    title: str | None = Field(default=None, max_length=160)
    highlight_lines: list[int] = Field(default_factory=list, max_length=40)


class CalloutElement(_BaseElement):
    kind: Literal["callout"] = "callout"
    variant: CalloutVariant = "note"
    title: str = Field(min_length=1, max_length=160)
    body: str = Field(min_length=1, max_length=1200)
    target_id: str | None = None

    @field_validator("target_id")
    @classmethod
    def _check_target_id(cls, value: str | None) -> str | None:
        if value is None or not str(value).strip():
            return None
        return _validate_element_id(value)


class TableElement(_BaseElement):
    kind: Literal["table"] = "table"
    title: str | None = Field(default=None, max_length=160)
    headers: list[str] = Field(min_length=1, max_length=8)
    rows: list[list[str]] = Field(default_factory=list, max_length=20)
    highlight_cells: list[tuple[int, int]] = Field(default_factory=list, max_length=24)


class BulletListElement(_BaseElement):
    kind: Literal["bullet_list"] = "bullet_list"
    title: str | None = Field(default=None, max_length=160)
    items: list[str] = Field(min_length=1, max_length=12)
    ordered: bool = False


class PlotSeries(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    kind: Literal["fn", "points", "vector", "segment", "area"] = "fn"
    expr: str | None = Field(default=None, max_length=240)
    coords: list[tuple[float, float]] = Field(default_factory=list, max_length=200)
    label: str | None = Field(default=None, max_length=120)
    tone: Tone = "blue"

    @field_validator("id")
    @classmethod
    def _check_id(cls, value: str) -> str:
        return _validate_element_id(value)


class AxesPlotElement(_BaseElement):
    kind: Literal["axes_plot"] = "axes_plot"
    title: str | None = Field(default=None, max_length=160)
    x_range: tuple[float, float] = (-5.0, 5.0)
    y_range: tuple[float, float] = (-5.0, 5.0)
    x_label: str | None = Field(default="x", max_length=40)
    y_label: str | None = Field(default="y", max_length=40)
    series: list[PlotSeries] = Field(min_length=1, max_length=8)

    @field_validator("x_range", "y_range")
    @classmethod
    def _check_bounds(cls, value: tuple[float, float]) -> tuple[float, float]:
        if value[0] >= value[1]:
            raise ValueError("axis range min must be strictly less than max")
        return value


class HighlightRingElement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["highlight_ring"] = "highlight_ring"
    id: str
    target_ids: list[str] = Field(min_length=1, max_length=12)
    effect: HighlightEffect = "ring"
    label: str | None = Field(default=None, max_length=140)
    tone: Tone = "amber"
    ephemeral: bool = True

    @field_validator("id")
    @classmethod
    def _check_id(cls, value: str) -> str:
        return _validate_element_id(value)

    @field_validator("target_ids")
    @classmethod
    def _check_target_ids(cls, value: list[str]) -> list[str]:
        return [_validate_element_id(item) for item in value]


WhiteboardElement = Annotated[
    Union[
        SectionElement,
        NodeElement,
        TextElement,
        SketchElement,
        EdgeElement,
        FormulaElement,
        CodeBlockElement,
        CalloutElement,
        TableElement,
        BulletListElement,
        AxesPlotElement,
        HighlightRingElement,
    ],
    Field(discriminator="kind"),
]


class WhiteboardOp(BaseModel):
    model_config = ConfigDict(extra="forbid")

    op: Literal[
        "add",
        "update",
        "remove",
        "reveal_formula_step",
        "highlight",
        "clear_ephemeral",
        "focus",
    ]
    element: WhiteboardElement | None = None
    target_id: str | None = None
    target_ids: list[str] = Field(default_factory=list, max_length=12)
    patch: dict[str, Any] | None = None
    step_index: int | None = Field(default=None, ge=0, le=32)
    effect: HighlightEffect = "ring"
    tone: Tone = "amber"
    label: str | None = Field(default=None, max_length=140)
    ephemeral: bool = True
    zoom: Literal["fit", "tight", "overview"] | None = None
    at_phrase: str | None = Field(default=None, max_length=120)

    @field_validator("target_id")
    @classmethod
    def _check_target_id(cls, value: str | None) -> str | None:
        if value is None or not str(value).strip():
            return None
        return _validate_element_id(value)

    @field_validator("target_ids")
    @classmethod
    def _check_target_ids(cls, value: list[str]) -> list[str]:
        return [_validate_element_id(item) for item in value]


class WhiteboardBeat(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(default="", max_length=160)
    narration: str = Field(default="", max_length=MAX_NARRATION_CHARS)
    stroke_style: Literal["hand_drawn", "clean"] = "hand_drawn"
    pace: BeatPace = "normal"
    camera_focus: list[str] = Field(default_factory=list, max_length=12)
    ops: list[WhiteboardOp] = Field(min_length=1, max_length=MAX_OPS_PER_BEAT)

    @field_validator("camera_focus")
    @classmethod
    def _check_focus(cls, value: list[str]) -> list[str]:
        return [_validate_element_id(item) for item in value]


class SubtitleCue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str
    start_ms: int = Field(ge=0)
    end_ms: int = Field(ge=0)


class OpTiming(BaseModel):
    model_config = ConfigDict(extra="forbid")

    op_index: int = Field(ge=0)
    start_ms: int = Field(ge=0)
    end_ms: int = Field(ge=0)


class WhiteboardScene(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: str = WHITEBOARD_SCHEMA_VERSION
    board_id: str = ""
    title: str = ""
    layout: LayoutMode = "flow_tb"
    revision: int = 0
    elements: list[dict[str, Any]] = Field(default_factory=list)


class WhiteboardCheckpoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    checkpoint_id: str
    board_id: str
    revision: int
    turn_id: str = ""
    mastery_kp_id: str = ""
    title: str
    summary: str = ""
    takeaways: list[str] = Field(default_factory=list)
    question: str = ""
    expected_concepts: list[str] = Field(default_factory=list)
    created_at: float = 0.0


__all__ = [
    "AxesPlotElement",
    "BeatPace",
    "BulletListElement",
    "CalloutElement",
    "CodeBlockElement",
    "EdgeElement",
    "FormulaElement",
    "HighlightRingElement",
    "LayoutMode",
    "MAX_BEATS_PER_CALL",
    "MAX_ELEMENTS_PER_BOARD",
    "MAX_NARRATION_CHARS",
    "MAX_OPS_PER_BEAT",
    "NodeElement",
    "OpTiming",
    "PlotSeries",
    "SectionElement",
    "SketchElement",
    "SketchShape",
    "SubtitleCue",
    "TableElement",
    "TextElement",
    "TextVariant",
    "Tone",
    "WHITEBOARD_SCHEMA_VERSION",
    "WhiteboardBeat",
    "WhiteboardCheckpoint",
    "WhiteboardElement",
    "WhiteboardOp",
    "WhiteboardPlacement",
    "WhiteboardScene",
]
