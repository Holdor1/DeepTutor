"""Read-only multi-project source code registry, inspector, and agent tools."""

from .inspector import (
    get_project_tree,
    read_project_file,
    render_projects_manifest,
    search_across_projects,
)
from .registry import CodebaseProject, CodebaseRegistry

__all__ = [
    "CodebaseProject",
    "CodebaseRegistry",
    "get_project_tree",
    "read_project_file",
    "render_projects_manifest",
    "search_across_projects",
]
