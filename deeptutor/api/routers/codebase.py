"""REST endpoints for mounting and inspecting read-only local source projects."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field

from deeptutor.codebase.inspector import get_project_tree
from deeptutor.codebase.registry import CodebaseRegistry

router = APIRouter()


class MountProjectRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=1000)
    name: str | None = Field(default=None, max_length=120)
    description: str = Field(default="", max_length=400)


@router.get("/projects")
async def list_mounted_projects() -> dict[str, Any]:
    """List all mounted read-only local source-code projects."""
    projects = CodebaseRegistry().list_projects()
    return {"projects": [p.to_dict() for p in projects]}


@router.post("/projects")
async def mount_project(payload: MountProjectRequest) -> dict[str, Any]:
    """Mount a local directory for cross-project read-only architecture analysis."""
    try:
        proj = CodebaseRegistry().add_project(
            payload.path,
            name=payload.name,
            description=payload.description,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {"project": proj.to_dict()}


@router.delete("/projects/{project_id}")
async def unmount_project(project_id: str) -> dict[str, Any]:
    """Unmount a previously added local project directory."""
    removed = CodebaseRegistry().remove_project(project_id)
    if not removed:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Mounted project not found: {project_id}",
        )
    return {"removed": True, "project_id": project_id}


@router.get("/projects/{project_id}/tree")
async def project_tree(
    project_id: str,
    subpath: str = Query(default=""),
    max_depth: int = Query(default=2, ge=1, le=5),
) -> dict[str, Any]:
    """Return a bounded directory tree for a mounted project."""
    proj = CodebaseRegistry().get_project(project_id)
    if proj is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Mounted project not found: {project_id}",
        )
    try:
        return get_project_tree(proj, subpath=subpath, max_depth=max_depth)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
