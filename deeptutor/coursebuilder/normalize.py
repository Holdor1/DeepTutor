"""Turn one book file, or a folder of course files, into a PDF with a table of contents.

Lessons are prepared from rendered pages, so every format ends up as pages:
the course then works the same way whatever the learner uploaded.
"""

from __future__ import annotations

import html
from pathlib import Path
import re
import shutil
import tempfile
from typing import Any
from urllib.parse import unquote

import pymupdf

SUPPORTED_SUFFIXES = (".pdf", ".md", ".markdown", ".txt", ".epub", ".docx")
# Pictures a course folder's documents may show; everything else in a folder is left out.
IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")
# Instructions for coding agents, not course content.
_AGENT_FILES = {"agents.md", "claude.md", "gemini.md", "copilot-instructions.md"}
_SKIPPED_DIRS = {"node_modules", "__pycache__", "venv"}
# Recorded in a folder's PDF: every document starts on a page of its own.
PAGE_ALIGNED = "coursebuilder:page-aligned"

Toc = list[list[Any]]  # [level, title, 1-based page]

_PAGE = pymupdf.paper_rect("a4")
_MARGINS = (54, 54, -54, -54)
# The largest picture a page can hold. MuPDF drops everything after a picture
# taller than the page, so every picture is given a size that fits.
_FIT_WIDTH = _PAGE.width - 108
_FIT_HEIGHT = 680
_IMG = re.compile(r'(<img\b[^>]*?\bsrc=")([^"]+)("[^>]*?)(\s*/?>)', re.IGNORECASE)
_VIDEO_TAG = re.compile(r"<video\b[^>]*?(?:/>|>.*?</video>)", re.IGNORECASE | re.DOTALL)
_VIDEO_LINK = re.compile(
    r"!?\[([^\]]*)\]\(<?([^)>\s]+\.(?:mp4|m4v|mov|webm|mkv|avi))>?(?:\s[^)]*)?\)", re.IGNORECASE
)
_CSS = """
body { font-family: sans-serif; font-size: 11pt; line-height: 1.55; }
h1 { font-size: 19pt; } h2 { font-size: 15pt; } h3 { font-size: 13pt; }
pre, code { font-family: monospace; font-size: 9pt; }
td, th { border: 1px solid #999; padding: 3px; }
"""


def to_pdf(source: Path, target: Path) -> None:
    """Write ``source``, a file or a folder of course files, as a PDF at ``target``."""
    if source.is_dir():
        _folder_to_pdf(source, target)
        return
    suffix = source.suffix.lower()
    if suffix == ".pdf":
        shutil.copyfile(source, target)
    elif suffix in {".md", ".markdown"}:
        from markdown_it import MarkdownIt

        body = MarkdownIt("commonmark").enable("table").render(_without_video(_read_text(source)))
        _html_to_pdf(body, target, source.parent)
    elif suffix == ".docx":
        with tempfile.TemporaryDirectory() as images:
            _html_to_pdf(_docx_html(source, Path(images)), target, Path(images))
    elif suffix == ".txt":
        # MuPDF reads text as UTF-8; a GBK novel would come out as noise.
        with tempfile.TemporaryDirectory() as folder:
            utf8 = Path(folder) / "book.txt"
            utf8.write_text(_read_text(source), encoding="utf-8")
            _reflow_to_pdf(utf8, target)
    elif suffix == ".epub":
        _reflow_to_pdf(source, target)
    else:
        raise ValueError(f"Unsupported book format: {suffix or source.name}")


def _read_text(path: Path) -> str:
    data = path.read_bytes()
    for encoding in ("utf-8-sig", "gb18030"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _reflow_to_pdf(source: Path, target: Path) -> None:
    """EPUB and plain text: MuPDF lays them out itself."""
    book = pymupdf.open(source)
    pdf = pymupdf.open("pdf", book.convert_to_pdf())
    # The conversion keeps the pages but drops the bookmarks.
    _set_toc(pdf, book.get_toc())
    pdf.save(target, garbage=3, deflate=True)


def _without_video(text: str) -> str:
    """A page cannot play a video: say where one was, so the text around it still reads."""
    text = _VIDEO_TAG.sub("", text)
    return _VIDEO_LINK.sub(lambda m: f"{m.group(1).strip() or 'video'}（视频未收录）", text)


def _image_size(path: Path) -> tuple[int, int]:
    pixmap = pymupdf.Pixmap(str(path))
    return pixmap.width, pixmap.height


def _fit_images(body: str, assets: Path) -> str:
    """Give every local picture a size that fits on one page."""

    def fit(match: re.Match[str]) -> str:
        start, src, attributes, end = match.groups()
        if src.startswith(("http:", "https:", "data:")) or re.search(r"\b(width|height)=", attributes):
            return match.group(0)
        name = unquote(html.unescape(src))
        try:
            width, height = _image_size((assets / name).resolve())
        except Exception:
            return match.group(0)
        scale = min(1.0, _FIT_WIDTH / width, _FIT_HEIGHT / height)
        size = f' width="{max(1, int(width * scale))}" height="{max(1, int(height * scale))}"'
        return f"{start}{html.escape(name, quote=True)}{attributes}{size}{end}"

    return _IMG.sub(fit, body)


def _html_to_pdf(body: str, target: Path, assets: Path) -> None:
    """Lay HTML out as pages, with every heading as a bookmark."""
    body = _fit_images(body, assets)
    story = pymupdf.Story(html=body, user_css=_CSS, archive=pymupdf.Archive(str(assets)))
    toc: Toc = []

    def record(position: Any) -> None:
        if position.heading and position.open_close & 1 and position.text.strip():
            toc.append([position.heading, position.text.strip(), position.page_num])

    # Uncompressed, the pictures of one lesson take ten times their own size.
    writer = pymupdf.DocumentWriter(str(target), "compress")
    more, page = 1, 0
    while more:
        page += 1
        device = writer.begin_page(_PAGE)
        more, _ = story.place(_PAGE + _MARGINS)
        story.element_positions(record, {"page_num": page})
        story.draw(device)
        writer.end_page()
    writer.close()
    if toc:
        pdf = pymupdf.open(target)
        _set_toc(pdf, toc)
        pdf.saveIncr()


def _natural(path: Path) -> list[Any]:
    """"lesson 10" after "lesson 9"."""
    return [int(part) if part.isdigit() else part.casefold() for part in re.split(r"(\d+)", path.as_posix())]


def course_documents(root: Path) -> list[Path]:
    """The documents of a course folder, in reading order: the folder's own files first."""
    documents = [
        path
        for path in root.rglob("*")
        if path.is_file()
        and path.suffix.lower() in SUPPORTED_SUFFIXES
        and path.name.lower() not in _AGENT_FILES
        and not any(
            part.startswith(".") or part.lower() in _SKIPPED_DIRS
            for part in path.relative_to(root).parts
        )
    ]
    return sorted(documents, key=lambda path: (len(path.relative_to(root).parts) > 1, _natural(path.relative_to(root))))


def document_title(path: Path, root: Path) -> str:
    """A lesson kept as ``05-tools/README.md`` is called after its folder."""
    if path.stem.lower() in {"readme", "index"} and path.parent != root:
        return path.parent.name
    return path.stem


def _folder_to_pdf(root: Path, target: Path) -> None:
    """Every document becomes a chapter, on pages of its own, in reading order."""
    documents = course_documents(root)
    if not documents:
        raise ValueError(f"No supported document in this folder. Supported: {', '.join(SUPPORTED_SUFFIXES)}")
    book = pymupdf.open()
    toc: Toc = []
    with tempfile.TemporaryDirectory() as folder:
        for index, document in enumerate(documents):
            part_path = Path(folder) / f"{index:04d}.pdf"
            to_pdf(document, part_path)
            part = pymupdf.open(part_path)
            first = book.page_count + 1
            toc.append([1, document_title(document, root), first])
            toc.extend([level + 1, title, page + first - 1] for level, title, page, *_ in part.get_toc())
            book.insert_pdf(part)
            part.close()
    _set_toc(book, toc)
    book.set_metadata({**book.metadata, "keywords": PAGE_ALIGNED})
    book.save(target, garbage=3, deflate=True)
    book.close()


def _set_toc(pdf: Any, toc: Toc) -> None:
    """Bookmarks must start at level 1, deepen one level at a time and name real pages."""
    clean: Toc = []
    depth = 0
    for level, title, page, *_ in toc:
        title = " ".join(str(title).split())
        if not title:
            continue
        depth = min(int(level), depth + 1)
        clean.append([depth, title, min(max(int(page), 1), pdf.page_count)])
    if clean:
        pdf.set_toc(clean)


def _docx_html(source: Path, images: Path) -> str:
    """A Word file as HTML: headings, text, formulas, tables and pictures, in order.

    MuPDF can open a Word file directly, but it drops every picture.
    """
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    from deeptutor.utils.document_images import render_docx_text

    document = Document(str(source))
    parts: list[str] = []
    for block in document.iter_inner_content():
        if isinstance(block, Table):
            rows = (
                "".join(f"<td>{html.escape(cell.text)}</td>" for cell in row.cells)
                for row in block.rows
            )
            parts.append("<table>" + "".join(f"<tr>{row}</tr>" for row in rows) + "</table>")
            continue
        if not isinstance(block, Paragraph):
            continue
        text = html.escape(render_docx_text(block._p).strip()).replace("\n", "<br>")
        style = (block.style.name or "") if block.style is not None else ""
        level = next((int(ch) for ch in style[-1:] if ch.isdigit()), 0)
        heading = level if style.lower().startswith(("heading", "标题")) else 0
        if style.lower() == "title":
            heading = 1
        if text:
            tag = f"h{min(heading, 6)}" if heading else "p"
            parts.append(f"<{tag}>{text}</{tag}>")
        for blip in block._p.iter("{http://schemas.openxmlformats.org/drawingml/2006/main}blip"):
            rel = blip.get(
                "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed"
            )
            part = document.part.related_parts.get(rel) if rel else None
            suffix = Path(str(part.partname)).suffix.lower() if part is not None else ""
            # Word's own vector pictures (EMF, WMF) cannot be laid out.
            if suffix not in {".png", ".jpg", ".jpeg", ".gif", ".bmp"}:
                continue
            name = f"{len(list(images.iterdir())):04d}{suffix}"
            (images / name).write_bytes(part.blob)
            parts.append(f'<p><img src="{name}"></p>')
    return "\n".join(parts)
