"""Tests for the official Antigravity CLI (agy) LLMProvider & whiteboard tool bridge."""

from __future__ import annotations

import json
from pathlib import Path
import sys
from typing import Any

import pytest

from deeptutor.runtime.agentic.client import LLMClientConfig, build_openai_client
from deeptutor.services.llm.config import LLMConfig
from deeptutor.services.llm.provider_core.antigravity_cli_provider import (
    AntigravityCLIProvider,
    _StreamingToolTagFilter,
    _parse_agy_models_output,
    format_messages_as_prompt,
    parse_tool_calls_from_text,
)
from deeptutor.services.llm.provider_factory import _build_runtime_provider
from deeptutor.services.provider_registry import canonical_provider_name, find_by_name
from deeptutor.whiteboard.tools import BoardDrawTool


def test_registry_and_adapter_resolution() -> None:
    assert canonical_provider_name("agy") == "antigravity"
    assert canonical_provider_name("antigravity-cli") == "antigravity"
    spec = find_by_name("antigravity")
    assert spec is not None
    assert spec.backend == "antigravity"
    assert spec.is_oauth is True

    provider = _build_runtime_provider(
        LLMConfig(
            model="antigravity/gemini-2.5-flash",
            api_key="",
            base_url="",
            binding="antigravity",
            provider_name="antigravity",
        ),
        native_enabled=False,
    )
    assert isinstance(provider, AntigravityCLIProvider)

    adapter = build_openai_client(
        LLMClientConfig(
            binding="antigravity",
            model="antigravity/default",
            api_key="",
            base_url="",
        )
    )
    assert isinstance(getattr(adapter, "_provider", None), AntigravityCLIProvider)


def test_prompt_formatting_and_tool_call_parsing() -> None:
    draw_tool = BoardDrawTool()
    defn = draw_tool.get_definition()
    tool_schema = [
        {
            "type": "function",
            "function": {
                "name": defn.name,
                "description": defn.description,
                "parameters": defn.parameters,
            },
        }
    ]
    prompt = format_messages_as_prompt(
        [
            {"role": "system", "content": "You are a tutor."},
            {"role": "user", "content": "Draw why the sky is blue."},
        ],
        tools=tool_schema,
    )
    assert "board_draw" in prompt
    assert "<dt_tool_call>" in prompt
    assert "Draw why the sky is blue." in prompt

    raw = (
        "我们先画太阳和大气层。\n"
        "<dt_tool_call>\n"
        "```json\n"
        '{"name": "board_draw", "arguments": {"title": "天空", "beats": [{"title": "第一步", "narration": "画太阳", "ops": []}]}}\n'
        "```\n"
        "</dt_tool_call>\n"
        "<dt_tool_call>\n"
        '{"name": "not_allowed_tool", "arguments": {}}\n'
        "</dt_tool_call>"
    )
    clean, calls = parse_tool_calls_from_text(raw, allowed_tool_names={"board_draw"})
    assert clean == "我们先画太阳和大气层。"
    assert len(calls) == 1
    assert calls[0].name == "board_draw"
    assert calls[0].arguments["title"] == "天空"


def test_streaming_tag_filter_across_tiny_chunks() -> None:
    raw = 'Hello <dt_tool_call>{"name":"board_draw","arguments":{}}</dt_tool_call> world!'
    filt = _StreamingToolTagFilter()
    emitted: list[str] = []
    for ch in raw:
        out = filt.feed(ch)
        if out:
            emitted.append(out)
    tail = filt.flush()
    if tail:
        emitted.append(tail)
    assert "".join(emitted) == "Hello  world!"


def test_parse_agy_models_output() -> None:
    sample = """
    Fetching available models...
    Available models:
    * gemini-3.1-pro      Gemini 3.1 Pro
      gemini-2.5-flash    Gemini 2.5 Flash
    """
    rows = _parse_agy_models_output(sample)
    assert [r["id"] for r in rows] == [
        "antigravity/gemini-3.1-pro",
        "antigravity/gemini-2.5-flash",
    ]


@pytest.mark.asyncio
async def test_antigravity_cli_provider_streams_and_bridges_board_draw(tmp_path: Path) -> None:
    # Create a tiny cross-platform shim that simulates `agy --output-format stream-json`.
    shim_py = tmp_path / "fake_agy.py"
    shim_py.write_text(
        r'''
import json, sys

args = sys.argv[1:]
if "TRIGGER_AUTH_ERROR" in " ".join(args):
    sys.stderr.write("Authentication required. Please sign in.\n")
    sys.stderr.flush()
    sys.exit(1)

tool_payload = {
    "name": "board_draw",
    "arguments": {
        "title": "为什么天空是蓝的？",
        "layout": "free_zone",
        "beats": [
            {
                "title": "太阳与大气层",
                "narration": "红光波很长，蓝光波很短。",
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
                    }
                ],
            }
        ],
    },
}
full_text = (
    "我来在白板上一步步画给你看。\n"
    "<dt_tool_call>\n"
    + json.dumps(tool_payload, ensure_ascii=False)
    + "\n</dt_tool_call>"
)

print(json.dumps({"event": "init", "conversation_id": "conv_1", "init": {"model": "gemini-3-flash"}}), flush=True)
# Stream in small chunks to verify tag filtering
step = 7
for i in range(0, len(full_text), step):
    print(
        json.dumps(
            {
                "event": "step_update",
                "step_update": {"step_index": 0, "text_delta": full_text[i : i + step]},
            },
            ensure_ascii=False,
        ),
        flush=True,
    )
print(
    json.dumps(
        {
            "event": "result",
            "result": {
                "status": "OK",
                "response": full_text,
                "usage": {"input_tokens": 120, "output_tokens": 85},
            },
        },
        ensure_ascii=False,
    ),
    flush=True,
)
''',
        encoding="utf-8",
    )

    provider = AntigravityCLIProvider(
        default_model="antigravity/gemini-3-flash",
        cli_command=[sys.executable, str(shim_py)],
    )

    draw_tool = BoardDrawTool()
    defn = draw_tool.get_definition()
    tools = [
        {
            "type": "function",
            "function": {
                "name": defn.name,
                "description": defn.description,
                "parameters": defn.parameters,
            },
        }
    ]
    streamed: list[str] = []

    async def on_delta(chunk: str) -> None:
        streamed.append(chunk)

    resp = await provider.chat_stream(
        messages=[{"role": "user", "content": "用白板讲一下为什么天空是蓝的"}],
        tools=tools,
        on_content_delta=on_delta,
    )

    assert resp.finish_reason == "tool_calls"
    assert resp.content == "我来在白板上一步步画给你看。"
    assert "<dt_tool_call>" not in "".join(streamed)
    assert "我来在白板上一步步画给你看。" in "".join(streamed)
    assert len(resp.tool_calls) == 1
    assert resp.tool_calls[0].name == "board_draw"
    assert resp.usage.get("total_tokens") == 205

    # Execute the real BoardDrawTool with the parsed tool arguments!
    events: list[tuple[str, str, dict[str, Any]]] = []

    async def sink(event_type: str, message: str = "", metadata: dict[str, Any] | None = None):
        events.append((event_type, message, metadata or {}))

    tool_res = await draw_tool.execute(
        **resp.tool_calls[0].arguments,
        event_sink=sink,
        _whiteboard_db_path=tmp_path / "wb.sqlite3",
        _whiteboard_session_id="sess_agy",
        _whiteboard_turn_id="turn_agy_1",
    )
    assert tool_res.success is True
    assert any(ev[0] == "whiteboard_beat" for ev in events)

    # Verify fail-fast auth error handling
    auth_resp = await provider.chat(
        messages=[{"role": "user", "content": "TRIGGER_AUTH_ERROR"}],
    )
    assert auth_resp.finish_reason == "error"
    assert "not signed in" in (auth_resp.content or "").lower()
