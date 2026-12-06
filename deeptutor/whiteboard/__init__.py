"""Sitor-grade interactive whiteboard package for DeepTutor."""

from __future__ import annotations

from .protocol import (
    WHITEBOARD_SCHEMA_VERSION,
    WhiteboardBeat,
    WhiteboardCheckpoint,
    WhiteboardElement,
    WhiteboardOp,
    WhiteboardScene,
)

__all__ = [
    "WHITEBOARD_SCHEMA_VERSION",
    "WhiteboardBeat",
    "WhiteboardCheckpoint",
    "WhiteboardElement",
    "WhiteboardOp",
    "WhiteboardScene",
]
