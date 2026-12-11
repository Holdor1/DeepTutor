"""Design a course outline one chapter at a time.

The whole-book drafter sees only file names and a few retrieved passages, and
so writes knowledge points that each cover several things. Here the model
reads one chapter's own sections and text, and splits it into points that
are each one lesson. A long chapter is read whole, a part at a time,
and its pictures are read with it: a screenshot of code is as much the chapter
as the sentence above it.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
import json
import math
from pathlib import Path
from typing import Any

import pymupdf

# deeptutor.learning.topic_generation._MAX_OBJECTIVES_PER_MODULE
POINTS_PER_MODULE = 7
# deeptutor.learning.topic_generation.MAX_STORED_MODULES
MODULES_PER_COURSE = 400
# What one reading may list. A long chapter is read in parts, each with this much room.
MAX_POINTS_PER_PART = POINTS_PER_MODULE
_TEXT_BUDGET = 16_000
# Pictures one reading carries. Smaller files than this are icons, not figures.
_PICTURE_BUDGET = 10
_MIN_PICTURE_BYTES = 8_000
_PICTURE_TYPES = {"png": "image/png", "jpeg": "image/jpeg", "jpg": "image/jpeg", "webp": "image/webp"}
_TYPES = {"concept", "procedure", "design", "memory"}

_INSTRUCTION = """You design one chapter of a mastery course built from a book.
The user message is JSON: the book, the chapter title, its section titles, and the chapter's text. A long chapter comes one part per message: "part" says which part this is, and "listed" holds the knowledge points the earlier parts already gave.
Return one JSON object and nothing else:
{"skip": false, "name": "...", "objective": "...", "knowledge_points": [{"name": "...", "type": "concept"}]}

Rules:
- "skip": true only when the text teaches nothing, or nothing beyond "listed": a cover, copyright page, table of contents, dedication, acknowledgements, index, bibliography, or testimonials and advertising. A preface or introduction that explains ideas is teaching content.
- Each knowledge point is one lesson of about ten minutes: one idea, one procedure or one design choice the learner must master. What that lesson is made of (a parameter, a default value, a single command or option, an example) is taught inside it and is never a point of its own. Never join two unrelated ideas in one point.
- Cover everything this text teaches, in its order: every passage belongs to some point. Use only what this text contains, and never repeat a point in "listed".
- Pictures that follow the JSON are the chapter's own figures and screenshots, each labelled with its page; "[p.N]" in the text marks where page N starts. What only a picture shows (code, a diagram, a prompt) is part of the chapter: list what it teaches too.
- At most {max_points} knowledge points. A short text needs few.
- "name" of the chapter: its topic in at most 30 characters, without a chapter number.
- "name" of a point: a specific noun phrase of at most 40 characters, not a sentence.
- "objective": one sentence saying what the learner can do after the chapter.
- "type": "concept" (understand an idea), "procedure" (carry out steps), "design" (make and justify a choice) or "memory" (recall facts).
- Write names and the objective in {language}."""


@dataclass
class Part:
    """Consecutive pages of a chapter: as much as the model reads in one go."""

    text: str = ""
    # (page, bytes, MIME type), in page order.
    pictures: list[tuple[int, bytes, str]] = field(default_factory=list)


def chapter_parts(pdf: Path) -> list[Part]:
    """All of a chapter, text and pictures, in parts of even size."""
    book = pymupdf.open(pdf)
    pages: list[Part] = []
    for number, page in enumerate(book, start=1):
        pictures = []
        for xref in dict.fromkeys(item[0] for item in page.get_images(full=True)):
            found = book.extract_image(xref)
            mime = _PICTURE_TYPES.get(found["ext"])
            if mime and len(found["image"]) >= _MIN_PICTURE_BYTES:
                pictures.append((number, found["image"], mime))
        pages.append(Part(f"[p.{number}]\n{page.get_text().strip()}\n\n", pictures))
    book.close()
    left = sum(len(page.text) for page in pages)
    share = _even_share(left)
    parts = [Part()]
    for page in pages:
        part = parts[-1]
        if part.text and (
            len(part.text) + len(page.text) > share
            or len(part.pictures) + len(page.pictures) > _PICTURE_BUDGET
        ):
            part = Part()
            parts.append(part)
            # Pictures end a part early, so the rest is shared out again.
            share = _even_share(left)
        part.text += page.text
        part.pictures += page.pictures
        left -= len(page.text)
    return parts


def _even_share(length: int) -> int:
    """The text of one part when ``length`` characters go into as few parts as fit the budget."""
    return math.ceil(length / max(1, math.ceil(length / _TEXT_BUDGET)))


async def design_chapter(
    config: Any,
    *,
    book: str,
    title: str,
    sections: list[str],
    parts: list[Part],
    language: str,
    max_points: int,
) -> dict[str, Any] | None:
    """One chapter's module, or ``None`` when the chapter teaches nothing.

    Each part is told what the parts before it listed, so a point is listed once.
    """
    instruction = _INSTRUCTION.replace("{max_points}", str(max_points)).replace(
        "{language}", "Chinese" if language.startswith("zh") else "English"
    )
    module: dict[str, Any] | None = None
    for index, part in enumerate(parts):
        listed = [point["name"] for point in module["knowledge_points"]] if module else []
        payload = {
            "book": book,
            "chapter": title,
            "sections": sections[:80],
            "part": f"{index + 1}/{len(parts)}",
            "listed": listed,
            "text": part.text,
        }
        content: Any = json.dumps(payload, ensure_ascii=False)
        if part.pictures:
            content = [{"type": "text", "text": content}]
            for page, pixels, mime in part.pictures:
                content.append({"type": "text", "text": f"picture on p.{page}"})
                url = f"data:{mime};base64,{base64.b64encode(pixels).decode()}"
                content.append({"type": "image_url", "image_url": {"url": url}})
        found = await _design_part(config, instruction, content, title, max_points)
        if found and module:
            module["knowledge_points"] += [
                point for point in found["knowledge_points"] if point["name"] not in listed
            ]
        module = module or found
    return module


async def _design_part(
    config: Any, instruction: str, content: Any, title: str, max_points: int
) -> dict[str, Any] | None:
    from deeptutor.services.llm.factory import complete_with_config
    from deeptutor.utils.json_parser import parse_json_response

    for _ in range(2):
        response = await complete_with_config(
            config=config,
            prompt="",
            messages=[
                {"role": "system", "content": instruction},
                {"role": "user", "content": content},
            ],
            max_tokens=8192,
        )
        module = clean_module(parse_json_response(response, fallback=None), title, max_points)
        if module is not False:
            return module
    raise RuntimeError(f"The model returned no usable outline for chapter “{title}”.")


def clean_module(raw: Any, title: str, max_points: int) -> dict[str, Any] | None | bool:
    """The model's answer as a module, ``None`` for a skipped chapter, ``False`` when unusable."""
    if not isinstance(raw, dict):
        return False
    if raw.get("skip") is True:
        return None
    points: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw.get("knowledge_points") or []:
        name = " ".join(str(item.get("name") or "").split())[:200] if isinstance(item, dict) else ""
        if len(name) < 2 or name in seen:
            continue
        seen.add(name)
        kind = str(item.get("type") or "").strip().lower()
        points.append({"name": name, "type": kind if kind in _TYPES else "concept"})
    if not points:
        return False
    return {
        "name": " ".join(str(raw.get("name") or "").split())[:200] or title[:200],
        "objective": " ".join(str(raw.get("objective") or "").split())[:300],
        "knowledge_points": points[:max_points],
    }


def chapter_modules(module: dict[str, Any]) -> list[dict[str, Any]]:
    """One chapter as course modules: a chapter too long for one module becomes several."""
    points = module["knowledge_points"]
    parts = math.ceil(len(points) / POINTS_PER_MODULE)
    size = math.ceil(len(points) / parts)
    return [
        {
            "name": module["name"] if parts == 1 else f"{module['name'][:190]}（{part + 1}/{parts}）",
            "objective": module["objective"],
            "knowledge_points": points[part * size : (part + 1) * size],
        }
        for part in range(parts)
    ]


def plan_courses(modules: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """Chapters as one course, or as several of even size when one course cannot hold them.

    A course holds a limited number of modules. Merging chapters to fit would leave
    each with a fraction of its knowledge points, so a long book becomes
    several courses instead, and a chapter is never cut across two of them.
    """
    chapters = [chapter_modules(module) for module in modules]
    total = sum(map(len, chapters))
    target = math.ceil(total / math.ceil(total / MODULES_PER_COURSE)) if total else 0
    courses: list[list[dict[str, Any]]] = [[]]
    for parts in chapters:
        if courses[-1] and (
            len(courses[-1]) + len(parts) > MODULES_PER_COURSE or len(courses[-1]) >= target
        ):
            courses.append([])
        courses[-1].extend(parts)
    return courses
