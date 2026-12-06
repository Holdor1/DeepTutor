"""Persistent registry for mounted local source-code projects (read-only)."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
import json
import os
from pathlib import Path
import time
from typing import Any
import uuid

_SKIP_DIRS: frozenset[str] = frozenset(
    {
        ".git",
        ".hg",
        ".svn",
        "node_modules",
        ".venv",
        "venv",
        "env",
        "__pycache__",
        ".next",
        ".nuxt",
        "dist",
        "build",
        "target",
        "out",
        ".pytest_cache",
        ".mypy_cache",
        ".ruff_cache",
        ".idea",
        ".vscode",
        "vendor",
        "coverage",
    }
)

_STACK_MARKERS: tuple[tuple[str, str], ...] = (
    ("package.json", "Node.js"),
    ("next.config.js", "Next.js"),
    ("next.config.mjs", "Next.js"),
    ("next.config.ts", "Next.js"),
    ("tsconfig.json", "TypeScript"),
    ("pyproject.toml", "Python"),
    ("requirements.txt", "Python"),
    ("go.mod", "Go"),
    ("Cargo.toml", "Rust"),
    ("pom.xml", "Java/Maven"),
    ("build.gradle", "Java/Gradle"),
    ("build.gradle.kts", "Kotlin/Gradle"),
    ("docker-compose.yml", "Docker"),
    ("docker-compose.yaml", "Docker"),
    ("Dockerfile", "Docker"),
    ("Makefile", "Make"),
)


def default_registry_path() -> Path:
    env_home = os.getenv("DEEPTUTOR_DATA_DIR") or os.getenv("DEEPTUTOR_HOME")
    base = Path(env_home) if env_home else Path.cwd() / "data"
    return base / "user" / "settings" / "codebase_projects.json"


@dataclass
class CodebaseProject:
    id: str
    name: str
    path: str
    description: str = ""
    stacks: list[str] = field(default_factory=list)
    top_dirs: list[str] = field(default_factory=list)
    manifests: list[str] = field(default_factory=list)
    file_count: int = 0
    added_at: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "CodebaseProject":
        return cls(
            id=str(data.get("id") or ""),
            name=str(data.get("name") or ""),
            path=str(data.get("path") or ""),
            description=str(data.get("description") or ""),
            stacks=[str(s) for s in (data.get("stacks") or [])],
            top_dirs=[str(d) for d in (data.get("top_dirs") or [])],
            manifests=[str(m) for m in (data.get("manifests") or [])],
            file_count=int(data.get("file_count") or 0),
            added_at=float(data.get("added_at") or 0.0),
        )


def probe_project_metadata(root: Path, *, max_scan_files: int = 2500) -> dict[str, Any]:
    """Quick, bounded metadata probe (stacks, top-level dirs, manifests, approx file count)."""
    stacks: list[str] = []
    seen_stacks: set[str] = set()
    manifests: list[str] = []
    top_dirs: list[str] = []

    try:
        entries = sorted(root.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
    except OSError:
        entries = []

    entry_names = {p.name for p in entries}
    for filename, stack_label in _STACK_MARKERS:
        if filename in entry_names:
            manifests.append(filename)
            if stack_label not in seen_stacks:
                seen_stacks.add(stack_label)
                stacks.append(stack_label)

    for item in entries:
        if item.is_dir() and item.name not in _SKIP_DIRS and not item.name.startswith("."):
            top_dirs.append(item.name)
            if len(top_dirs) >= 16:
                break

    # Bounded file count walk so giant monorepos never stall UI mounting.
    count = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in _SKIP_DIRS and not d.startswith(".")]
        count += len(filenames)
        if count >= max_scan_files:
            break

    return {
        "stacks": stacks[:8],
        "top_dirs": top_dirs,
        "manifests": manifests[:12],
        "file_count": count,
    }


class CodebaseRegistry:
    """Stores mounted local project directories cleanly as JSON."""

    def __init__(self, path: Path | str | None = None) -> None:
        self.path = Path(path) if path is not None else default_registry_path()

    def _load_raw(self) -> list[CodebaseProject]:
        if not self.path.exists():
            return []
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        raw_items = data.get("projects") if isinstance(data, dict) else None
        if not isinstance(raw_items, list):
            return []
        out: list[CodebaseProject] = []
        for item in raw_items:
            if isinstance(item, dict) and item.get("id") and item.get("path"):
                out.append(CodebaseProject.from_dict(item))
        return out

    def _save_raw(self, projects: list[CodebaseProject]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"version": 1, "projects": [p.to_dict() for p in projects]}
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.path)

    def list_projects(self) -> list[CodebaseProject]:
        return self._load_raw()

    def get_project(self, project_id: str) -> CodebaseProject | None:
        target = str(project_id or "").strip()
        for proj in self._load_raw():
            if proj.id == target or proj.name.lower() == target.lower():
                return proj
        return None

    def add_project(
        self,
        raw_path: str,
        *,
        name: str | None = None,
        description: str = "",
    ) -> CodebaseProject:
        cleaned = str(raw_path or "").strip().strip('"').strip("'")
        if not cleaned:
            raise ValueError("Project path cannot be empty.")
        resolved = Path(cleaned).expanduser().resolve()
        if not resolved.exists() or not resolved.is_dir():
            raise ValueError(f"Directory does not exist: {resolved}")

        projects = self._load_raw()
        norm_str = str(resolved)
        for existing in projects:
            if Path(existing.path).resolve() == resolved:
                meta = probe_project_metadata(resolved)
                existing.name = (name or existing.name or resolved.name).strip()
                existing.description = description.strip() or existing.description
                existing.stacks = meta["stacks"]
                existing.top_dirs = meta["top_dirs"]
                existing.manifests = meta["manifests"]
                existing.file_count = meta["file_count"]
                self._save_raw(projects)
                return existing

        meta = probe_project_metadata(resolved)
        proj = CodebaseProject(
            id=f"proj_{uuid.uuid4().hex[:8]}",
            name=(name or resolved.name).strip() or "project",
            path=norm_str,
            description=description.strip(),
            stacks=meta["stacks"],
            top_dirs=meta["top_dirs"],
            manifests=meta["manifests"],
            file_count=meta["file_count"],
            added_at=time.time(),
        )
        projects.append(proj)
        self._save_raw(projects)
        return proj

    def remove_project(self, project_id: str) -> bool:
        target = str(project_id or "").strip()
        projects = self._load_raw()
        kept = [p for p in projects if p.id != target]
        if len(kept) == len(projects):
            return False
        self._save_raw(kept)
        return True
