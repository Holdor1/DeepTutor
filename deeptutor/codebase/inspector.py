"""Strictly read-only, traversal-safe cross-project source code inspector."""

from __future__ import annotations

import fnmatch
import os
from pathlib import Path
import re
from typing import Any

from .registry import _SKIP_DIRS, CodebaseProject

_SECRET_FILENAME_PATTERNS: tuple[str, ...] = (
    ".env",
    ".env.*",
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*secret*",
    "*credential*",
    "id_rsa*",
    "id_ed25519*",
)

_BINARY_EXTS: frozenset[str] = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".webp",
        ".ico",
        ".pdf",
        ".zip",
        ".tar",
        ".gz",
        ".7z",
        ".rar",
        ".exe",
        ".dll",
        ".so",
        ".dylib",
        ".pyc",
        ".woff",
        ".woff2",
        ".ttf",
        ".mp3",
        ".mp4",
        ".wav",
        ".sqlite",
        ".sqlite3",
        ".db",
        ".lockb",
    }
)


def _is_blocked_file(path: Path) -> bool:
    name = path.name.lower()
    if path.suffix.lower() in _BINARY_EXTS:
        return True
    for pat in _SECRET_FILENAME_PATTERNS:
        if fnmatch.fnmatch(name, pat) and name not in {".env.example", ".env.sample", ".env.template"}:
            return True
    return False


def _resolve_safe(root: Path, rel_path: str) -> Path:
    base = root.resolve()
    cleaned = str(rel_path or "").strip().lstrip("/\\")
    target = (base / cleaned).resolve() if cleaned else base
    if not target.is_relative_to(base):
        raise ValueError("Path escapes mounted project root.")
    return target


def get_project_tree(
    project: CodebaseProject,
    *,
    subpath: str = "",
    max_depth: int = 3,
    max_entries: int = 160,
) -> dict[str, Any]:
    """Return a clean bounded directory tree for *project*."""
    root = Path(project.path).resolve()
    start = _resolve_safe(root, subpath)
    if not start.exists() or not start.is_dir():
        raise ValueError(f"Directory not found in {project.name}: {subpath or '.'}")

    depth_cap = max(1, min(6, int(max_depth)))
    entry_cap = max(20, min(400, int(max_entries)))
    lines: list[str] = []
    truncated = False

    def _walk(cur: Path, depth: int, prefix: str) -> None:
        nonlocal truncated
        if depth > depth_cap or len(lines) >= entry_cap:
            if len(lines) >= entry_cap:
                truncated = True
            return
        try:
            children = sorted(cur.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        except OSError:
            return
        for child in children:
            if len(lines) >= entry_cap:
                truncated = True
                return
            if child.is_dir():
                if child.name in _SKIP_DIRS or child.name.startswith("."):
                    continue
                lines.append(f"{prefix}{child.name}/")
                if depth < depth_cap:
                    _walk(child, depth + 1, prefix + "  ")
            else:
                if _is_blocked_file(child):
                    continue
                lines.append(f"{prefix}{child.name}")

    _walk(start, 1, "")
    return {
        "project_id": project.id,
        "project_name": project.name,
        "subpath": subpath or ".",
        "tree": "\n".join(lines),
        "entry_count": len(lines),
        "truncated": truncated,
    }


def search_across_projects(
    projects: list[CodebaseProject],
    query: str,
    *,
    project_id: str | None = None,
    file_glob: str | None = None,
    max_hits: int = 40,
) -> dict[str, Any]:
    """Fast case-insensitive regex/substring search across one or all mounted projects."""
    pattern_text = str(query or "").strip()
    if not pattern_text:
        raise ValueError("Search query cannot be empty.")
    try:
        regex = re.compile(pattern_text, re.IGNORECASE)
    except re.error:
        regex = re.compile(re.escape(pattern_text), re.IGNORECASE)

    selected = projects
    if project_id:
        selected = [
            p
            for p in projects
            if p.id == project_id or p.name.lower() == project_id.strip().lower()
        ]
        if not selected:
            raise ValueError(f"Mounted project not found: {project_id!r}")

    hit_cap = max(5, min(100, int(max_hits)))
    hits: list[dict[str, Any]] = []
    scanned_files = 0
    max_files = 4000

    for proj in selected:
        root = Path(proj.path).resolve()
        if not root.exists():
            continue
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(
                d for d in dirnames if d not in _SKIP_DIRS and not d.startswith(".")
            )
            for fname in sorted(filenames):
                if len(hits) >= hit_cap or scanned_files >= max_files:
                    break
                if file_glob and not fnmatch.fnmatch(fname, file_glob):
                    continue
                fpath = Path(dirpath) / fname
                if _is_blocked_file(fpath):
                    continue
                try:
                    if fpath.stat().st_size > 512 * 1024:
                        continue
                    text = fpath.read_text(encoding="utf-8", errors="ignore")
                except OSError:
                    continue
                scanned_files += 1
                rel = fpath.relative_to(root).as_posix()
                for line_no, line in enumerate(text.splitlines(), start=1):
                    if regex.search(line):
                        hits.append(
                            {
                                "project_id": proj.id,
                                "project_name": proj.name,
                                "file": rel,
                                "line": line_no,
                                "snippet": line.strip()[:220],
                            }
                        )
                        if len(hits) >= hit_cap:
                            break
            if len(hits) >= hit_cap or scanned_files >= max_files:
                break

    return {
        "query": pattern_text,
        "hits": hits,
        "hit_count": len(hits),
        "scanned_files": scanned_files,
        "truncated": len(hits) >= hit_cap or scanned_files >= max_files,
    }


def read_project_file(
    project: CodebaseProject,
    rel_path: str,
    *,
    start_line: int = 1,
    end_line: int = 200,
) -> dict[str, Any]:
    """Read a bounded line range from a mounted project source file."""
    root = Path(project.path).resolve()
    target = _resolve_safe(root, rel_path)
    if not target.exists() or not target.is_file():
        raise ValueError(f"File not found in {project.name}: {rel_path}")
    if _is_blocked_file(target):
        raise ValueError(f"Reading blocked for binary or secret file: {rel_path}")
    if target.stat().st_size > 1024 * 1024:
        raise ValueError(f"File too large (>1MB): {rel_path}")

    lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
    total = len(lines)
    s = max(1, int(start_line))
    e = min(total, max(s, int(end_line)))
    # Cap window to 260 lines per call to keep context focused.
    e = min(e, s + 259)
    numbered = [f"{idx}: {lines[idx - 1]}" for idx in range(s, e + 1)]
    return {
        "project_id": project.id,
        "project_name": project.name,
        "file": target.relative_to(root).as_posix(),
        "start_line": s,
        "end_line": e,
        "total_lines": total,
        "content": "\n".join(numbered),
    }


def render_projects_manifest(projects: list[CodebaseProject], *, language: str = "zh") -> str:
    """Compact summary of mounted source projects for runtime prompt snapshots."""
    if not projects:
        return ""
    is_zh = str(language or "").lower().startswith("zh")
    lines: list[str] = []
    if is_zh:
        lines.append(f"当前已挂载 {len(projects)} 个只读本地项目源码（可用 codebase_* 工具真实查代码）：")
    else:
        lines.append(
            f"{len(projects)} read-only local project(s) mounted (inspect with codebase_* tools):"
        )
    for proj in projects:
        stacks = ", ".join(proj.stacks) if proj.stacks else "Unknown"
        dirs = ", ".join(proj.top_dirs[:8]) if proj.top_dirs else "-"
        desc = f" — {proj.description}" if proj.description else ""
        lines.append(
            f"- `{proj.name}` (id=`{proj.id}`, stack=[{stacks}], ~{proj.file_count} files, "
            f"top_dirs=[{dirs}]){desc}"
        )
    return "\n".join(lines)
