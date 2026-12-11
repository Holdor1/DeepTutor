"""Upload one book or course folder; get courses with their outlines and first lessons prepared."""

from __future__ import annotations

import asyncio
from pathlib import Path as FilePath, PurePosixPath
from typing import Any

from fastapi import APIRouter, HTTPException, Path, Request
from starlette.datastructures import UploadFile

from deeptutor.coursebuilder import ahead
from deeptutor.coursebuilder import job as jobs
from deeptutor.coursebuilder.normalize import IMAGE_SUFFIXES, SUPPORTED_SUFFIXES

router = APIRouter()

JobId = Path(..., pattern=jobs.JOB_ID)
PathId = Path(..., pattern=r"^[A-Za-z0-9_-]{1,128}$")
# A course folder easily holds more pictures than a form's default thousand parts.
_MAX_FORM_PARTS = 20_000


def _api(request: Request) -> jobs.Api:
    """This server, at the address this request reached it on.

    The address is the socket's own, never the Host header: a build posts the
    book and the caller's credentials there.
    """
    host, port = request.scope["server"]
    host = f"[{host}]" if ":" in host else host
    headers = {
        name: request.headers[name] for name in ("authorization", "cookie") if name in request.headers
    }
    return jobs.Api(f"http://{host}:{port}", headers)


def _job(job_id: str) -> dict[str, Any]:
    job = jobs.load(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Course build not found")
    return job


def _relative(path: str) -> PurePosixPath | None:
    """A path inside the uploaded folder, or None for anything that could leave it."""
    parts = [part for part in path.replace("\\", "/").split("/") if part not in {"", "."}]
    if not parts or any(part == ".." or ":" in part or part.startswith(".") for part in parts):
        return None
    return PurePosixPath(*parts)


async def _write(upload: UploadFile, target: FilePath) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("wb") as out:
        while chunk := await upload.read(1024 * 1024):
            await asyncio.to_thread(out.write, chunk)


@router.post("/jobs")
async def create_job(request: Request) -> dict[str, Any]:
    """One book as ``file``; or a folder as ``files`` with each file's ``paths`` inside it."""
    form = await request.form(max_files=_MAX_FORM_PARTS, max_fields=_MAX_FORM_PARTS)
    uploads = [item for item in [*form.getlist("files"), *form.getlist("file")] if isinstance(item, UploadFile)]
    paths = [str(item) for item in form.getlist("paths")]
    name = str(form.get("name") or "").strip()
    if not uploads:
        raise HTTPException(status_code=422, detail="No file was uploaded.")
    unsupported = f"Unsupported format. Supported: {', '.join(SUPPORTED_SUFFIXES)}"

    if len(paths) != len(uploads) or not any(len(PurePosixPath(p.replace("\\", "/")).parts) > 1 for p in paths):
        upload = uploads[0]
        filename = FilePath(upload.filename or "").name
        if FilePath(filename).suffix.lower() not in SUPPORTED_SUFFIXES:
            raise HTTPException(status_code=415, detail=unsupported)
        job = jobs.new_job(name or FilePath(filename).stem, filename)
        await _write(upload, jobs.job_dir(job["id"]) / job["source"])
        jobs.start(job["id"], _api(request))
        return job

    kept = [
        (relative, upload)
        for relative, upload in ((_relative(path), upload) for path, upload in zip(paths, uploads))
        if relative is not None and relative.suffix.lower() in (*SUPPORTED_SUFFIXES, *IMAGE_SUFFIXES)
    ]
    if not any(relative.suffix.lower() in SUPPORTED_SUFFIXES for relative, _ in kept):
        raise HTTPException(status_code=415, detail=unsupported)
    # Every path starts with the folder the learner picked; the course is named after it.
    folder = kept[0][0].parts[0]
    job = jobs.new_job(name or folder, folder, folder=True)
    root = jobs.job_dir(job["id"]) / job["source"]
    for relative, upload in kept:
        inner = relative.relative_to(folder) if relative.parts[0] == folder and len(relative.parts) > 1 else relative
        await _write(upload, root.joinpath(*inner.parts))
    jobs.start(job["id"], _api(request))
    return job


@router.post("/ahead/{path_id}")
async def prepare_ahead(path_id: str = PathId) -> dict[str, Any]:
    """Keep the next lessons of a course prepared. Called as the learner studies it."""
    from deeptutor.learning.storage import LearningStore

    if await asyncio.to_thread(LearningStore().load, path_id) is None:
        raise HTTPException(status_code=404, detail="Course not found")
    ahead.ensure(path_id)
    return {"preparing": ahead.preparing(path_id)}


@router.get("/jobs")
async def list_jobs(request: Request) -> dict[str, Any]:
    found = jobs.list_jobs()
    for job in found:
        # A build the last server process left unfinished carries on here.
        if job["status"] == "running" and not jobs.is_running(job["id"]):
            jobs.start(job["id"], _api(request))
    return {"jobs": found}


@router.get("/jobs/{job_id}")
async def get_job(job_id: str = JobId) -> dict[str, Any]:
    return _job(job_id)


@router.post("/jobs/{job_id}/pause")
async def pause_job(job_id: str = JobId) -> dict[str, Any]:
    _job(job_id)
    await jobs.pause(job_id)
    return _job(job_id)


@router.post("/jobs/{job_id}/resume")
async def resume_job(request: Request, job_id: str = JobId) -> dict[str, Any]:
    job = _job(job_id)
    if not jobs.is_running(job_id):
        jobs.retry(job)
        jobs.start(job_id, _api(request))
    return job


@router.delete("/jobs/{job_id}")
async def delete_job(job_id: str = JobId) -> dict[str, Any]:
    _job(job_id)
    await jobs.delete(job_id)
    return {"deleted": job_id}
