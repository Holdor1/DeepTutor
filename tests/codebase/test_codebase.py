"""Tests for read-only multi-project codebase registry, inspector, tools, and loop extension."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from deeptutor.codebase.inspector import (
    get_project_tree,
    read_project_file,
    search_across_projects,
)
from deeptutor.codebase.loop_extension import CodebaseLoopExtension
from deeptutor.codebase.registry import CodebaseRegistry
from deeptutor.codebase.tools import (
    CodebaseListProjectsTool,
    CodebaseReadFileTool,
    CodebaseSearchTool,
    CodebaseTreeTool,
)
from deeptutor.core.context import UnifiedContext
from deeptutor.runtime.agentic.tool_dispatch import RESERVED_ARGUMENT_NAMES


@pytest.mark.asyncio
async def test_multi_project_mount_search_read_and_security(tmp_path: Path) -> None:
    fe = tmp_path / "web-client"
    be = tmp_path / "api-server"
    (fe / "src").mkdir(parents=True)
    (be / "app").mkdir(parents=True)

    (fe / "package.json").write_text('{"name":"web-client"}', encoding="utf-8")
    (fe / "src" / "api.ts").write_text(
        'export const fetchOrders = () => fetch("/api/v1/orders");\n',
        encoding="utf-8",
    )
    (be / "pyproject.toml").write_text('[project]\nname="api-server"\n', encoding="utf-8")
    (be / "app" / "orders.py").write_text(
        '@router.get("/api/v1/orders")\ndef list_orders():\n    return []\n',
        encoding="utf-8",
    )
    (be / ".env").write_text("DB_PASSWORD=supersecret\n", encoding="utf-8")

    reg_path = tmp_path / "codebase_projects.json"
    reg = CodebaseRegistry(path=reg_path)
    p_fe = reg.add_project(str(fe), name="Frontend")
    p_be = reg.add_project(str(be), name="Backend")

    assert "Node.js" in p_fe.stacks
    assert "Python" in p_be.stacks
    assert len(reg.list_projects()) == 2

    # Tree skips secrets (.env)
    tree = get_project_tree(p_be)
    assert "orders.py" in tree["tree"]
    assert ".env" not in tree["tree"]

    # Cross-project search finds BOTH frontend caller and backend route!
    hits = search_across_projects(reg.list_projects(), "/api/v1/orders")
    found_projects = {h["project_name"] for h in hits["hits"]}
    assert found_projects == {"Frontend", "Backend"}

    # Secret files and path traversal are strictly blocked
    with pytest.raises(ValueError):
        read_project_file(p_be, ".env")
    with pytest.raises(ValueError):
        read_project_file(p_be, "../web-client/package.json")

    # Tools work end-to-end
    list_res = await CodebaseListProjectsTool().execute(_codebase_registry_path=reg_path)
    assert list_res.success is True
    assert len(json.loads(list_res.content)["projects"]) == 2

    tree_res = await CodebaseTreeTool().execute(
        project_id=p_fe.id, _codebase_registry_path=reg_path
    )
    assert tree_res.success is True

    search_res = await CodebaseSearchTool().execute(
        query="list_orders", _codebase_registry_path=reg_path
    )
    assert search_res.success is True
    assert "orders.py" in search_res.content

    read_res = await CodebaseReadFileTool().execute(
        project_id=p_be.id,
        file_path="app/orders.py",
        _codebase_registry_path=reg_path,
    )
    assert read_res.success is True
    assert "list_orders" in read_res.content

    # Loop extension activates automatically when projects are mounted
    ext = CodebaseLoopExtension()
    ctx = UnifiedContext(
        session_id="s_cb",
        user_message="analyze architecture",
        metadata={"_codebase_registry_path": reg_path},
    )
    assert ext.is_active(ctx) is True
    snap = ext.runtime_snapshot(ctx, language="zh", prompts={})
    assert snap is not None and "Frontend" in snap.content and "Backend" in snap.content
    assert "_codebase_registry_path" in RESERVED_ARGUMENT_NAMES
