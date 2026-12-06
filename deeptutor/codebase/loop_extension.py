"""Coexisting loop extension exposing mounted read-only source projects to DeepTutor."""

from __future__ import annotations

from typing import Any

from deeptutor.capabilities.protocol import PromptBlock
from deeptutor.core.context import UnifiedContext

from .inspector import render_projects_manifest
from .registry import CodebaseRegistry
from .tools import CODEBASE_TOOL_NAMES

_ZH_SYSTEM_GUIDE = """
你拥有「跨项目只读源码探查」能力，可以直接读取学习者挂载的多个本地项目源码：
- 先用 `codebase_tree` 和 `codebase_search` 真实摸清每个项目的目录结构、入口、API 路由、依赖配置和跨项目调用链，再用 `codebase_read_file` 核实关键文件，**绝不凭空猜测架构**。
- 当学习者让你分析整体架构或画学习路线图（且白板可用）时：
  1. 优先用 `board_draw(layout="architecture")` 按项目/层级建 `section` 泳道分组（例如每个项目或分层一个 `section`，节点通过 `placement.group_id` 归属到对应泳道），并用 `edge` 画清跨项目真实调用方向与协议，在每个模块节点上填写 `code_ref`（如 `backend: app/main.py`）和简短 `badge`（如 `01` / `API` / `DB`）。
  2. 如果学习者想要学习路线图，用 `board_draw(layout="roadmap")` 按由浅入深的编号阶段（`badge: "01"`, `"02"`, `"03"...`）画清先修依赖、核心模块和每个阶段要读的关键源码入口。
""".strip()

_EN_SYSTEM_GUIDE = """
You have read-only cross-project source inspection tools (`codebase_list_projects`, `codebase_tree`, `codebase_search`, `codebase_read_file`) for the learner's mounted local repositories:
- Always inspect real directory trees, manifests, routes, and cross-project call paths before explaining architecture — never fabricate file paths or service boundaries.
- When drawing architecture diagrams on the whiteboard, prefer `board_draw(layout="architecture")` with `section` swimlanes per repository/layer (`placement.group_id`), clear cross-repo `edge` arrows, and real `code_ref` + `badge` fields on each module node.
- When creating a learning roadmap, prefer `board_draw(layout="roadmap")` with numbered milestone badges (`"01"`, `"02"`, `"03"...`) linking real source entry points.
""".strip()


class CodebaseLoopExtension:
    """Non-exclusive loop extension active whenever >= 1 local project is mounted."""

    name = "codebase"
    owned_tools = CODEBASE_TOOL_NAMES
    rebinding_tools: tuple[str, ...] = ()

    def _registry(self, context: UnifiedContext) -> CodebaseRegistry:
        return CodebaseRegistry(path=context.metadata.get("_codebase_registry_path"))

    def is_active(self, context: UnifiedContext) -> bool:
        if context.metadata.get("source") == "partner":
            return False
        return len(self._registry(context).list_projects()) > 0

    def system_block(
        self,
        context: UnifiedContext,
        *,
        language: str,
        prompts: dict[str, Any],
    ) -> PromptBlock | None:
        _ = (context, prompts)
        is_zh = str(language or "").lower().startswith("zh")
        return PromptBlock("codebase_protocol", _ZH_SYSTEM_GUIDE if is_zh else _EN_SYSTEM_GUIDE)

    def runtime_snapshot(
        self,
        context: UnifiedContext,
        *,
        language: str,
        prompts: dict[str, Any],
    ) -> PromptBlock | None:
        _ = prompts
        projects = self._registry(context).list_projects()
        if not projects:
            return None
        return PromptBlock(
            "codebase_projects",
            render_projects_manifest(projects, language=language),
            runtime=True,
        )

    def augment_kwargs(
        self,
        tool_name: str,
        kwargs: dict[str, Any],
        context: UnifiedContext,
    ) -> dict[str, Any]:
        if tool_name not in CODEBASE_TOOL_NAMES:
            return kwargs
        out = dict(kwargs)
        if context.metadata.get("_codebase_registry_path") is not None:
            out["_codebase_registry_path"] = context.metadata["_codebase_registry_path"]
        return out


__all__ = ["CodebaseLoopExtension"]
