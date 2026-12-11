"""Build courses from one uploaded book or course folder, and pick the work up again after a restart.

A build is a list of steps saved as JSON next to the book. Every step can be
run again without harm, so pausing is cancelling and resuming is running the
steps that are not done yet.

The knowledge base and the course are created through the application's own
HTTP API rather than its internals: that is the contract upstream keeps
stable, and it applies the same validation a learner's own request gets.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import re
import shutil
from typing import Any
from urllib.parse import quote
import uuid

import httpx

from deeptutor.coursebuilder import ahead
from deeptutor.coursebuilder.chapters import split_book
from deeptutor.coursebuilder.normalize import to_pdf
from deeptutor.coursebuilder.outline import (
    MAX_POINTS_PER_PART,
    chapter_parts,
    design_chapter,
    plan_courses,
)

logger = logging.getLogger(__name__)

STEPS = ("convert", "split", "index", "outline", "course", "lessons")
JOB_ID = r"^[0-9a-f]{12}$"
_INDEX_STALL_SECONDS = 900
# Chapters designed at once: each is one model call of its own.
_OUTLINE_CONCURRENCY = 4

_tasks: dict[str, asyncio.Task[None]] = {}
_paused: set[str] = set()


@dataclass(frozen=True)
class Api:
    """How a build reaches the application it runs inside."""

    base_url: str
    headers: dict[str, str] = field(default_factory=dict)


def jobs_root() -> Path:
    from deeptutor.services.path_service import get_path_service

    return get_path_service().get_user_root() / "course_builder"


def job_dir(job_id: str) -> Path:
    if not re.match(JOB_ID, job_id):
        raise ValueError("Invalid job id")
    return jobs_root() / job_id


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_job(name: str, filename: str, *, folder: bool = False) -> dict[str, Any]:
    """A build of one file, or, with ``folder``, of a folder whose files go under ``source/``."""
    suffix = Path(filename).suffix.lower()
    job = {
        "id": uuid.uuid4().hex[:12],
        "name": " ".join(name.split())[:120],
        "filename": filename,
        "source": "source" if folder else f"source{suffix}",
        "status": "running",
        "error": "",
        "created_at": _now(),
        "updated_at": _now(),
        "steps": {step: {"state": "pending", "current": 0, "total": 0} for step in STEPS},
        "kb_name": "",
        "courses": [],
        "chapters": [],
        "lessons": {"done": [], "failed": {}},
    }
    job_dir(job["id"]).mkdir(parents=True)
    save(job)
    return job


def save(job: dict[str, Any]) -> None:
    job["updated_at"] = _now()
    target = job_dir(job["id"]) / "job.json"
    draft = target.with_suffix(".tmp")
    draft.write_text(json.dumps(job, ensure_ascii=False, indent=1), encoding="utf-8")
    draft.replace(target)


def load(job_id: str) -> dict[str, Any] | None:
    try:
        return json.loads((job_dir(job_id) / "job.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def list_jobs() -> list[dict[str, Any]]:
    root = jobs_root()
    jobs = [load(path.name) for path in root.iterdir()] if root.is_dir() else []
    return sorted((job for job in jobs if job), key=lambda job: job["created_at"], reverse=True)


def is_running(job_id: str) -> bool:
    task = _tasks.get(job_id)
    return task is not None and not task.done()


def start(job_id: str, api: Api) -> None:
    """Run the build in the background, unless it already is running."""
    if not is_running(job_id):
        _paused.discard(job_id)
        _tasks[job_id] = asyncio.create_task(_run(job_id, api))


async def pause(job_id: str) -> None:
    task = _tasks.get(job_id)
    if task is None or task.done():
        return
    _paused.add(job_id)
    task.cancel()
    await asyncio.wait([task], timeout=15)


async def delete(job_id: str) -> None:
    """Forget a build. The course and the knowledge base it made are kept."""
    await pause(job_id)
    await asyncio.to_thread(shutil.rmtree, job_dir(job_id), True)


def retry(job: dict[str, Any]) -> None:
    """Before a resume: what failed gets another try."""
    for step in job["steps"].values():
        if step["state"] != "done":
            step["state"] = "pending"
    if job["lessons"]["failed"]:
        job["lessons"]["failed"] = {}
        job["steps"]["lessons"]["state"] = "pending"
    job["status"], job["error"] = "running", ""
    save(job)


async def _run(job_id: str, api: Api) -> None:
    job = load(job_id)
    if job is None:
        return
    folder = job_dir(job_id)
    job["status"], job["error"] = "running", ""
    save(job)
    try:
        async with httpx.AsyncClient(
            base_url=api.base_url, headers=api.headers, timeout=300, trust_env=False
        ) as client:
            await _step(job, "convert", _convert(job, folder))
            await _step(job, "split", _split(job, folder))
            # Indexing waits on the embedding model and the outline on the
            # chat model, so neither has to wait for the other.
            async with asyncio.TaskGroup() as group:
                group.create_task(_step(job, "index", _index(job, folder, client)))
                group.create_task(_step(job, "outline", _outline(job, folder)))
            await _step(job, "course", _course(job, client))
            await _step(job, "lessons", _lessons(job))
        job["status"] = "done"
    except asyncio.CancelledError:
        # Paused by the learner, or the server is stopping: a build still
        # marked running is picked up again the next time builds are listed.
        if job_id in _paused:
            job["status"] = "paused"
        raise
    except Exception as failure:
        if job_id in _paused:
            # A model call can answer a cancellation with an ordinary error.
            job["status"] = "paused"
        else:
            cause: BaseException = failure
            # Steps run inside task groups, and a chapter's design inside another.
            while isinstance(cause, BaseExceptionGroup):
                cause = cause.exceptions[0]
            logger.exception("Course build %s failed", job_id)
            job["status"], job["error"] = "failed", str(cause)[:500] or type(cause).__name__
    finally:
        if folder.is_dir():
            save(job)


async def _step(job: dict[str, Any], name: str, work: Any) -> None:
    step = job["steps"][name]
    if step["state"] == "done":
        work.close()
        return
    step["state"] = "running"
    save(job)
    try:
        await work
    except asyncio.CancelledError:
        step["state"] = "pending"
        raise
    except Exception:
        step["state"] = "pending" if job["id"] in _paused else "failed"
        raise
    step["state"] = "done"
    save(job)


async def _convert(job: dict[str, Any], folder: Path) -> None:
    await asyncio.to_thread(to_pdf, folder / job["source"], folder / "book.pdf")


async def _split(job: dict[str, Any], folder: Path) -> None:
    chapters = await asyncio.to_thread(
        split_book, folder / "book.pdf", folder / "chapters", book_title=job["name"]
    )
    job["chapters"] = [{**chapter.as_dict(), "designed": False, "module": None} for chapter in chapters]
    # Every later step reads the chapters; the whole book is only their source.
    (folder / "book.pdf").unlink(missing_ok=True)


def _detail(response: httpx.Response) -> str:
    try:
        return str(response.json().get("detail") or response.text)[:400]
    except ValueError:
        return response.text[:400]


async def _index(job: dict[str, Any], folder: Path, client: httpx.AsyncClient) -> None:
    """Put every chapter in a knowledge base of its own and wait until it can be searched."""
    step = job["steps"]["index"]
    if not job["kb_name"]:
        readable = re.sub(r"[^\w\- ]+", " ", job["name"]).strip()[:80]
        job["kb_name"] = f"{readable}-{job['id'][:6]}"
        save(job)
    url = f"/api/knowledge-bases/{quote(job['kb_name'], safe='')}"
    if (await client.get(url)).status_code == 404:
        files = [
            ("files", (chapter["file"], (folder / "chapters" / chapter["file"]).read_bytes(), "application/pdf"))
            for chapter in job["chapters"]
        ]
        created = await client.post(
            "/api/knowledge-bases", data={"name": job["kb_name"]}, files=files
        )
        if created.is_error:
            raise RuntimeError(f"Knowledge base could not be created: {_detail(created)}")
    seen, since = None, asyncio.get_running_loop().time()
    while True:
        found = await client.get(url)
        if found.is_error:
            raise RuntimeError(f"Knowledge base is unavailable: {_detail(found)}")
        base = found.json()
        if base.get("status") == "ready":
            return
        progress = base.get("progress") or {}
        if base.get("status") == "error":
            raise RuntimeError(f"Indexing failed: {progress.get('error') or progress.get('message') or ''}")
        # Indexing runs in the server process and does not outlive it: after a
        # restart the knowledge base would stay "processing" for ever.
        now = asyncio.get_running_loop().time()
        if progress != seen:
            seen, since = progress, now
        elif now - since > _INDEX_STALL_SECONDS:
            raise RuntimeError("Indexing stopped making progress. Delete the knowledge base and build again.")
        step["current"] = int(progress.get("progress_percent") or 0)
        step["total"] = 100
        save(job)
        await asyncio.sleep(3)


async def _outline(job: dict[str, Any], folder: Path) -> None:
    from deeptutor.services.llm.config import get_llm_config
    from deeptutor.services.settings.interface_settings import get_response_language

    config, language = get_llm_config(), get_response_language()
    step, chapters = job["steps"]["outline"], job["chapters"]
    step["total"] = len(chapters)
    step["current"] = sum(chapter["designed"] for chapter in chapters)
    save(job)
    limit = asyncio.Semaphore(_OUTLINE_CONCURRENCY)

    async def design(chapter: dict[str, Any]) -> None:
        async with limit:
            parts = await asyncio.to_thread(chapter_parts, folder / "chapters" / chapter["file"])
            chapter["module"] = await design_chapter(
                config,
                book=job["name"],
                title=chapter["title"],
                sections=chapter["sections"],
                parts=parts,
                language=language,
                max_points=MAX_POINTS_PER_PART,
            )
        chapter["designed"] = True
        step["current"] += 1
        save(job)

    # A chapter designed before a failure or a pause stays designed.
    async with asyncio.TaskGroup() as group:
        for chapter in chapters:
            if not chapter["designed"]:
                group.create_task(design(chapter))
    if not any(chapter["module"] for chapter in chapters):
        raise RuntimeError("No chapter of this book has anything to teach.")


async def _course(job: dict[str, Any], client: httpx.AsyncClient) -> None:
    """One course, or several when the material is longer than one course can hold."""
    from deeptutor.services.settings.interface_settings import get_response_language

    zh = get_response_language().startswith("zh")
    plan = plan_courses([chapter["module"] for chapter in job["chapters"] if chapter["module"]])
    step = job["steps"]["course"]
    step["total"] = len(plan)
    # The plan is the same on every run, so a retry creates only the courses still missing.
    for index in range(len(job["courses"]), len(plan)):
        name = job["name"] if len(plan) == 1 else f"{job['name'][:100]}（{index + 1}/{len(plan)}）"
        part = "" if len(plan) == 1 else (
            f"第 {index + 1} 部分（共 {len(plan)} 部分）" if zh else f" (part {index + 1} of {len(plan)})"
        )
        goal = (
            f"系统学完《{job['name']}》{part}：理解每一章的核心内容，并能在实际问题中运用。"
            if zh
            else f"Work through “{job['name']}”{part} chapter by chapter: understand each chapter's core ideas and apply them."
        )
        created = await client.post(
            "/api/mastery-paths/topics",
            json={
                "name": name,
                "goal": goal,
                "emoji": "📘",
                "sources": [{"kind": "knowledge_base", "source_id": job["kb_name"], "label": job["name"]}],
                "modules": plan[index],
            },
        )
        if created.is_error:
            raise RuntimeError(f"The course could not be created: {_detail(created)}")
        topic = created.json()
        job["courses"].append(
            {
                "path_id": topic["path_id"],
                "name": name,
                "points": [
                    point["id"]
                    for module in topic["map"]["modules"]
                    for point in module["knowledge_points"]
                ],
            }
        )
        step["current"] = len(job["courses"])
        save(job)


async def _lessons(job: dict[str, Any]) -> None:
    """Prepare the first lessons of every course; the rest are prepared as the learner goes."""
    step, lessons = job["steps"]["lessons"], job["lessons"]
    first = {course["path_id"]: course["points"][: ahead.AHEAD] for course in job["courses"]}
    step["total"] = sum(map(len, first.values()))
    step["current"] = len(lessons["done"]) + len(lessons["failed"])
    save(job)

    async def course(path_id: str, kp_ids: list[str]) -> None:
        todo = [kp for kp in kp_ids if kp not in lessons["done"] and kp not in lessons["failed"]]
        for kp_id, problem in (await ahead.prepare_many(path_id, todo)).items():
            # Preparation reports a cancelled model call as a lesson it could
            # not prepare; a pause is not that.
            if job["id"] in _paused:
                raise asyncio.CancelledError
            if problem:
                lessons["failed"][kp_id] = problem
            else:
                lessons["done"].append(kp_id)
            step["current"] += 1
        save(job)

    await asyncio.gather(*(course(path_id, kp_ids) for path_id, kp_ids in first.items()))
