"""Keep the next few lessons of a course prepared, a little ahead of the learner.

Preparing a lesson reads the original pages and takes minutes. Preparing a
whole course before it can be studied takes hours. A learner spends longer on
a knowledge point than its preparation takes, so it is enough to stay a few
points ahead of where they are: the course can be studied at once, and the
learner does not wait for a lesson they reach by following the path.

Preparation is the tutor's own (``prepare_lesson``), so a lesson prepared here
is the same lesson the tutor would have prepared in the turn itself.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

logger = logging.getLogger(__name__)

AHEAD = 4
CONCURRENCY = 4
# A point that could not be prepared is not tried again before this.
_RETRY_AFTER = 30 * 60
# Each round re-reads where the learner is; a few rounds always end.
_ROUNDS = 3

_tasks: dict[str, asyncio.Task[None]] = {}
_failed: dict[tuple[str, str], float] = {}
_semaphore: asyncio.Semaphore | None = None


def _limit() -> asyncio.Semaphore:
    """One limit for every course and build: the model is shared by all of them."""
    global _semaphore
    if _semaphore is None:
        _semaphore = asyncio.Semaphore(CONCURRENCY)
    return _semaphore


def upcoming(progress: Any, count: int = AHEAD) -> list[str]:
    """The first ``count`` points not yet mastered, in path order: where the learner goes next."""
    from deeptutor.learning.policy import is_mastered

    found: list[str] = []
    for module in progress.modules:
        for point in module.knowledge_points:
            if not is_mastered(progress, point):
                found.append(point.id)
                if len(found) == count:
                    return found
    return found


def _prepared(store: Any, progress: Any, kp_id: str, config: Any) -> bool:
    from deeptutor.learning.lesson_evidence import LessonUnavailable, cached_lesson

    try:
        return cached_lesson(store, progress, kp_id, config) is not None
    except LessonUnavailable:
        return False


async def prepare(path_id: str, kp_id: str) -> str:
    """Prepare one lesson. Returns "" when it is prepared, or why it is not."""
    from deeptutor.learning.lesson_evidence import LessonUnavailable, prepare_lesson
    from deeptutor.learning.storage import LearningStore
    from deeptutor.services.llm.config import get_llm_config
    from deeptutor.services.settings.interface_settings import get_response_language

    async with _limit():
        try:
            evidence = await prepare_lesson(
                LearningStore(), path_id, kp_id, get_llm_config(), language=get_response_language()
            )
        except LessonUnavailable as unavailable:
            return str(unavailable)[:300] or "The lesson could not be prepared."
    # A course without PDF pages has nothing to prepare; its tutor searches text instead.
    return "" if evidence else "This course has no original pages to prepare lessons from."


async def prepare_many(path_id: str, kp_ids: list[str]) -> dict[str, str]:
    """Prepare several lessons at once, within the shared limit."""
    results = await asyncio.gather(*(prepare(path_id, kp_id) for kp_id in kp_ids))
    return dict(zip(kp_ids, results))


def _due(path_id: str) -> list[str]:
    from deeptutor.learning.storage import LearningStore
    from deeptutor.services.llm.config import get_llm_config

    store = LearningStore()
    progress = store.load(path_id)
    if progress is None:
        return []
    config = get_llm_config()
    now = time.time()
    return [
        kp_id
        for kp_id in upcoming(progress)
        if now - _failed.get((path_id, kp_id), 0) > _RETRY_AFTER
        and not _prepared(store, progress, kp_id, config)
    ]


async def _keep_ahead(path_id: str) -> None:
    for _ in range(_ROUNDS):
        due = await asyncio.to_thread(_due, path_id)
        if not due:
            return
        for kp_id, problem in (await prepare_many(path_id, due)).items():
            if problem:
                logger.info("Lesson %s/%s not prepared ahead: %s", path_id, kp_id, problem)
                _failed[(path_id, kp_id)] = time.time()


def ensure(path_id: str) -> bool:
    """Start keeping ``path_id`` ahead, unless that is already under way. True when started."""
    task = _tasks.get(path_id)
    if task is not None and not task.done():
        return False
    _tasks[path_id] = asyncio.create_task(_keep_ahead(path_id))
    return True


def preparing(path_id: str) -> bool:
    task = _tasks.get(path_id)
    return task is not None and not task.done()
