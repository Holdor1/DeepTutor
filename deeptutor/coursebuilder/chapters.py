"""Split a book PDF into one PDF per chapter.

A mastery course teaches a chapter from that chapter's own pages, so the book
is cut where its chapters begin: at its bookmarks when it has them, at lines
that read like chapter headings when it does not, and into even page ranges
when it has neither.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
import math
from pathlib import Path
import re
from typing import Any

import pymupdf

from deeptutor.coursebuilder.normalize import PAGE_ALIGNED

# More chapters than this is a misread structure, not a book: neighbours are merged.
MAX_CHAPTERS = 100
# A book with no structure at all is cut into this many parts at most.
_RANGE_CHAPTERS = 20
_RANGE_PAGES = 20

_HEADING = re.compile(
    r"^\s*(第\s*[0-9一二三四五六七八九十百零〇两]+\s*[章篇部讲课]|chapter\s+[0-9ivxlc]+|part\s+[0-9ivxlc]+)"
    r"(?![0-9a-z])[^\n]{0,40}$",
    re.IGNORECASE,
)
# "第三章 设计原则 ……… 47" is a line of the contents page, not the chapter itself.
_CONTENTS_LINE = re.compile(r"([.…·]{2,}|\s)\s*\d+\s*$")


@dataclass
class Chapter:
    title: str
    file: str
    first_page: int
    last_page: int
    sections: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def split_book(pdf_path: Path, out_dir: Path, *, book_title: str) -> list[Chapter]:
    """Write one PDF per chapter into ``out_dir`` and describe each of them."""
    book = pymupdf.open(pdf_path)
    if not any(page.get_text().strip() for page in book):
        # Pictures of pages: nothing to search, and nothing to design an outline from.
        raise ValueError("This book has no text, only scanned pages. Run OCR on it first.")
    aligned = int((book.metadata or {}).get("keywords") == PAGE_ALIGNED)
    toc = book.get_toc()
    starts = _bookmark_starts(toc) or _heading_starts(book) or _range_starts(book, book_title)
    starts = _merge(starts)
    out_dir.mkdir(parents=True, exist_ok=True)
    chapters: list[Chapter] = []
    for index, (title, first, sections) in enumerate(starts):
        # A chapter often ends partway down the page the next one starts on,
        # so that boundary page belongs to both. A folder's documents each
        # start on a fresh page and share none.
        last = starts[index + 1][1] - aligned if index + 1 < len(starts) else book.page_count
        last = max(first, last)
        part = pymupdf.open()
        part.insert_pdf(book, from_page=first - 1, to_page=last - 1)
        inner = [
            [level, name, page - first + 1]
            for level, name, page in (entry[:3] for entry in toc)
            # The page shared with the next chapter carries that chapter's bookmark.
            if first <= page < max(last + aligned, first + 1) or (page == last == book.page_count)
        ]
        if inner:
            shallowest = min(level for level, _, _ in inner)
            depth = 0
            for entry in inner:
                depth = entry[0] = min(entry[0] - shallowest + 1, depth + 1)
            part.set_toc(inner)
        # Keep the book's page numbers, so "page 47" still means page 47.
        part.set_page_labels([{"startpage": 0, "prefix": "", "style": "D", "firstpagenum": first}])
        safe = re.sub(r'[\\/:*?"<>|\s]+', " ", title).strip()[:60] or "chapter"
        name = f"{index + 1:02d}-{safe}.pdf"
        part.save(out_dir / name, garbage=3, deflate=True)
        part.close()
        chapters.append(Chapter(title, name, first, last, sections))
    # Windows cannot delete a file that is still open, and the caller deletes the book.
    book.close()
    return chapters


Start = tuple[str, int, list[str]]  # title, 1-based first page, section titles


def _bookmark_starts(toc: list[list[Any]]) -> list[Start]:
    """Chapters from bookmarks: the shallowest level that actually divides the book."""
    if not toc:
        return []
    deepest = max(entry[0] for entry in toc)
    level = 1
    # One or two top-level bookmarks are a cover and the book itself, not chapters.
    while level < deepest and sum(entry[0] == level for entry in toc) < 3:
        level += 1
    starts: list[Start] = []
    for entry_level, title, page, *_ in toc:
        title = " ".join(str(title).split())
        if entry_level == level and title:
            starts.append((title, max(1, page), []))
        elif entry_level > level and starts and title:
            starts[-1][2].append(title)
    return starts if len(starts) >= 2 else []


def _heading_starts(book: Any) -> list[Start]:
    """Chapters from lines that read like "第三章 …" or "Chapter 3 …"."""
    starts: list[Start] = []
    seen: set[str] = set()
    for number, page in enumerate(book, start=1):
        for line in page.get_text().splitlines():
            line = " ".join(line.split())
            match = _HEADING.match(line)
            if not match or _CONTENTS_LINE.search(line[match.end(1) :]):
                continue
            # A running header repeats the chapter on every page: the first one is the start.
            key = re.sub(r"\s+", "", match.group(1)).lower()
            if key not in seen:
                seen.add(key)
                starts.append((line, number, []))
    return starts if len(starts) >= 2 else []


def _range_starts(book: Any, book_title: str) -> list[Start]:
    """No structure to be found: even page ranges."""
    pages = book.page_count
    if pages <= _RANGE_PAGES:
        return [(book_title, 1, [])]
    size = math.ceil(pages / min(_RANGE_CHAPTERS, math.ceil(pages / _RANGE_PAGES)))
    return [
        (f"{book_title} · p{first}-{min(first + size - 1, pages)}", first, [])
        for first in range(1, pages + 1, size)
    ]


def _merge(starts: list[Start]) -> list[Start]:
    """Implausibly many chapters: neighbours share a file."""
    if len(starts) <= MAX_CHAPTERS:
        return starts
    size = math.ceil(len(starts) / MAX_CHAPTERS)
    merged: list[Start] = []
    for index in range(0, len(starts), size):
        group = starts[index : index + size]
        sections = [title for name, _, inner in group for title in (name, *inner)]
        title = group[0][0] if len(group) == 1 else f"{group[0][0]} — {group[-1][0]}"
        merged.append((title, group[0][1], sections))
    return merged
