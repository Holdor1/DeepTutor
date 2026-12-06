"""Read-only multi-project source inspection tools for DeepTutor agents."""

from __future__ import annotations

import json
from typing import Any

from deeptutor.core.tool_protocol import BaseTool, ToolDefinition, ToolResult

from .inspector import get_project_tree, read_project_file, search_across_projects
from .registry import CodebaseRegistry

CODEBASE_TOOL_NAMES: tuple[str, ...] = (
    "codebase_list_projects",
    "codebase_tree",
    "codebase_search",
    "codebase_read_file",
)


def _registry(kwargs: dict[str, Any]) -> CodebaseRegistry:
    return CodebaseRegistry(path=kwargs.get("_codebase_registry_path"))


class CodebaseListProjectsTool(BaseTool):
    name = "codebase_list_projects"

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name=self.name,
            description=(
                "List all mounted local source-code projects with their id, name, tech stacks, "
                "manifest files, and top-level directories."
            ),
            raw_parameters={"type": "object", "properties": {}, "required": []},
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        projects = _registry(kwargs).list_projects()
        return ToolResult(
            success=True,
            content=json.dumps(
                {"projects": [p.to_dict() for p in projects]},
                ensure_ascii=False,
                indent=2,
            ),
        )


class CodebaseTreeTool(BaseTool):
    name = "codebase_tree"

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name=self.name,
            description=(
                "Inspect the directory tree of a mounted project (read-only). "
                "Use this before reading files or drawing architecture diagrams."
            ),
            raw_parameters={
                "type": "object",
                "properties": {
                    "project_id": {
                        "type": "string",
                        "description": "Mounted project id or name.",
                    },
                    "subpath": {
                        "type": "string",
                        "description": "Optional relative subdirectory path.",
                    },
                    "max_depth": {"type": "integer", "minimum": 1, "maximum": 6, "default": 3},
                },
                "required": ["project_id"],
            },
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        project_id = str(kwargs.get("project_id") or "").strip()
        proj = _registry(kwargs).get_project(project_id)
        if proj is None:
            return ToolResult(content=f"Mounted project not found: {project_id!r}", success=False)
        try:
            res = get_project_tree(
                proj,
                subpath=str(kwargs.get("subpath") or ""),
                max_depth=int(kwargs.get("max_depth") or 3),
            )
            return ToolResult(success=True, content=json.dumps(res, ensure_ascii=False, indent=2))
        except ValueError as exc:
            return ToolResult(content=str(exc), success=False)


class CodebaseSearchTool(BaseTool):
    name = "codebase_search"

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name=self.name,
            description=(
                "Search text or regex patterns across one or ALL mounted projects to trace "
                "API routes, cross-service calls, imports, models, or configuration."
            ),
            raw_parameters={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Keyword or regex to search."},
                    "project_id": {
                        "type": "string",
                        "description": "Optional project id/name; omit to search across all projects.",
                    },
                    "file_glob": {
                        "type": "string",
                        "description": "Optional filename filter such as '*.py' or '*.ts'.",
                    },
                    "max_hits": {"type": "integer", "minimum": 5, "maximum": 100, "default": 40},
                },
                "required": ["query"],
            },
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        projects = _registry(kwargs).list_projects()
        if not projects:
            return ToolResult(content="No local projects are currently mounted.", success=False)
        try:
            res = search_across_projects(
                projects,
                str(kwargs.get("query") or ""),
                project_id=kwargs.get("project_id"),
                file_glob=kwargs.get("file_glob"),
                max_hits=int(kwargs.get("max_hits") or 40),
            )
            return ToolResult(success=True, content=json.dumps(res, ensure_ascii=False, indent=2))
        except ValueError as exc:
            return ToolResult(content=str(exc), success=False)


class CodebaseReadFileTool(BaseTool):
    name = "codebase_read_file"

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name=self.name,
            description=(
                "Read a bounded line range from a source file inside a mounted project (read-only)."
            ),
            raw_parameters={
                "type": "object",
                "properties": {
                    "project_id": {"type": "string", "description": "Mounted project id or name."},
                    "file_path": {
                        "type": "string",
                        "description": "Relative file path inside the project.",
                    },
                    "start_line": {"type": "integer", "minimum": 1, "default": 1},
                    "end_line": {"type": "integer", "minimum": 1, "default": 200},
                },
                "required": ["project_id", "file_path"],
            },
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        project_id = str(kwargs.get("project_id") or "").strip()
        proj = _registry(kwargs).get_project(project_id)
        if proj is None:
            return ToolResult(content=f"Mounted project not found: {project_id!r}", success=False)
        try:
            res = read_project_file(
                proj,
                str(kwargs.get("file_path") or ""),
                start_line=int(kwargs.get("start_line") or 1),
                end_line=int(kwargs.get("end_line") or 200),
            )
            return ToolResult(success=True, content=json.dumps(res, ensure_ascii=False, indent=2))
        except ValueError as exc:
            return ToolResult(content=str(exc), success=False)


__all__ = [
    "CODEBASE_TOOL_NAMES",
    "CodebaseListProjectsTool",
    "CodebaseReadFileTool",
    "CodebaseSearchTool",
    "CodebaseTreeTool",
]
