"""A course build runs every step, and carries on from where it stopped."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx
import pymupdf
import pytest

from deeptutor.coursebuilder import ahead
from deeptutor.coursebuilder import job as jobs
from deeptutor.coursebuilder import outline


class _App:
    """The parts of the application a build talks to."""

    def __init__(self) -> None:
        self.kb_files: list[str] = []
        self.topics: list[dict[str, Any]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/api/knowledge-bases" and request.method == "POST":
            body = request.content.decode("utf-8", errors="replace")
            self.kb_files = [line.split('filename="')[1].split('"')[0] for line in body.splitlines() if 'filename="' in line]
            return httpx.Response(200, json={"name": "kb"})
        if path.startswith("/api/knowledge-bases/"):
            if not self.kb_files:
                return httpx.Response(404, json={"detail": "not found"})
            return httpx.Response(200, json={"status": "ready", "progress": None})
        if path == "/api/mastery-paths/topics":
            topic = json.loads(request.content)
            self.topics.append(topic)
            number = len(self.topics)
            modules = [
                {
                    "knowledge_points": [
                        {"id": f"t{number}_kp{m}_{k}", "name": point["name"]}
                        for k, point in enumerate(module["knowledge_points"])
                    ]
                }
                for m, module in enumerate(topic["modules"])
            ]
            return httpx.Response(200, json={"path_id": f"topic_{number}", "map": {"modules": modules}})
        return httpx.Response(500)


@pytest.fixture
def build(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    app = _App()
    designed: list[str] = []
    prepared: list[str] = []

    async def design_chapter(config: Any, *, title: str, **_: Any) -> dict[str, Any] | None:
        designed.append(title)
        if title.startswith("目录"):
            return None
        return {"name": title, "objective": "会用", "knowledge_points": [{"name": f"{title}要点", "type": "concept"}]}

    async def prepare_lesson(store: Any, path_id: str, kp_id: str, config: Any, **_: Any) -> dict[str, Any]:
        prepared.append(kp_id)
        return {"pages": [1]}

    client = httpx.AsyncClient
    # Each test runs its own event loop; the shared limit belongs to one loop.
    monkeypatch.setattr(ahead, "_semaphore", None)
    monkeypatch.setattr(jobs, "jobs_root", lambda: tmp_path / "builds")
    monkeypatch.setattr(jobs, "design_chapter", design_chapter)
    monkeypatch.setattr(
        jobs.httpx, "AsyncClient", lambda **options: client(transport=httpx.MockTransport(app), base_url=options["base_url"])
    )
    monkeypatch.setattr("deeptutor.learning.lesson_evidence.prepare_lesson", prepare_lesson)
    monkeypatch.setattr("deeptutor.learning.storage.LearningStore", lambda: object())
    monkeypatch.setattr("deeptutor.services.llm.config.get_llm_config", lambda: object())
    monkeypatch.setattr(
        "deeptutor.services.settings.interface_settings.get_response_language", lambda default="en": "zh"
    )

    job = jobs.new_job("测试书", "book.pdf")
    book = pymupdf.open()
    for text in ("目录", "一", "二"):
        book.new_page().insert_text((72, 72), text, fontname="china-s")
    book.set_toc([[1, "目录", 1], [1, "第一章", 2], [1, "第二章", 3]])
    book.save(jobs.job_dir(job["id"]) / job["source"])

    async def run() -> dict[str, Any]:
        jobs.start(job["id"], jobs.Api("http://app"))
        await asyncio.wait([jobs._tasks[job["id"]]])
        return jobs.load(job["id"])

    return job, app, designed, prepared, run, monkeypatch


@pytest.mark.asyncio
async def test_a_book_becomes_a_course_with_prepared_lessons(build) -> None:
    job, app, designed, prepared, run, _ = build
    done = await run()

    assert done["status"] == "done", done["error"]
    assert {step["state"] for step in done["steps"].values()} == {"done"}
    assert app.kb_files == ["01-目录.pdf", "02-第一章.pdf", "03-第二章.pdf"]
    assert done["kb_name"] == f"测试书-{job['id'][:6]}"
    [topic] = app.topics
    assert topic["name"] == "测试书"
    assert topic["sources"] == [{"kind": "knowledge_base", "source_id": done["kb_name"], "label": "测试书"}]
    assert [module["name"] for module in topic["modules"]] == ["第一章", "第二章"], "the contents page is no module"
    assert done["courses"] == [{"path_id": "topic_1", "name": "测试书", "points": ["t1_kp0_0", "t1_kp1_0"]}]
    assert sorted(prepared) == ["t1_kp0_0", "t1_kp1_0"]
    assert sorted(done["lessons"]["done"]) == sorted(prepared)


@pytest.mark.asyncio
async def test_a_failed_build_resumes_without_redoing_finished_work(build) -> None:
    job, app, designed, prepared, run, monkeypatch = build
    working = jobs.design_chapter

    async def failing(config: Any, *, title: str, **rest: Any) -> Any:
        if title == "第二章":
            raise RuntimeError("model is down")
        return await working(config, title=title, **rest)

    monkeypatch.setattr(jobs, "design_chapter", failing)
    failed = await run()
    assert failed["status"] == "failed"
    assert failed["error"] == "model is down"
    assert failed["steps"]["outline"]["state"] == "failed"
    assert app.topics == []

    monkeypatch.setattr(jobs, "design_chapter", working)
    jobs.retry(failed)
    done = await run()
    assert done["status"] == "done", done["error"]
    assert sorted(designed) == sorted({"目录", "第一章", "第二章"}), "no chapter is designed twice"
    assert len(app.kb_files) == 3


@pytest.mark.asyncio
async def test_a_lesson_that_cannot_be_prepared_does_not_stop_the_rest(build) -> None:
    from deeptutor.learning.lesson_evidence import LessonUnavailable

    job, app, designed, prepared, run, monkeypatch = build

    async def prepare_lesson(store: Any, path_id: str, kp_id: str, config: Any, **_: Any) -> dict[str, Any]:
        if kp_id == "t1_kp0_0":
            raise LessonUnavailable("no pages found")
        prepared.append(kp_id)
        return {"pages": [1]}

    monkeypatch.setattr("deeptutor.learning.lesson_evidence.prepare_lesson", prepare_lesson)
    done = await run()
    assert done["status"] == "done"
    assert done["lessons"]["failed"] == {"t1_kp0_0": "no pages found"}
    assert done["lessons"]["done"] == ["t1_kp1_0"]


@pytest.mark.asyncio
async def test_a_long_book_becomes_several_courses_with_their_first_lessons_prepared(build, monkeypatch) -> None:
    job, app, designed, prepared, run, _ = build
    monkeypatch.setattr(outline, "MODULES_PER_COURSE", 20)

    async def design_chapter(config: Any, *, title: str, **_: Any) -> dict[str, Any] | None:
        designed.append(title)
        points = [{"name": f"{title}-{n}", "type": "concept"} for n in range(7)]
        return {"name": title, "objective": "o", "knowledge_points": points}

    monkeypatch.setattr(jobs, "design_chapter", design_chapter)
    book = pymupdf.open()
    for number in range(25):
        book.new_page().insert_text((72, 72), f"chapter {number}")
    book.set_toc([[1, f"第{n + 1}章", n + 1] for n in range(25)])
    book.save(jobs.job_dir(job["id"]) / job["source"])

    done = await run()
    assert done["status"] == "done", done["error"]
    assert [course["name"] for course in done["courses"]] == ["测试书（1/2）", "测试书（2/2）"]
    assert [len(topic["modules"]) for topic in app.topics] == [13, 12]
    assert "第 1 部分（共 2 部分）" in app.topics[0]["goal"]
    assert sorted(prepared) == sorted(
        [f"t1_kp0_{n}" for n in range(4)] + [f"t2_kp0_{n}" for n in range(4)]
    ), "only the first lessons of each course are prepared during the build"


@pytest.mark.asyncio
async def test_pausing_stops_the_build_and_resuming_finishes_it(build) -> None:
    job, app, designed, prepared, run, monkeypatch = build
    reached, release = asyncio.Event(), asyncio.Event()
    working = jobs.design_chapter

    async def waiting(config: Any, *, title: str, **rest: Any) -> Any:
        reached.set()
        await release.wait()
        return await working(config, title=title, **rest)

    monkeypatch.setattr(jobs, "design_chapter", waiting)
    jobs.start(job["id"], jobs.Api("http://app"))
    await reached.wait()
    await jobs.pause(job["id"])
    paused = jobs.load(job["id"])
    assert paused["status"] == "paused"
    assert paused["steps"]["outline"]["state"] == "pending"

    release.set()
    jobs.retry(paused)
    assert (await run())["status"] == "done"


@pytest.mark.asyncio
async def test_a_pause_the_model_call_swallows_still_pauses(build) -> None:
    from deeptutor.learning.lesson_evidence import LessonUnavailable

    job, app, designed, prepared, run, monkeypatch = build
    reached = asyncio.Event()

    async def prepare_lesson(store: Any, path_id: str, kp_id: str, config: Any, **_: Any) -> dict[str, Any]:
        reached.set()
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            raise LessonUnavailable("The configured model could not complete source preparation.") from None
        return {}

    monkeypatch.setattr("deeptutor.learning.lesson_evidence.prepare_lesson", prepare_lesson)
    jobs.start(job["id"], jobs.Api("http://app"))
    await reached.wait()
    await jobs.pause(job["id"])
    paused = jobs.load(job["id"])
    assert paused["status"] == "paused"
    assert paused["steps"]["lessons"]["state"] == "pending"
    assert paused["lessons"]["failed"] == {}, "a pause is not a lesson that failed"


def test_a_model_answer_becomes_a_module() -> None:
    raw = {
        "name": " 设计原则 ",
        "objective": "能判断",
        "knowledge_points": [
            {"name": "单一职责原则", "type": "CONCEPT"},
            {"name": "单一职责原则", "type": "concept"},
            {"name": "开闭原则", "type": "unknown"},
            {"name": "", "type": "concept"},
        ],
    }
    assert outline.clean_module(raw, "第三章", 7) == {
        "name": "设计原则",
        "objective": "能判断",
        "knowledge_points": [
            {"name": "单一职责原则", "type": "concept"},
            {"name": "开闭原则", "type": "concept"},
        ],
    }
    assert outline.clean_module({"skip": True}, "封面", 7) is None
    assert outline.clean_module({"knowledge_points": []}, "第三章", 7) is False
    assert outline.clean_module("not json", "第三章", 7) is False


def test_a_long_chapter_becomes_several_modules() -> None:
    points = [{"name": f"要点{n}", "type": "concept"} for n in range(10)]
    modules = outline.chapter_modules({"name": "大章", "objective": "o", "knowledge_points": points})
    assert [(m["name"], len(m["knowledge_points"])) for m in modules] == [("大章（1/2）", 5), ("大章（2/2）", 5)]


def test_courses_are_even_and_never_cut_a_chapter(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(outline, "MODULES_PER_COURSE", 20)

    def chapter(name: str, size: int) -> dict[str, Any]:
        return {"name": name, "objective": "o", "knowledge_points": [{"name": f"{name}{n}", "type": "concept"} for n in range(size)]}

    seventy = outline.plan_courses([chapter(f"c{n}", 3) for n in range(70)])
    assert [len(course) for course in seventy] == [18, 18, 18, 16]
    assert len(outline.plan_courses([chapter("only", 3)])) == 1

    # Two-module chapters stay whole even where an even split would cut one.
    mixed = outline.plan_courses([chapter(f"c{n}", 10) for n in range(11)])
    assert [len(course) for course in mixed] == [12, 10]
    for course in mixed:
        assert all(module["name"].endswith("（1/2）") for module in course[::2])


def test_seventy_chapters_fit_one_course() -> None:
    chapters = [
        {"name": f"c{n}", "objective": "o", "knowledge_points": [{"name": f"c{n}p", "type": "concept"}]}
        for n in range(70)
    ]
    assert [len(course) for course in outline.plan_courses(chapters)] == [70]


def test_a_long_chapter_is_read_whole_in_parts(tmp_path: Path) -> None:
    book = pymupdf.open()
    for number in range(40):
        page = book.new_page()
        page.insert_textbox(page.rect + (40, 40, -40, -40), f"PAGE{number} " + "word " * 600, fontsize=8)
    book.save(tmp_path / "chapter.pdf")
    parts = outline.chapter_parts(tmp_path / "chapter.pdf")
    assert len(parts) > 1 and all(len(part.text) <= 16_000 for part in parts)
    read = "".join(part.text for part in parts)
    assert all(f"[p.{number + 1}]" in read and f"PAGE{number} " in read for number in range(40))
    assert read.count("word") == 40 * 600


def test_a_short_chapter_is_read_in_one_go(tmp_path: Path) -> None:
    book = pymupdf.open()
    for number in range(5):
        book.new_page().insert_text((72, 72), f"page {number}")
    book.save(tmp_path / "chapter.pdf")
    assert len(outline.chapter_parts(tmp_path / "chapter.pdf")) == 1


def test_a_chapter_of_pictures_is_read_a_few_pictures_at_a_time(tmp_path: Path) -> None:
    import random

    book = pymupdf.open()
    for number in range(25):
        page = book.new_page()
        page.insert_text((72, 72), f"step {number}")
        noise = pymupdf.Pixmap(pymupdf.csRGB, 120, 120, random.Random(number).randbytes(120 * 120 * 3), False)
        page.insert_image(pymupdf.Rect(72, 100, 300, 328), pixmap=noise)
    page = book.new_page()
    page.insert_image(pymupdf.Rect(72, 100, 80, 108), pixmap=pymupdf.Pixmap(pymupdf.csRGB, 4, 4, bytes(48), False))
    book.save(tmp_path / "chapter.pdf")
    parts = outline.chapter_parts(tmp_path / "chapter.pdf")
    assert [len(part.pictures) for part in parts] == [10, 10, 5], "an icon is not a figure"
    assert [page for part in parts for page, _, _ in part.pictures] == list(range(1, 26))
    assert all(mime == "image/png" for part in parts for _, _, mime in part.pictures)


@pytest.mark.asyncio
async def test_each_part_is_told_what_was_listed_and_points_are_kept_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    answers = iter(
        [
            {"name": "设计原则", "objective": "o", "knowledge_points": [{"name": "单一职责原则"}]},
            {"skip": True},
            {"name": "x", "knowledge_points": [{"name": "单一职责原则"}, {"name": "开闭原则"}]},
        ]
    )
    seen: list[list[str]] = []
    sent: list[list[dict[str, Any]]] = []

    async def complete_with_config(*, messages: list[dict[str, Any]], **_: Any) -> str:
        content = messages[1]["content"]
        text = content if isinstance(content, str) else content[0]["text"]
        seen.append(json.loads(text)["listed"])
        sent.append([] if isinstance(content, str) else [item for item in content[1:]])
        return json.dumps(next(answers), ensure_ascii=False)

    monkeypatch.setattr("deeptutor.services.llm.factory.complete_with_config", complete_with_config)
    module = await outline.design_chapter(
        None, book="b", title="第三章", sections=[],
        parts=[outline.Part("a"), outline.Part("b", [(7, b"PIXELS", "image/png")]), outline.Part("c")],
        language="zh", max_points=14,
    )
    assert sent[0] == [] and sent[2] == []
    assert sent[1] == [
        {"type": "text", "text": "picture on p.7"},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,UElYRUxT"}},
    ]
    assert seen == [[], ["单一职责原则"], ["单一职责原则"]]
    assert module is not None and module["name"] == "设计原则"
    assert [point["name"] for point in module["knowledge_points"]] == ["单一职责原则", "开闭原则"]


def test_the_points_ahead_are_the_first_not_yet_mastered(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    mastered = {"a1", "b1"}
    monkeypatch.setattr("deeptutor.learning.policy.is_mastered", lambda progress, point: point.id in mastered)
    module = lambda *ids: SimpleNamespace(knowledge_points=[SimpleNamespace(id=i) for i in ids])  # noqa: E731
    progress = SimpleNamespace(modules=[module("a1", "a2"), module("b1", "b2", "b3"), module("c1")])
    assert ahead.upcoming(progress, 3) == ["a2", "b2", "b3"]
    assert ahead.upcoming(progress, 9) == ["a2", "b2", "b3", "c1"]


@pytest.mark.asyncio
async def test_keeping_ahead_prepares_what_is_due_once_and_backs_off_failures(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ahead, "_semaphore", None)
    monkeypatch.setattr(ahead, "_failed", {})
    prepared: list[str] = []
    ready: set[str] = set()

    def due(path_id: str) -> list[str]:
        return [kp for kp in ("k1", "k2", "k3") if kp not in ready and (path_id, kp) not in ahead._failed]

    async def prepare(path_id: str, kp_id: str) -> str:
        prepared.append(kp_id)
        if kp_id == "k3":
            return "no pages"
        ready.add(kp_id)
        return ""

    monkeypatch.setattr(ahead, "_due", due)
    monkeypatch.setattr(ahead, "prepare", prepare)
    assert ahead.ensure("topic_9") is True
    assert ahead.ensure("topic_9") is False, "a course already being kept ahead is not started twice"
    await ahead._tasks["topic_9"]
    assert sorted(prepared) == ["k1", "k2", "k3"], "a failed point is not retried at once"
    assert ("topic_9", "k3") in ahead._failed
