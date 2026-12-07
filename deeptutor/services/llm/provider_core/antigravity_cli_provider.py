"""Antigravity CLI (``agy``) LLM provider.

Runs turns through the locally installed official Antigravity CLI (``agy``)
using its documented headless ``--output-format stream-json`` mode so
DeepTutor can use the operator's signed-in Antigravity CLI directly without
handling or proxying any OAuth credentials.

DeepTutor tool calls (including ``board_draw`` / ``board_update`` for the
interactive whiteboard) are bridged cleanly via structured ``<dt_tool_call>``
blocks so DeepTutor's native ``ToolDispatcher`` executes every tool in-process.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from contextlib import suppress
import json
import logging
import os
import re
import shutil
import tempfile
from typing import Any
import uuid

from deeptutor.services.llm.provider_core.base import LLMProvider, LLMResponse, ToolCallRequest

logger = logging.getLogger(__name__)

DEFAULT_ANTIGRAVITY_MODEL = "antigravity/default"
ANTIGRAVITY_FALLBACK_MODELS: tuple[tuple[str, str], ...] = (
    ("gemini-4-neon", "Gemini 4 Neon"),
    ("default", "Default (agy account setting)"),
    ("gemini-3.1-pro", "Gemini 3.1 Pro"),
    ("gemini-3-flash", "Gemini 3 Flash"),
    ("gemini-2.5-pro", "Gemini 2.5 Pro"),
    ("gemini-2.5-flash", "Gemini 2.5 Flash"),
)

_VALID_EFFORTS = frozenset({"low", "medium", "high", "xhigh", "max"})
_FAILED_STATUSES = frozenset({"ERROR", "CANCELED", "INTERRUPTED", "INVALID"})
_AUTH_SIGNALS = (
    "authentication required",
    "waiting for authentication",
    "please sign in",
    "not signed in",
    "launch the cli without arguments to sign in",
)

_TOOL_OPEN_TAG = "<dt_tool_call>"
_TOOL_CLOSE_TAG = "</dt_tool_call>"
_TOOL_BLOCK_RE = re.compile(
    r"<dt_tool_call>\s*(.*?)\s*</dt_tool_call>",
    re.DOTALL | re.IGNORECASE,
)
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*(.*?)\s*```$", re.DOTALL | re.IGNORECASE)
_WINDOWS_ARGV_SAFE_CHARS = 22_000


def _strip_model_prefix(model: str | None) -> str:
    raw = str(model or "").strip()
    for prefix in ("antigravity/", "agy/"):
        if raw.lower().startswith(prefix):
            raw = raw[len(prefix) :].strip()
            break
    if not raw or raw.lower() == "default":
        return ""
    return raw


def _normalize_effort(reasoning_effort: str | None) -> str:
    raw = str(reasoning_effort or "").strip().lower()
    if raw in _VALID_EFFORTS:
        return raw
    if raw == "minimal":
        return "low"
    return ""


def _extract_text_content(content: Any) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                kind = str(item.get("type") or "")
                if kind in {"text", "input_text", "output_text"}:
                    text = item.get("text")
                    if isinstance(text, str):
                        parts.append(text)
                elif kind == "image_url":
                    parts.append("[Attached image]")
        return "\n".join(p for p in parts if p)
    return str(content)


def _compact_tool_definitions(tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    compact: list[dict[str, Any]] = []
    for item in tools:
        fn = item.get("function") if isinstance(item, dict) else None
        if not isinstance(fn, dict):
            continue
        name = str(fn.get("name") or "").strip()
        if not name:
            continue
        entry: dict[str, Any] = {"name": name}
        desc = str(fn.get("description") or "").strip()
        if desc:
            entry["description"] = desc[:600]
        params = fn.get("parameters")
        if isinstance(params, dict):
            entry["parameters"] = params
        compact.append(entry)
    return compact


def format_messages_as_prompt(
    messages: list[dict[str, Any]],
    *,
    tools: list[dict[str, Any]] | None = None,
    tool_choice: str | dict[str, Any] | None = None,
) -> str:
    """Serialize OpenAI-style chat messages + tool definitions into one clean prompt."""
    sections: list[str] = []
    system_parts: list[str] = []
    transcript_parts: list[str] = []

    for msg in messages:
        role = str(msg.get("role") or "user").strip().lower()
        text = _extract_text_content(msg.get("content")).strip()
        if role == "system":
            if text:
                system_parts.append(text)
            continue
        if role == "user":
            if text:
                transcript_parts.append(f"[User]\n{text}")
            continue
        if role == "assistant":
            blocks: list[str] = []
            if text:
                blocks.append(text)
            for tc in msg.get("tool_calls") or []:
                if not isinstance(tc, dict):
                    continue
                fn = tc.get("function") if isinstance(tc.get("function"), dict) else {}
                tc_name = str(fn.get("name") or "").strip()
                raw_args = fn.get("arguments")
                if isinstance(raw_args, str):
                    try:
                        parsed_args = json.loads(raw_args)
                    except json.JSONDecodeError:
                        parsed_args = raw_args
                else:
                    parsed_args = raw_args
                if tc_name:
                    payload = json.dumps(
                        {"name": tc_name, "arguments": parsed_args},
                        ensure_ascii=False,
                    )
                    blocks.append(f"{_TOOL_OPEN_TAG}\n{payload}\n{_TOOL_CLOSE_TAG}")
            if blocks:
                transcript_parts.append("[Assistant]\n" + "\n".join(blocks))
            continue
        if role == "tool":
            tool_name = str(msg.get("name") or msg.get("tool_call_id") or "tool")
            clipped = text if len(text) <= 8000 else f"{text[:8000]}\n...(truncated)"
            transcript_parts.append(f"[Tool Result: {tool_name}]\n{clipped}")

    if system_parts:
        sections.append("## System Instructions\n" + "\n\n".join(system_parts))

    compact_tools = _compact_tool_definitions(tools or [])
    if compact_tools and tool_choice != "none":
        choice_note = ""
        if tool_choice == "required":
            choice_note = (
                "\nIMPORTANT: You MUST emit at least one <dt_tool_call> block in this response."
            )
        elif isinstance(tool_choice, dict):
            forced = (tool_choice.get("function") or {}).get("name")
            if forced:
                choice_note = (
                    f"\nIMPORTANT: You MUST call the tool `{forced}` using a "
                    "<dt_tool_call> block in this response."
                )
        tool_json = json.dumps(compact_tools, ensure_ascii=False)
        sections.append(
            "## DeepTutor Tools Protocol\n"
            "You are acting strictly as the language model inside DeepTutor. "
            "Do NOT invoke any local shell, file, browser, or built-in CLI tools.\n"
            "To invoke a DeepTutor tool (such as `board_draw`, `board_update`, `board_clear`, "
            "`board_checkpoint`, or any tool listed below), output one or more blocks using "
            "EXACTLY this XML wrapper with strict JSON inside:\n"
            f"{_TOOL_OPEN_TAG}\n"
            '{"name": "<tool_name>", "arguments": { ... }}\n'
            f"{_TOOL_CLOSE_TAG}\n"
            "You may include a brief natural-language sentence before a tool call if helpful, "
            "and after emitting tool call(s) stop so DeepTutor can run them and return the result."
            f"{choice_note}\n\n"
            f"Available DeepTutor Tools (JSON schema):\n{tool_json}"
        )
    else:
        sections.append(
            "## Mode\n"
            "Reply directly in plain text/Markdown. Do NOT invoke any local shell, file, "
            "or built-in CLI tools."
        )

    if transcript_parts:
        sections.append("## Conversation\n" + "\n\n".join(transcript_parts))

    sections.append("## Your Next Response\nRespond as the assistant now.")
    return "\n\n".join(sections)


def parse_tool_calls_from_text(
    text: str,
    *,
    allowed_tool_names: set[str] | None = None,
) -> tuple[str, list[ToolCallRequest]]:
    """Extract ``<dt_tool_call>`` JSON blocks and return ``(clean_prose, tool_calls)``."""
    if not text or _TOOL_OPEN_TAG.lower() not in text.lower():
        return text.strip(), []

    tool_calls: list[ToolCallRequest] = []
    consumed_spans: list[tuple[int, int]] = []

    for match in _TOOL_BLOCK_RE.finditer(text):
        consumed_spans.append(match.span())
        raw_inner = match.group(1).strip()
        fenced = _CODE_FENCE_RE.match(raw_inner)
        if fenced:
            raw_inner = fenced.group(1).strip()
        try:
            payload = json.loads(raw_inner)
        except json.JSONDecodeError:
            continue
        if not isinstance(payload, dict):
            continue
        name = str(payload.get("name") or "").strip()
        if not name:
            continue
        if allowed_tool_names is not None and name not in allowed_tool_names:
            continue
        args = payload.get("arguments")
        if args is None:
            args = {}
        elif isinstance(args, str):
            try:
                args = json.loads(args)
            except json.JSONDecodeError:
                args = {"raw": args}
        if not isinstance(args, dict):
            args = {"value": args}
        tool_calls.append(
            ToolCallRequest(
                id=f"agy_{uuid.uuid4().hex[:10]}",
                name=name,
                arguments=args,
            )
        )

    if not consumed_spans:
        return text.strip(), []

    parts: list[str] = []
    cursor = 0
    for start, end in consumed_spans:
        if start > cursor:
            parts.append(text[cursor:start])
        cursor = end
    if cursor < len(text):
        parts.append(text[cursor:])
    clean = re.sub(r"\n{3,}", "\n\n", "".join(parts)).strip()
    return clean, tool_calls


class _StreamingToolTagFilter:
    """Suppress ``<dt_tool_call>...</dt_tool_call>`` payloads while streaming visible prose."""

    def __init__(self) -> None:
        self._buf = ""
        self._inside_tag = False

    def feed(self, delta: str) -> str:
        if not delta:
            return ""
        self._buf += delta
        out: list[str] = []

        while self._buf:
            if self._inside_tag:
                lower = self._buf.lower()
                close_idx = lower.find(_TOOL_CLOSE_TAG)
                if close_idx != -1:
                    self._buf = self._buf[close_idx + len(_TOOL_CLOSE_TAG) :]
                    self._inside_tag = False
                    continue
                # Keep only enough tail to recognize a split closing tag.
                if len(self._buf) > len(_TOOL_CLOSE_TAG):
                    self._buf = self._buf[-len(_TOOL_CLOSE_TAG) :]
                break

            lower = self._buf.lower()
            open_idx = lower.find(_TOOL_OPEN_TAG)
            if open_idx != -1:
                if open_idx > 0:
                    out.append(self._buf[:open_idx])
                self._buf = self._buf[open_idx + len(_TOOL_OPEN_TAG) :]
                self._inside_tag = True
                continue

            # Hold back any trailing '<' prefix that could begin '<dt_tool_call>'.
            lt_idx = self._buf.rfind("<")
            if lt_idx != -1:
                tail = self._buf[lt_idx:].lower()
                if _TOOL_OPEN_TAG.startswith(tail):
                    if lt_idx > 0:
                        out.append(self._buf[:lt_idx])
                        self._buf = self._buf[lt_idx:]
                    break

            out.append(self._buf)
            self._buf = ""
        return "".join(out)

    def flush(self) -> str:
        if self._inside_tag:
            self._buf = ""
            return ""
        rem = self._buf
        self._buf = ""
        return rem


def _parse_json_line(line: str) -> dict[str, Any] | None:
    try:
        parsed = json.loads(line)
    except (json.JSONDecodeError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _is_auth_error_text(text: str) -> bool:
    lowered = text.lower()
    return any(marker in lowered for marker in _AUTH_SIGNALS)


def _auth_error_message() -> str:
    return (
        "Error calling Antigravity CLI (agy): not signed in. "
        "Open a terminal, run `agy` to sign in with your Google account, then retry."
    )


def _find_agy_binary() -> str | None:
    return shutil.which("agy")


class AntigravityCLIProvider(LLMProvider):
    """LLMProvider backed by the locally signed-in official ``agy`` CLI."""

    def __init__(
        self,
        default_model: str | None = None,
        *,
        cli_command: str | list[str] | None = None,
        timeout_seconds: float = 180.0,
    ) -> None:
        super().__init__(api_key=None, api_base=None)
        self.default_model = (default_model or DEFAULT_ANTIGRAVITY_MODEL).strip()
        self._cli_command = cli_command
        self._timeout_seconds = max(30.0, float(timeout_seconds))

    def get_default_model(self) -> str:
        return self.default_model

    async def chat(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        model: str | None = None,
        max_tokens: int = 4096,
        temperature: float = 0.7,
        reasoning_effort: str | None = None,
        tool_choice: str | dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> LLMResponse:
        return await self.chat_stream(
            messages=messages,
            tools=tools,
            model=model,
            max_tokens=max_tokens,
            temperature=temperature,
            reasoning_effort=reasoning_effort,
            tool_choice=tool_choice,
            on_content_delta=None,
            on_reasoning_delta=None,
            **kwargs,
        )

    async def chat_stream(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        model: str | None = None,
        max_tokens: int = 4096,  # noqa: ARG002 — controlled by agy model settings
        temperature: float = 0.7,  # noqa: ARG002
        reasoning_effort: str | None = None,
        tool_choice: str | dict[str, Any] | None = None,
        on_content_delta: Callable[[str], Awaitable[None]] | None = None,
        on_reasoning_delta: Callable[[str], Awaitable[None]] | None = None,  # noqa: ARG002
        **kwargs: Any,  # noqa: ARG002
    ) -> LLMResponse:
        if isinstance(self._cli_command, list):
            base_cmd = list(self._cli_command)
        else:
            binary = self._cli_command or _find_agy_binary()
            if not binary:
                return LLMResponse(
                    content=(
                        "Error calling Antigravity CLI (agy): `agy` was not found on PATH. "
                        "Install Antigravity CLI from https://antigravity.google/docs/cli and sign in."
                    ),
                    finish_reason="error",
                )
            base_cmd = [binary]

        sanitized = self._sanitize_empty_content(messages)
        prompt = format_messages_as_prompt(sanitized, tools=tools, tool_choice=tool_choice)
        model_slug = _strip_model_prefix(model or self.default_model)
        effort = _normalize_effort(reasoning_effort or self.generation.reasoning_effort)
        allowed_tool_names: set[str] | None = None
        if tools:
            allowed_tool_names = {
                str(t.get("function", {}).get("name") or "").strip()
                for t in tools
                if isinstance(t, dict) and isinstance(t.get("function"), dict)
            }
            allowed_tool_names.discard("")

        use_stream_stdin = len(prompt) > _WINDOWS_ARGV_SAFE_CHARS
        cmd: list[str] = [
            *base_cmd,
            "--output-format",
            "stream-json",
            "--disable-slash-commands",
            "--mode",
            "plan",
        ]
        if model_slug:
            cmd.extend(["--model", model_slug])
        if effort:
            cmd.extend(["--effort", effort])
        if use_stream_stdin:
            cmd.extend(["--input-format", "stream-json", "-p="])
        else:
            cmd.append(f"-p={prompt}")

        env = os.environ.copy()
        env.setdefault("NO_COLOR", "1")
        env.setdefault("PYTHONUTF8", "1")

        # Run in a clean empty temporary directory so agy does not ingest repo files.
        with tempfile.TemporaryDirectory(prefix="deeptutor_agy_") as workdir:
            try:
                proc = await asyncio.create_subprocess_exec(
                    *cmd,
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    cwd=workdir,
                    env=env,
                )
            except OSError as exc:
                return LLMResponse(
                    content=f"Error launching Antigravity CLI (agy): {exc}",
                    finish_reason="error",
                )

            if proc.stdin is not None:
                try:
                    if use_stream_stdin:
                        ndjson_line = (
                            json.dumps(
                                {
                                    # agy >= 1.5 keys stream input on "event";
                                    # "type" is kept for older builds.
                                    "type": "user",
                                    "event": "user",
                                    "message": {"role": "user", "content": prompt},
                                },
                                ensure_ascii=False,
                            )
                            + "\n"
                        )
                        proc.stdin.write(ndjson_line.encode("utf-8"))
                        await proc.stdin.drain()
                    proc.stdin.close()
                except Exception:
                    pass

            tag_filter = _StreamingToolTagFilter()
            chunks: list[str] = []
            stderr_lines: list[str] = []
            final_response_text = ""
            error_message = ""
            auth_failed = False
            usage: dict[str, int] = {}

            async def _read_stdout() -> None:
                nonlocal final_response_text, error_message, auth_failed
                assert proc.stdout is not None
                while True:
                    raw_line = await proc.stdout.readline()
                    if not raw_line:
                        break
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    if _is_auth_error_text(line):
                        auth_failed = True
                        with suppress(ProcessLookupError):
                            proc.kill()
                        break
                    event = _parse_json_line(line)
                    if event is None:
                        continue
                    ev_name = str(event.get("event") or "")
                    body = event.get(ev_name)
                    body = body if isinstance(body, dict) else {}

                    if ev_name == "step_update":
                        delta = str(body.get("text_delta") or "")
                        if delta:
                            chunks.append(delta)
                            if on_content_delta is not None:
                                visible = tag_filter.feed(delta)
                                if visible:
                                    await on_content_delta(visible)
                    elif ev_name == "result":
                        status = str(body.get("status") or "").upper()
                        resp = str(body.get("response") or "")
                        if resp:
                            final_response_text = resp
                        raw_usage = body.get("usage")
                        if isinstance(raw_usage, dict):
                            for src_key, dst_key in (
                                ("input_tokens", "prompt_tokens"),
                                ("prompt_tokens", "prompt_tokens"),
                                ("output_tokens", "completion_tokens"),
                                ("completion_tokens", "completion_tokens"),
                                ("total_tokens", "total_tokens"),
                            ):
                                val = raw_usage.get(src_key)
                                if isinstance(val, int) and val >= 0:
                                    usage[dst_key] = val
                        if status in _FAILED_STATUSES:
                            err_text = str(body.get("error") or f"agy returned status {status}")
                            if _is_auth_error_text(err_text):
                                auth_failed = True
                            else:
                                error_message = err_text

            async def _read_stderr() -> None:
                nonlocal auth_failed
                assert proc.stderr is not None
                while True:
                    raw_line = await proc.stderr.readline()
                    if not raw_line:
                        break
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    stderr_lines.append(line)
                    if _is_auth_error_text(line):
                        auth_failed = True
                        with suppress(ProcessLookupError):
                            proc.kill()
                        break

            try:
                await asyncio.wait_for(
                    asyncio.gather(_read_stdout(), _read_stderr(), proc.wait()),
                    timeout=self._timeout_seconds,
                )
            except asyncio.TimeoutError:
                with suppress(ProcessLookupError):
                    proc.kill()
                await proc.wait()
                return LLMResponse(
                    content=(
                        f"Error calling Antigravity CLI (agy): timed out after "
                        f"{int(self._timeout_seconds)}s."
                    ),
                    finish_reason="error",
                )

        if auth_failed:
            return LLMResponse(content=_auth_error_message(), finish_reason="error")

        if on_content_delta is not None:
            tail = tag_filter.flush()
            if tail:
                await on_content_delta(tail)

        full_text = final_response_text or "".join(chunks)
        if not full_text and error_message:
            return LLMResponse(
                content=f"Error calling Antigravity CLI (agy): {error_message}",
                finish_reason="error",
            )
        if not full_text and proc.returncode not in (0, None):
            detail = " ".join(stderr_lines[-4:]).strip()
            if _is_auth_error_text(detail):
                return LLMResponse(content=_auth_error_message(), finish_reason="error")
            return LLMResponse(
                content=(
                    f"Error calling Antigravity CLI (agy): exited with code {proc.returncode}"
                    + (f" ({detail[:260]})" if detail else "")
                ),
                finish_reason="error",
            )

        if "total_tokens" not in usage and ("prompt_tokens" in usage or "completion_tokens" in usage):
            usage["total_tokens"] = usage.get("prompt_tokens", 0) + usage.get("completion_tokens", 0)

        clean_text, tool_calls = parse_tool_calls_from_text(
            full_text,
            allowed_tool_names=allowed_tool_names,
        )
        # If no delta streamed during execution (e.g. only result.response arrived), emit once now.
        if on_content_delta is not None and not chunks and clean_text:
            await on_content_delta(clean_text)

        return LLMResponse(
            content=clean_text or None,
            tool_calls=tool_calls,
            finish_reason="tool_calls" if tool_calls else "stop",
            usage=usage,
        )


def _parse_agy_models_output(raw_output: str) -> list[dict[str, str]]:
    """Parse ``agy models`` CLI output into ``[{id, name}]`` rows."""
    rows: list[dict[str, str]] = []
    seen: set[str] = set()
    for line in raw_output.splitlines():
        cleaned = line.strip()
        if not cleaned:
            continue
        lower = cleaned.lower()
        if (
            lower.startswith("fetching")
            or lower.startswith("error")
            or lower.startswith("available")
            or lower.startswith("model")
            or cleaned.startswith("-")
            or cleaned.startswith("─")
        ):
            continue
        # Match common formats: "gemini-3-pro   Gemini 3 Pro" or "* gemini-2.5-flash (default)"
        cleaned = cleaned.lstrip("*•→- ").strip()
        parts = re.split(r"\s{2,}|\t", cleaned, maxsplit=1)
        slug = parts[0].split()[0].strip("()[]").strip()
        if not slug or not re.match(r"^[A-Za-z0-9._:/-]{2,80}$", slug):
            continue
        if slug in seen:
            continue
        seen.add(slug)
        display = parts[1].strip() if len(parts) > 1 and parts[1].strip() else slug
        rows.append({"id": f"antigravity/{slug}", "name": display})
    return rows


async def fetch_antigravity_catalog_with_source() -> tuple[list[dict[str, str]], str]:
    """Return ``(models, source)`` from ``agy models``, falling back gracefully."""
    binary = _find_agy_binary()
    discovered: list[dict[str, str]] = []
    if binary:
        try:
            proc = await asyncio.create_subprocess_exec(
                binary,
                "models",
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=8.0)
            combined = (
                stdout_b.decode("utf-8", errors="replace")
                + "\n"
                + stderr_b.decode("utf-8", errors="replace")
            )
            if proc.returncode == 0 and not _is_auth_error_text(combined):
                discovered = _parse_agy_models_output(stdout_b.decode("utf-8", errors="replace"))
        except Exception as exc:
            logger.debug("agy models discovery skipped: %s", exc)

    if discovered:
        return [
            {"id": DEFAULT_ANTIGRAVITY_MODEL, "name": "Default (agy account setting)"},
            *discovered,
        ], "cli"

    return [
        {"id": f"antigravity/{slug}", "name": label}
        for slug, label in ANTIGRAVITY_FALLBACK_MODELS
    ], "fallback"


async def fetch_antigravity_models() -> list[str]:
    catalog, _ = await fetch_antigravity_catalog_with_source()
    return [row["id"] for row in catalog]


__all__ = [
    "ANTIGRAVITY_FALLBACK_MODELS",
    "AntigravityCLIProvider",
    "DEFAULT_ANTIGRAVITY_MODEL",
    "fetch_antigravity_catalog_with_source",
    "fetch_antigravity_models",
    "format_messages_as_prompt",
    "parse_tool_calls_from_text",
]
