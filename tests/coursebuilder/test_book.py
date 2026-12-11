"""Any book format becomes a PDF with chapters that can be cut apart."""

from __future__ import annotations

from pathlib import Path
import zipfile

import pymupdf
import pytest

from deeptutor.coursebuilder.chapters import MAX_CHAPTERS, split_book
from deeptutor.coursebuilder.normalize import PAGE_ALIGNED, course_documents, to_pdf


def _png(path: Path) -> None:
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 200, 120))
    pixmap.clear_with(180)
    pixmap.save(path)


def _pdf(path: Path, pages: list[str], toc: list[list] | None = None) -> None:
    book = pymupdf.open()
    for text in pages:
        book.new_page().insert_text((72, 72), text, fontname="china-s")
    if toc:
        book.set_toc(toc)
    book.save(path)


def test_markdown_headings_become_bookmarks(tmp_path: Path) -> None:
    source = tmp_path / "book.md"
    filler = "\n\n".join("这一段讲述内容。" * 30 for _ in range(14))
    source.write_text(
        f"# 第一章 开始\n\n{filler}\n\n## 小节\n\n正文\n\n# 第二章 继续\n\n正文\n", encoding="utf-8"
    )
    to_pdf(source, tmp_path / "book.pdf")
    book = pymupdf.open(tmp_path / "book.pdf")
    toc = book.get_toc()
    assert [entry[:2] for entry in toc] == [[1, "第一章 开始"], [2, "小节"], [1, "第二章 继续"]]
    assert toc[2][2] > 1, "the second chapter starts on a later page"
    assert "这一段讲述内容" in book[0].get_text()


def test_word_file_keeps_its_pictures_and_headings(tmp_path: Path) -> None:
    import docx

    _png(tmp_path / "figure.png")
    document = docx.Document()
    document.add_heading("第1章 图片", 1)
    document.add_paragraph("图在下面")
    document.add_picture(str(tmp_path / "figure.png"))
    table = document.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text = "左格"
    document.save(tmp_path / "book.docx")

    to_pdf(tmp_path / "book.docx", tmp_path / "book.pdf")
    book = pymupdf.open(tmp_path / "book.pdf")
    assert [entry[:2] for entry in book.get_toc()] == [[1, "第1章 图片"]]
    assert len(book[0].get_images()) == 1
    assert "左格" in book[0].get_text()


def test_gbk_text_is_read_as_text(tmp_path: Path) -> None:
    (tmp_path / "book.txt").write_bytes("第一章 起点\n这是正文。\n".encode("gb18030"))
    to_pdf(tmp_path / "book.txt", tmp_path / "book.pdf")
    assert "这是正文" in pymupdf.open(tmp_path / "book.pdf")[0].get_text()


def test_epub_keeps_its_contents(tmp_path: Path) -> None:
    chapter = '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>{0}</h1><p>正文</p></body></html>'
    with zipfile.ZipFile(tmp_path / "book.epub", "w") as epub:
        epub.writestr("mimetype", "application/epub+zip")
        epub.writestr(
            "META-INF/container.xml",
            '<?xml version="1.0"?><container version="1.0" '
            'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
            '<rootfile full-path="c.opf" media-type="application/oebps-package+xml"/>'
            "</rootfiles></container>",
        )
        epub.writestr(
            "c.opf",
            '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" '
            'unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
            '<dc:title>t</dc:title><dc:identifier id="i">x</dc:identifier>'
            "<dc:language>zh</dc:language></metadata><manifest>"
            '<item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>'
            '<item id="b" href="b.xhtml" media-type="application/xhtml+xml"/>'
            '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
            '</manifest><spine toc="ncx"><itemref idref="a"/><itemref idref="b"/></spine></package>',
        )
        epub.writestr(
            "toc.ncx",
            '<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">'
            "<navMap>"
            '<navPoint id="1" playOrder="1"><navLabel><text>第一章</text></navLabel><content src="a.xhtml"/></navPoint>'
            '<navPoint id="2" playOrder="2"><navLabel><text>第二章</text></navLabel><content src="b.xhtml"/></navPoint>'
            "</navMap></ncx>",
        )
        epub.writestr("a.xhtml", chapter.format("第一章"))
        epub.writestr("b.xhtml", chapter.format("第二章"))
    to_pdf(tmp_path / "book.epub", tmp_path / "book.pdf")
    toc = pymupdf.open(tmp_path / "book.pdf").get_toc()
    assert [entry[1] for entry in toc] == ["第一章", "第二章"]
    assert toc[1][2] > toc[0][2]


def test_unknown_format_is_refused(tmp_path: Path) -> None:
    (tmp_path / "book.xyz").write_text("x", encoding="utf-8")
    with pytest.raises(ValueError):
        to_pdf(tmp_path / "book.xyz", tmp_path / "book.pdf")


def test_split_follows_bookmarks_below_a_lone_book_title(tmp_path: Path) -> None:
    _pdf(
        tmp_path / "book.pdf",
        ["封面", "一", "一续", "二", "三"],
        [[1, "全书", 1], [2, "第一章", 2], [3, "1.1 小节", 3], [2, "第二章", 4], [2, "第三章", 5]],
    )
    chapters = split_book(tmp_path / "book.pdf", tmp_path / "out", book_title="书")
    assert [(c.title, c.first_page, c.last_page) for c in chapters] == [
        ("第一章", 2, 4),
        ("第二章", 4, 5),
        ("第三章", 5, 5),
    ]
    assert chapters[0].sections == ["1.1 小节"]
    first = pymupdf.open(tmp_path / "out" / chapters[0].file)
    assert first.page_count == 3
    assert first[0].get_label() == "2", "pages keep the book's own numbers"


def test_split_finds_chapter_headings_without_bookmarks(tmp_path: Path) -> None:
    _pdf(
        tmp_path / "book.pdf",
        ["目录\n第一章 起点 ...... 2\n第二章 终点 ...... 4", "第一章 起点\n正文", "第一章 起点\n续", "第二章 终点\n正文"],
    )
    chapters = split_book(tmp_path / "book.pdf", tmp_path / "out", book_title="书")
    assert [(c.title, c.first_page) for c in chapters] == [("第一章 起点", 2), ("第二章 终点", 4)]


def test_split_falls_back_to_page_ranges(tmp_path: Path) -> None:
    _pdf(tmp_path / "book.pdf", [f"page {n}" for n in range(1, 46)])
    chapters = split_book(tmp_path / "book.pdf", tmp_path / "out", book_title="书")
    assert [c.first_page for c in chapters] == [1, 16, 31]
    assert chapters[-1].last_page == 45


def test_split_never_makes_more_chapters_than_a_course_holds(tmp_path: Path) -> None:
    count = MAX_CHAPTERS * 2 + 1
    _pdf(
        tmp_path / "book.pdf",
        [f"c{n}" for n in range(count)],
        [[1, f"第{n + 1}节", n + 1] for n in range(count)],
    )
    chapters = split_book(tmp_path / "book.pdf", tmp_path / "out", book_title="书")
    assert len(chapters) <= MAX_CHAPTERS
    assert chapters[0].title == "第1节 — 第3节"
    assert chapters[0].sections == ["第1节", "第2节", "第3节"]


def test_a_scanned_book_is_refused_with_the_reason(tmp_path: Path) -> None:
    _png(tmp_path / "scan.png")
    book = pymupdf.open()
    page = book.new_page()
    page.insert_image(page.rect, filename=str(tmp_path / "scan.png"))
    book.save(tmp_path / "book.pdf")
    with pytest.raises(ValueError, match="OCR"):
        split_book(tmp_path / "book.pdf", tmp_path / "out", book_title="书")


def test_a_course_folder_becomes_one_book_with_a_chapter_per_document(tmp_path: Path) -> None:
    root = tmp_path / "course"
    for folder in ("01-开始", "02-继续", "10-最后", ".hidden", "02-继续/images"):
        (root / folder).mkdir(parents=True, exist_ok=True)
    tall = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 860, 1820))
    tall.clear_with(200)
    tall.save(root / "02-继续" / "images" / "tall.png")
    (root / "README.md").write_text("# 课程目录\n\n- 01\n- 02\n", encoding="utf-8")
    (root / "AGENTS.md").write_text("# 给编程助手的说明\n", encoding="utf-8")
    (root / ".hidden" / "x.md").write_text("# 隐藏\n", encoding="utf-8")
    (root / "01-开始" / "README.md").write_text("# 1. 开始\n\n## 小节一\n\n第一课正文。\n", encoding="utf-8")
    (root / "02-继续" / "README.md").write_text(
        "# 2. 继续\n\n图前文字。\n\n![长图](images/tall.png)\n\n图后文字还在。\n\n"
        '<video src="videos/v1.mp4" controls></video>\n> 🎬 **[视频演示 1](videos/v1.mp4)**\n\n视频后文字。\n',
        encoding="utf-8",
    )
    (root / "10-最后" / "notes.txt").write_text("第十课的笔记。\n", encoding="utf-8")

    assert [path.relative_to(root).as_posix() for path in course_documents(root)] == [
        "README.md", "01-开始/README.md", "02-继续/README.md", "10-最后/notes.txt"
    ], "agent instructions and hidden folders are not course content; lesson 10 comes last"

    to_pdf(root, tmp_path / "book.pdf")
    book = pymupdf.open(tmp_path / "book.pdf")
    assert book.metadata["keywords"] == PAGE_ALIGNED
    assert [entry[1] for entry in book.get_toc() if entry[0] == 1] == ["README", "01-开始", "02-继续", "notes"]
    text = "".join(page.get_text() for page in book)
    assert "图后文字还在" in text, "a picture taller than a page no longer swallows the text after it"
    assert "视频演示 1（视频未收录）" in text and "视频后文字" in text
    assert sum(len(page.get_images()) for page in book) == 1

    chapters = split_book(tmp_path / "book.pdf", tmp_path / "out", book_title="课")
    assert [c.title for c in chapters] == ["README", "01-开始", "02-继续", "notes"]
    for before, after in zip(chapters, chapters[1:]):
        assert before.last_page < after.first_page, "a folder's documents share no page"
    assert chapters[1].sections == ["1. 开始", "小节一"]
