"""Workspace-scoped SQLite persistence for Sitor-grade interactive blackboards.

Follows DeepTutor's workspace storage contract (like ``deeptutor.learning.storage``):
each active workspace owns ``<workspace_dir>/whiteboard/whiteboard.sqlite3`` so
multi-user isolation and workspace switching work automatically.
"""

from __future__ import annotations

import json
from pathlib import Path
import sqlite3
import time
from typing import Any
import uuid

from .protocol import WHITEBOARD_SCHEMA_VERSION, WhiteboardCheckpoint, WhiteboardScene

_SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS whiteboard_boards (
    board_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT '',
    mastery_path_id TEXT NOT NULL DEFAULT '',
    mastery_kp_id TEXT NOT NULL DEFAULT '',
    reading_material_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    layout_mode TEXT NOT NULL DEFAULT 'flow_tb',
    current_revision INTEGER NOT NULL DEFAULT 0,
    scene_json TEXT NOT NULL DEFAULT '{}',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wb_boards_session
    ON whiteboard_boards(session_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_wb_boards_mastery
    ON whiteboard_boards(mastery_path_id, mastery_kp_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS whiteboard_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id TEXT NOT NULL REFERENCES whiteboard_boards(board_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    turn_id TEXT NOT NULL DEFAULT '',
    beat_id TEXT NOT NULL,
    op_kind TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    scene_after_json TEXT NOT NULL DEFAULT '{}',
    narration_text TEXT NOT NULL DEFAULT '',
    subtitle_cues_json TEXT NOT NULL DEFAULT '[]',
    op_timings_json TEXT NOT NULL DEFAULT '[]',
    audio_relpath TEXT NOT NULL DEFAULT '',
    audio_mime TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    UNIQUE(board_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_wb_steps_turn
    ON whiteboard_steps(board_id, turn_id, revision);

CREATE TABLE IF NOT EXISTS whiteboard_checkpoints (
    checkpoint_id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES whiteboard_boards(board_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    turn_id TEXT NOT NULL DEFAULT '',
    mastery_kp_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    takeaways_json TEXT NOT NULL DEFAULT '[]',
    question TEXT NOT NULL DEFAULT '',
    expected_concepts_json TEXT NOT NULL DEFAULT '[]',
    scene_snapshot_json TEXT NOT NULL,
    snapshot_image_relpath TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS whiteboard_review_cards (
    review_id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL DEFAULT '',
    session_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    takeaways_json TEXT NOT NULL DEFAULT '[]',
    layout_mode TEXT NOT NULL DEFAULT 'flow_tb',
    theme TEXT NOT NULL DEFAULT 'whiteboard',
    beats_json TEXT NOT NULL DEFAULT '[]',
    interval_days REAL NOT NULL DEFAULT 1.0,
    ease_factor REAL NOT NULL DEFAULT 2.5,
    review_count INTEGER NOT NULL DEFAULT 0,
    next_review_at REAL NOT NULL,
    last_reviewed_at REAL NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wb_reviews_due
    ON whiteboard_review_cards(next_review_at ASC);

CREATE TABLE IF NOT EXISTS whiteboard_student_strokes (
    stroke_id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES whiteboard_boards(board_id) ON DELETE CASCADE,
    color TEXT NOT NULL DEFAULT '#f472b6',
    width REAL NOT NULL DEFAULT 2.5,
    points_json TEXT NOT NULL DEFAULT '[]',
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wb_strokes_board
    ON whiteboard_student_strokes(board_id, created_at ASC);
"""


def _default_db_path() -> Path:
    from deeptutor.services.path_service import get_path_service

    root = Path(get_path_service().get_workspace_dir()) / "whiteboard"
    root.mkdir(parents=True, exist_ok=True)
    return root / "whiteboard.sqlite3"


class WhiteboardStore:
    """SQLite WAL store for blackboard scenes, step timelines, and checkpoints."""

    def __init__(self, db_path: Path | str | None = None) -> None:
        self._db_path = Path(db_path) if db_path is not None else _default_db_path()
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self._db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(_SCHEMA_SQL)
            # Idempotent migration for pre-existing whiteboard_checkpoints tables
            cols = {
                str(r["name"])
                for r in conn.execute("PRAGMA table_info(whiteboard_checkpoints)").fetchall()
            }
            if "question" not in cols:
                conn.execute(
                    "ALTER TABLE whiteboard_checkpoints ADD COLUMN question TEXT NOT NULL DEFAULT ''"
                )
            if "expected_concepts_json" not in cols:
                conn.execute(
                    "ALTER TABLE whiteboard_checkpoints "
                    "ADD COLUMN expected_concepts_json TEXT NOT NULL DEFAULT '[]'"
                )

    @staticmethod
    def _row_to_scene(row: sqlite3.Row) -> WhiteboardScene:
        raw = {}
        try:
            raw = json.loads(row["scene_json"] or "{}")
        except json.JSONDecodeError:
            raw = {}
        elements = raw.get("elements") if isinstance(raw.get("elements"), list) else []
        return WhiteboardScene(
            schema_version=str(raw.get("schema_version") or WHITEBOARD_SCHEMA_VERSION),
            board_id=str(row["board_id"]),
            title=str(row["title"] or raw.get("title") or ""),
            layout=row["layout_mode"] or raw.get("layout") or "flow_tb",
            revision=int(row["current_revision"] or 0),
            elements=elements,
        )

    def get_board(self, board_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM whiteboard_boards WHERE board_id = ?",
                (str(board_id),),
            ).fetchone()
        if row is None:
            return None
        return {
            "board_id": str(row["board_id"]),
            "session_id": str(row["session_id"]),
            "workspace_id": str(row["workspace_id"]),
            "mastery_path_id": str(row["mastery_path_id"]),
            "mastery_kp_id": str(row["mastery_kp_id"]),
            "reading_material_id": str(row["reading_material_id"]),
            "title": str(row["title"]),
            "layout": str(row["layout_mode"]),
            "current_revision": int(row["current_revision"]),
            "scene": self._row_to_scene(row),
            "created_at": float(row["created_at"]),
            "updated_at": float(row["updated_at"]),
        }

    def get_board_for_session(self, session_id: str) -> dict[str, Any] | None:
        sid = str(session_id or "").strip()
        if not sid:
            return None
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM whiteboard_boards WHERE session_id = ? "
                "ORDER BY updated_at DESC LIMIT 1",
                (sid,),
            ).fetchone()
        if row is None:
            return None
        return self.get_board(str(row["board_id"]))

    def get_or_create_board(
        self,
        session_id: str,
        *,
        workspace_id: str = "",
        mastery_path_id: str = "",
        mastery_kp_id: str = "",
        reading_material_id: str = "",
    ) -> dict[str, Any]:
        sid = str(session_id or "").strip() or f"anon_{uuid.uuid4().hex[:10]}"
        existing = self.get_board_for_session(sid)
        if existing is not None:
            return existing
        now = time.time()
        board_id = f"wb_{uuid.uuid4().hex[:12]}"
        empty_scene = WhiteboardScene(board_id=board_id, revision=0, elements=[])
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO whiteboard_boards (
                    board_id, session_id, workspace_id, mastery_path_id, mastery_kp_id,
                    reading_material_id, title, layout_mode, current_revision, scene_json,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    board_id,
                    sid,
                    str(workspace_id or ""),
                    str(mastery_path_id or ""),
                    str(mastery_kp_id or ""),
                    str(reading_material_id or ""),
                    "",
                    empty_scene.layout,
                    0,
                    empty_scene.model_dump_json(),
                    now,
                    now,
                ),
            )
        return self.get_board(board_id) or {}

    def commit_steps(
        self,
        board_id: str,
        *,
        scene: WhiteboardScene,
        steps: list[dict[str, Any]],
        turn_id: str = "",
        mastery_kp_id: str = "",
    ) -> WhiteboardScene:
        now = time.time()
        final_scene = scene.model_copy(update={"board_id": board_id})
        scene_blob = final_scene.model_dump_json()
        with self._connect() as conn:
            for step in steps:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO whiteboard_steps (
                        board_id, revision, turn_id, beat_id, op_kind, payload_json,
                        scene_after_json, narration_text, subtitle_cues_json, op_timings_json,
                        audio_relpath, audio_mime, duration_ms, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        board_id,
                        int(step["revision"]),
                        str(turn_id or ""),
                        str(step["beat_id"]),
                        str(step.get("op_kind") or "draw"),
                        json.dumps(step.get("payload") or {}, ensure_ascii=False),
                        str(step.get("scene_after_json") or scene_blob),
                        str(step.get("narration") or ""),
                        json.dumps(step.get("subtitle_cues") or [], ensure_ascii=False),
                        json.dumps(step.get("op_timings") or [], ensure_ascii=False),
                        str(step.get("audio_relpath") or ""),
                        str(step.get("audio_mime") or ""),
                        int(step.get("duration_ms") or 0),
                        now,
                    ),
                )
            conn.execute(
                """
                UPDATE whiteboard_boards
                SET title = ?, layout_mode = ?, current_revision = ?, scene_json = ?,
                    mastery_kp_id = CASE WHEN ? != '' THEN ? ELSE mastery_kp_id END,
                    updated_at = ?
                WHERE board_id = ?
                """,
                (
                    final_scene.title,
                    final_scene.layout,
                    int(final_scene.revision),
                    scene_blob,
                    str(mastery_kp_id or ""),
                    str(mastery_kp_id or ""),
                    now,
                    board_id,
                ),
            )
        return final_scene

    def save_checkpoint(
        self,
        board_id: str,
        *,
        scene: WhiteboardScene,
        title: str,
        summary: str = "",
        takeaways: list[str] | None = None,
        question: str = "",
        expected_concepts: list[str] | None = None,
        turn_id: str = "",
        mastery_kp_id: str = "",
    ) -> WhiteboardCheckpoint:
        now = time.time()
        checkpoint_id = f"cp_{uuid.uuid4().hex[:10]}"
        clean_takeaways = [str(item).strip() for item in (takeaways or []) if str(item).strip()][
            :12
        ]
        clean_concepts = [
            str(item).strip() for item in (expected_concepts or []) if str(item).strip()
        ][:10]
        clean_question = str(question or "").strip()[:500]
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO whiteboard_checkpoints (
                    checkpoint_id, board_id, revision, turn_id, mastery_kp_id,
                    title, summary, takeaways_json, question, expected_concepts_json,
                    scene_snapshot_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    checkpoint_id,
                    board_id,
                    int(scene.revision),
                    str(turn_id or ""),
                    str(mastery_kp_id or ""),
                    str(title or "Checkpoint").strip()[:160],
                    str(summary or "").strip()[:1000],
                    json.dumps(clean_takeaways, ensure_ascii=False),
                    clean_question,
                    json.dumps(clean_concepts, ensure_ascii=False),
                    scene.model_dump_json(),
                    now,
                ),
            )
        return WhiteboardCheckpoint(
            checkpoint_id=checkpoint_id,
            board_id=board_id,
            revision=int(scene.revision),
            turn_id=str(turn_id or ""),
            mastery_kp_id=str(mastery_kp_id or ""),
            title=str(title or "Checkpoint").strip()[:160],
            summary=str(summary or "").strip()[:1000],
            takeaways=clean_takeaways,
            question=clean_question,
            expected_concepts=clean_concepts,
            created_at=now,
        )

    def list_steps(self, board_id: str, *, from_rev: int = 0) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM whiteboard_steps
                WHERE board_id = ? AND revision > ?
                ORDER BY revision ASC
                """,
                (str(board_id), int(from_rev)),
            ).fetchall()
        result: list[dict[str, Any]] = []
        for row in rows:
            payload = json.loads(row["payload_json"] or "{}")
            cues = json.loads(row["subtitle_cues_json"] or "[]")
            timings = json.loads(row["op_timings_json"] or "[]")
            result.append(
                {
                    "schema_version": WHITEBOARD_SCHEMA_VERSION,
                    "board_id": str(row["board_id"]),
                    "revision": int(row["revision"]),
                    "turn_id": str(row["turn_id"]),
                    "beat_id": str(row["beat_id"]),
                    "op_kind": str(row["op_kind"]),
                    "title": str(payload.get("title") or ""),
                    "layout": str(payload.get("layout") or "flow_tb"),
                    "stroke_style": str(payload.get("stroke_style") or "hand_drawn"),
                    "pace": str(payload.get("pace") or "normal"),
                    "camera_focus": payload.get("camera_focus") or [],
                    "ops": payload.get("ops") or [],
                    "narration": str(row["narration_text"] or ""),
                    "subtitle_cues": cues,
                    "op_timings": timings,
                    "duration_ms": int(row["duration_ms"] or 0),
                    "audio_mode": "audio" if row["audio_relpath"] else "silent_estimated",
                    "audio_url": (
                        f"/api/whiteboard/audio/{row['board_id']}/{row['beat_id']}"
                        if row["audio_relpath"]
                        else None
                    ),
                    "created_at": float(row["created_at"]),
                }
            )
        return result

    def list_checkpoints(self, board_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM whiteboard_checkpoints
                WHERE board_id = ?
                ORDER BY revision ASC, created_at ASC
                """,
                (str(board_id),),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for row in rows:
            out.append(
                {
                    "checkpoint_id": str(row["checkpoint_id"]),
                    "board_id": str(row["board_id"]),
                    "revision": int(row["revision"]),
                    "turn_id": str(row["turn_id"]),
                    "mastery_kp_id": str(row["mastery_kp_id"]),
                    "title": str(row["title"]),
                    "summary": str(row["summary"]),
                    "takeaways": json.loads(row["takeaways_json"] or "[]"),
                    "question": str(row["question"] or ""),
                    "expected_concepts": json.loads(row["expected_concepts_json"] or "[]"),
                    "created_at": float(row["created_at"]),
                }
            )
        return out

    def revert_to_revision(self, board_id: str, target_revision: int) -> WhiteboardScene | None:
        board = self.get_board(board_id)
        if board is None:
            return None
        target = max(0, int(target_revision))
        now = time.time()
        with self._connect() as conn:
            if target == 0:
                restored = WhiteboardScene(
                    board_id=board_id,
                    title=board["title"],
                    layout=board["layout"],
                    revision=0,
                    elements=[],
                )
            else:
                row = conn.execute(
                    """
                    SELECT scene_after_json FROM whiteboard_steps
                    WHERE board_id = ? AND revision <= ?
                    ORDER BY revision DESC LIMIT 1
                    """,
                    (board_id, target),
                ).fetchone()
                if row is None:
                    return None
                raw = json.loads(row["scene_after_json"] or "{}")
                restored = WhiteboardScene.model_validate(
                    {
                        **raw,
                        "board_id": board_id,
                        "revision": target,
                    }
                )
            conn.execute(
                "DELETE FROM whiteboard_steps WHERE board_id = ? AND revision > ?",
                (board_id, target),
            )
            conn.execute(
                """
                UPDATE whiteboard_boards
                SET title = ?, layout_mode = ?, current_revision = ?, scene_json = ?, updated_at = ?
                WHERE board_id = ?
                """,
                (
                    restored.title,
                    restored.layout,
                    restored.revision,
                    restored.model_dump_json(),
                    now,
                    board_id,
                ),
            )
        return restored

    def list_student_strokes(self, board_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM whiteboard_student_strokes WHERE board_id = ? ORDER BY created_at ASC",
                (str(board_id),),
            ).fetchall()
        return [
            {
                "stroke_id": str(row["stroke_id"]),
                "color": str(row["color"]),
                "width": float(row["width"]),
                "points": json.loads(row["points_json"] or "[]"),
                "created_at": float(row["created_at"]),
            }
            for row in rows
        ]

    def replace_student_strokes(self, board_id: str, strokes: list[dict[str, Any]]) -> None:
        now = time.time()
        with self._connect() as conn:
            conn.execute("DELETE FROM whiteboard_student_strokes WHERE board_id = ?", (board_id,))
            for item in strokes[:500]:
                sid = str(item.get("stroke_id") or f"st_{uuid.uuid4().hex[:10]}")
                conn.execute(
                    """
                    INSERT INTO whiteboard_student_strokes (
                        stroke_id, board_id, color, width, points_json, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        sid,
                        board_id,
                        str(item.get("color") or "#f472b6")[:24],
                        float(item.get("width") or 2.5),
                        json.dumps(item.get("points") or [], ensure_ascii=False),
                        float(item.get("created_at") or now),
                    ),
                )

    # ── Spaced-Repetition Whiteboard Review Archive ────────────────────────

    @staticmethod
    def _row_to_review_card(row: sqlite3.Row, now: float) -> dict[str, Any]:
        next_at = float(row["next_review_at"])
        return {
            "review_id": str(row["review_id"]),
            "board_id": str(row["board_id"]),
            "session_id": str(row["session_id"]),
            "title": str(row["title"]),
            "summary": str(row["summary"]),
            "takeaways": json.loads(row["takeaways_json"] or "[]"),
            "layout": str(row["layout_mode"] or "flow_tb"),
            "theme": str(row["theme"] or "whiteboard"),
            "beats": json.loads(row["beats_json"] or "[]"),
            "interval_days": float(row["interval_days"]),
            "ease_factor": float(row["ease_factor"]),
            "review_count": int(row["review_count"]),
            "next_review_at": next_at,
            "last_reviewed_at": float(row["last_reviewed_at"]),
            "created_at": float(row["created_at"]),
            "updated_at": float(row["updated_at"]),
            "is_due": next_at <= now,
        }

    def save_review_card(
        self,
        *,
        title: str,
        beats: list[dict[str, Any]],
        board_id: str = "",
        session_id: str = "",
        summary: str = "",
        takeaways: list[str] | None = None,
        layout: str = "flow_tb",
        theme: str = "whiteboard",
        initial_delay_days: float = 1.0,
    ) -> dict[str, Any]:
        now = time.time()
        clean_title = str(title or "Untitled Whiteboard").strip()[:160]
        clean_summary = str(summary or "").strip()[:1000]
        clean_takeaways = [str(x).strip() for x in (takeaways or []) if str(x).strip()][:12]
        delay_days = max(0.0, float(initial_delay_days))
        next_review_at = now + delay_days * 86400.0

        with self._connect() as conn:
            existing = None
            if board_id:
                existing = conn.execute(
                    "SELECT review_id FROM whiteboard_review_cards WHERE board_id = ? LIMIT 1",
                    (str(board_id),),
                ).fetchone()
            if existing is not None:
                review_id = str(existing["review_id"])
                conn.execute(
                    """
                    UPDATE whiteboard_review_cards
                    SET title = ?, summary = ?, takeaways_json = ?, layout_mode = ?,
                        theme = ?, beats_json = ?, updated_at = ?
                    WHERE review_id = ?
                    """,
                    (
                        clean_title,
                        clean_summary,
                        json.dumps(clean_takeaways, ensure_ascii=False),
                        str(layout or "flow_tb"),
                        str(theme or "whiteboard"),
                        json.dumps(beats, ensure_ascii=False),
                        now,
                        review_id,
                    ),
                )
            else:
                review_id = f"rev_{uuid.uuid4().hex[:10]}"
                conn.execute(
                    """
                    INSERT INTO whiteboard_review_cards (
                        review_id, board_id, session_id, title, summary, takeaways_json,
                        layout_mode, theme, beats_json, interval_days, ease_factor,
                        review_count, next_review_at, last_reviewed_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        review_id,
                        str(board_id or ""),
                        str(session_id or ""),
                        clean_title,
                        clean_summary,
                        json.dumps(clean_takeaways, ensure_ascii=False),
                        str(layout or "flow_tb"),
                        str(theme or "whiteboard"),
                        json.dumps(beats, ensure_ascii=False),
                        max(1.0, delay_days),
                        2.5,
                        0,
                        next_review_at,
                        0.0,
                        now,
                        now,
                    ),
                )
            row = conn.execute(
                "SELECT * FROM whiteboard_review_cards WHERE review_id = ?",
                (review_id,),
            ).fetchone()
        return self._row_to_review_card(row, now)

    def list_review_cards(self, *, due_only: bool = False) -> list[dict[str, Any]]:
        now = time.time()
        with self._connect() as conn:
            if due_only:
                rows = conn.execute(
                    """
                    SELECT * FROM whiteboard_review_cards
                    WHERE next_review_at <= ?
                    ORDER BY next_review_at ASC, updated_at DESC
                    """,
                    (now,),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM whiteboard_review_cards
                    ORDER BY next_review_at ASC, updated_at DESC
                    """
                ).fetchall()
        return [self._row_to_review_card(row, now) for row in rows]

    def grade_review_card(self, review_id: str, quality: str) -> dict[str, Any] | None:
        now = time.time()
        q = str(quality or "good").strip().lower()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM whiteboard_review_cards WHERE review_id = ?",
                (str(review_id),),
            ).fetchone()
            if row is None:
                return None
            prev_interval = max(0.5, float(row["interval_days"]))
            ease = max(1.3, float(row["ease_factor"]))
            count = int(row["review_count"])

            if q == "again":
                next_interval = 0.5  # 12 hours
                next_ease = max(1.3, ease - 0.2)
                next_count = count + 1
            elif q == "hard":
                next_interval = max(1.0, round(prev_interval * 1.2, 2))
                next_ease = max(1.3, ease - 0.1)
                next_count = count + 1
            elif q == "easy":
                base = 4.0 if count == 0 else prev_interval * ease * 1.3
                next_interval = min(180.0, round(max(4.0, base), 2))
                next_ease = min(3.0, ease + 0.15)
                next_count = count + 1
            else:  # "good"
                if count == 0:
                    next_interval = 2.0
                elif count == 1:
                    next_interval = 6.0
                else:
                    next_interval = min(180.0, round(prev_interval * ease, 2))
                next_ease = ease
                next_count = count + 1

            next_at = now + next_interval * 86400.0
            conn.execute(
                """
                UPDATE whiteboard_review_cards
                SET interval_days = ?, ease_factor = ?, review_count = ?,
                    next_review_at = ?, last_reviewed_at = ?, updated_at = ?
                WHERE review_id = ?
                """,
                (next_interval, next_ease, next_count, next_at, now, now, str(review_id)),
            )
            updated = conn.execute(
                "SELECT * FROM whiteboard_review_cards WHERE review_id = ?",
                (str(review_id),),
            ).fetchone()
        return self._row_to_review_card(updated, now) if updated is not None else None

    def delete_review_card(self, review_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM whiteboard_review_cards WHERE review_id = ?",
                (str(review_id),),
            )
            return cur.rowcount > 0


__all__ = ["WhiteboardStore"]
