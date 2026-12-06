"""Unit & integration tests for the Sitor-grade interactive blackboard backend."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from deeptutor.core.context import UnifiedContext
from deeptutor.core.turn_request import TurnRequest
from deeptutor.runtime.agentic.tool_dispatch import RESERVED_ARGUMENT_NAMES
from deeptutor.visualizers.protocol import VISUALIZE_MODE_KEY
from deeptutor.whiteboard.engine import WhiteboardValidationError, apply_beats, clear_scene
from deeptutor.whiteboard.loop_extension import WhiteboardLoopExtension
from deeptutor.whiteboard.protocol import WhiteboardScene
from deeptutor.whiteboard.store import WhiteboardStore
from deeptutor.whiteboard.tools import (
    BoardCheckpointTool,
    BoardClearTool,
    BoardDrawTool,
    BoardUpdateTool,
)


def test_engine_apply_beats_validates_and_schedules_timings() -> None:
    scene = WhiteboardScene(board_id="wb_test")
    result = apply_beats(
        scene,
        [
            {
                "title": "Build request flow",
                "narration": "先画出浏览器和门卫 Nginx，再用箭头把它们连起来。",
                "ops": [
                    {
                        "op": "add",
                        "element": {
                            "kind": "node",
                            "id": "n_browser",
                            "label": "Browser",
                            "shape": "rect",
                            "tone": "blue",
                            "placement": {"zone": "main"},
                        },
                    },
                    {
                        "op": "add",
                        "element": {
                            "kind": "node",
                            "id": "n_nginx",
                            "label": "Nginx",
                            "shape": "rect",
                            "tone": "amber",
                            "placement": {
                                "zone": "main",
                                "relative_to": "n_browser",
                                "position": "right_of",
                            },
                        },
                    },
                    {
                        "op": "add",
                        "at_phrase": "用箭头",
                        "element": {
                            "kind": "edge",
                            "id": "e_1",
                            "from_id": "n_browser",
                            "to_id": "n_nginx",
                            "label": "HTTPS",
                        },
                    },
                ],
            }
        ],
        layout="flow_lr",
        title="HTTP Pipeline",
    )
    assert result.scene.revision == 1
    assert result.scene.title == "HTTP Pipeline"
    assert len(result.scene.elements) == 3
    assert len(result.beats) == 1
    beat = result.beats[0]
    assert beat.duration_ms >= 1800
    assert len(beat.subtitle_cues) >= 1
    assert len(beat.op_timings) == 3
    assert beat.op_timings[2]["start_ms"] >= 0


def test_engine_rejects_dangling_edge_without_mutating_scene() -> None:
    scene = WhiteboardScene(board_id="wb_test", revision=2)
    with pytest.raises(WhiteboardValidationError, match="missing to_id"):
        apply_beats(
            scene,
            [
                {
                    "ops": [
                        {
                            "op": "add",
                            "element": {"kind": "node", "id": "n_a", "label": "A"},
                        },
                        {
                            "op": "add",
                            "element": {
                                "kind": "edge",
                                "id": "e_bad",
                                "from_id": "n_a",
                                "to_id": "n_missing",
                            },
                        },
                    ]
                }
            ],
        )
    assert scene.revision == 2
    assert scene.elements == []


def test_engine_clear_ephemeral_and_zone() -> None:
    scene = WhiteboardScene(board_id="wb_clear")
    applied = apply_beats(
        scene,
        [
            {
                "ops": [
                    {
                        "op": "add",
                        "element": {
                            "kind": "node",
                            "id": "n_left",
                            "label": "Left",
                            "placement": {"zone": "left"},
                        },
                    },
                    {
                        "op": "add",
                        "element": {
                            "kind": "node",
                            "id": "n_right",
                            "label": "Right",
                            "placement": {"zone": "right"},
                        },
                    },
                    {
                        "op": "highlight",
                        "target_ids": ["n_left"],
                        "effect": "ring",
                        "ephemeral": True,
                    },
                ]
            }
        ],
    )
    assert len(applied.scene.elements) == 3
    after_ephemeral = clear_scene(applied.scene, mode="ephemeral")
    assert [el["id"] for el in after_ephemeral.elements] == ["n_left", "n_right"]
    after_zone = clear_scene(after_ephemeral, mode="zone", zone="left")
    assert [el["id"] for el in after_zone.elements] == ["n_right"]


@pytest.mark.asyncio
async def test_tools_stream_beats_persist_and_revert(tmp_path: Path) -> None:
    db_path = tmp_path / "whiteboard.sqlite3"
    events: list[tuple[str, str, dict[str, Any]]] = []

    async def sink(event_type: str, message: str = "", metadata: dict[str, Any] | None = None):
        events.append((event_type, message, metadata or {}))

    draw = BoardDrawTool()
    res1 = await draw.execute(
        title="Attention",
        layout="split_lr",
        beats=[
            {
                "title": "Step 1",
                "narration": "Introduce Q and K.",
                "ops": [
                    {"op": "add", "element": {"kind": "node", "id": "n_q", "label": "Query Q"}},
                    {
                        "op": "add",
                        "element": {
                            "kind": "formula",
                            "id": "f_dot",
                            "latex": "QK^T / \\sqrt{d_k}",
                            "steps": ["QK^T", "\\frac{QK^T}{\\sqrt{d_k}}"],
                        },
                    },
                ],
            }
        ],
        event_sink=sink,
        _whiteboard_db_path=db_path,
        _whiteboard_session_id="sess_1",
        _whiteboard_turn_id="turn_1",
    )
    assert res1.success is True
    assert res1.terminate_turn is False
    assert any(ev[0] == "whiteboard_beat" and ev[1] for ev in events)

    update = BoardUpdateTool()
    res2 = await update.execute(
        beats=[
            {
                "title": "Reveal formula",
                "narration": "Scale by sqrt(d_k).",
                "ops": [
                    {"op": "reveal_formula_step", "target_id": "f_dot", "step_index": 1},
                    {"op": "highlight", "target_ids": ["f_dot"], "effect": "ring"},
                ],
            }
        ],
        event_sink=sink,
        _whiteboard_db_path=db_path,
        _whiteboard_session_id="sess_1",
        _whiteboard_turn_id="turn_1",
    )
    assert res2.success is True

    checkpoint = BoardCheckpointTool()
    res_cp = await checkpoint.execute(
        title="Scaled Dot-Product Done",
        summary="Covered Q, K, and scaling factor.",
        takeaways=["Divide by sqrt(d_k)"],
        event_sink=sink,
        _whiteboard_db_path=db_path,
        _whiteboard_session_id="sess_1",
        _whiteboard_turn_id="turn_1",
    )
    assert res_cp.success is True

    store = WhiteboardStore(db_path=db_path)
    board = store.get_board_for_session("sess_1")
    assert board is not None
    assert board["current_revision"] == 2
    assert len(store.list_steps(board["board_id"])) == 2
    assert len(store.list_checkpoints(board["board_id"])) == 1

    # Revert to rev 1
    reverted = store.revert_to_revision(board["board_id"], 1)
    assert reverted is not None
    assert reverted.revision == 1
    assert len(reverted.elements) == 2

    # Clear all auto-checkpoints
    clear_tool = BoardClearTool()
    res_clear = await clear_tool.execute(
        mode="all",
        event_sink=sink,
        _whiteboard_db_path=db_path,
        _whiteboard_session_id="sess_1",
        _whiteboard_turn_id="turn_2",
    )
    assert res_clear.success is True
    assert len(store.list_checkpoints(board["board_id"])) == 2


def test_loop_extension_coexistence_and_reserved_args(tmp_path: Path) -> None:
    ext = WhiteboardLoopExtension()

    ctx_off = UnifiedContext(session_id="s1", user_message="hi", metadata={})
    assert ext.is_active(ctx_off) is False

    ctx_on = UnifiedContext(
        session_id="s1",
        user_message="draw HTTP",
        metadata={"whiteboard_enabled": True, "_whiteboard_db_path": tmp_path / "wb.sqlite3"},
    )
    assert ext.is_active(ctx_on) is True
    assert ext.system_block(ctx_on, language="zh", prompts={}) is not None
    assert ext.system_block(ctx_on, language="en", prompts={}) is not None

    # Must stay inactive during standalone visualize turns
    ctx_viz = UnifiedContext(
        session_id="s1",
        user_message="viz",
        metadata={"whiteboard_enabled": True, VISUALIZE_MODE_KEY: True},
    )
    assert ext.is_active(ctx_viz) is False

    # Server-owned kwargs must be protected in RESERVED_ARGUMENT_NAMES
    injected = ext.augment_kwargs("board_draw", {}, ctx_on)
    for key in injected:
        assert key in RESERVED_ARGUMENT_NAMES

    # TurnRequest accepts all 4 new whiteboard fields
    req = TurnRequest(
        content="explain 502",
        whiteboard_enabled=True,
        whiteboard_voice_enabled=False,
        whiteboard_selection={
            "board_id": "wb_123",
            "revision": 3,
            "element_ids": ["n_nginx"],
        },
        whiteboard_interrupted_at={
            "board_id": "wb_123",
            "revision": 3,
            "beat_id": "beat_3_abc123",
            "elapsed_ms": 1400,
        },
    )
    assert req.whiteboard_enabled is True
    assert req.whiteboard_selection is not None
    assert req.whiteboard_selection.element_ids == ["n_nginx"]


def test_sitor_sketch_and_frameless_text_primitives() -> None:
    scene = WhiteboardScene(board_id="wb_sitor")
    res = apply_beats(
        scene,
        [
            {
                "title": "太阳与大气层",
                "narration": "红光的波很长，步子迈得大。",
                "ops": [
                    {
                        "op": "add",
                        "element": {
                            "kind": "text",
                            "id": "t_title",
                            "text": "为什么天空是蓝的？",
                            "variant": "title",
                            "placement": {"x": 50, "y": 12},
                        },
                    },
                    {
                        "op": "add",
                        "element": {
                            "kind": "node",
                            "id": "n_sun",
                            "shape": "sun",
                            "fill_style": "hachure",
                            "tone": "amber",
                            "placement": {"x": 16, "y": 40, "w": 14, "h": 24},
                        },
                    },
                    {
                        "op": "add",
                        "element": {
                            "kind": "sketch",
                            "id": "s_red_wave",
                            "shape": "wave",
                            "tone": "red",
                            "wavelength": 9.0,
                            "amplitude": 1.8,
                            "points": [[22, 40], [60, 44], [88, 55]],
                        },
                    },
                ],
            }
        ],
        layout="free_zone",
        title="为什么天空是蓝的？",
    )
    assert res.scene.revision == 1
    assert [el["kind"] for el in res.scene.elements] == ["text", "node", "sketch"]
    assert res.beats[0].op_timings


@pytest.mark.asyncio
async def test_checkpoint_question_and_review_archive_sm2(tmp_path: Path) -> None:
    db_path = tmp_path / "whiteboard.sqlite3"
    store = WhiteboardStore(db_path=db_path)

    # Checkpoint tool stores comprehension question + expected concepts
    cp_tool = BoardCheckpointTool()
    res = await cp_tool.execute(
        title="瑞利散射检查点",
        summary="蓝光波长短，容易被空气分子散射。",
        takeaways=["蓝光波长短", "红光波长长不易散射"],
        question="用你自己的话解释：为什么白天我们看到的天空是蓝色的，而不是红色的？",
        expected_concepts=["波长", "散射"],
        _whiteboard_db_path=db_path,
        _whiteboard_session_id="sess_cp",
    )
    assert res.success is True
    board = store.get_board_for_session("sess_cp")
    assert board is not None
    cps = store.list_checkpoints(board["board_id"])
    assert len(cps) == 1
    assert "天空是蓝色" in cps[0]["question"]
    assert cps[0]["expected_concepts"] == ["波长", "散射"]

    # Review card archive + SM-2 grading
    card = store.save_review_card(
        board_id=board["board_id"],
        session_id="sess_cp",
        title="为什么天空是蓝的？",
        summary="瑞利散射原理解析",
        takeaways=["蓝光波长短更容易被空气分子向四周散射"],
        layout="free_zone",
        theme="whiteboard",
        beats=[{"beat_id": "b1", "revision": 1, "narration": "蓝光波长短", "ops": []}],
        initial_delay_days=0.0,
    )
    assert card["is_due"] is True
    listed = store.list_review_cards(due_only=True)
    assert len(listed) == 1

    graded_good = store.grade_review_card(card["review_id"], "good")
    assert graded_good is not None
    assert graded_good["review_count"] == 1
    assert graded_good["interval_days"] == 2.0
    assert graded_good["is_due"] is False

    graded_again = store.grade_review_card(card["review_id"], "again")
    assert graded_again is not None
    assert graded_again["interval_days"] == 0.5
    assert graded_again["review_count"] == 2

    assert store.delete_review_card(card["review_id"]) is True
    assert store.list_review_cards() == []


def test_checkpoint_heuristic_fallback_evaluator() -> None:
    from deeptutor.api.routers.whiteboard import (
        CheckpointEvaluateRequest,
        _fallback_evaluate_checkpoint,
    )

    passed_res = _fallback_evaluate_checkpoint(
        CheckpointEvaluateRequest(
            question="为什么天空是蓝的？",
            learner_answer="因为蓝光的波长比较短，碰到空气分子就会向四周散射。",
            expected_concepts=["波长", "散射"],
            language="zh",
        )
    )
    assert passed_res["passed"] is True
    assert passed_res["score"] >= 80

    failed_res = _fallback_evaluate_checkpoint(
        CheckpointEvaluateRequest(
            question="为什么天空是蓝的？",
            learner_answer="不知道",
            expected_concepts=["波长", "散射"],
            language="zh",
        )
    )
    assert failed_res["passed"] is False
    assert "波长" in failed_res["hint"]
