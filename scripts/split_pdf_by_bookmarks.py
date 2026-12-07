"""Split a book PDF into one PDF per top-level bookmark.

DeepTutor sizes a mastery route by document count and checks coverage per
document, so a book stored as a single PDF gets a generic eight-region route.
Splitting it by chapter gives the route generator the book's own structure
without changing any DeepTutor code.

Usage:
    python scripts/split_pdf_by_bookmarks.py book.pdf out_dir
"""

from __future__ import annotations

from pathlib import Path
import re
import sys

import pymupdf


def split(pdf_path: Path, out_dir: Path) -> list[Path]:
    doc = pymupdf.open(pdf_path)
    toc = doc.get_toc()  # [level, title, 1-based page]
    starts = [i for i, entry in enumerate(toc) if entry[0] == 1]
    if not starts:
        raise SystemExit("This PDF has no bookmarks to split on.")
    out_dir.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    for index, first in enumerate(starts):
        last = starts[index + 1] if index + 1 < len(starts) else len(toc)
        title, start = toc[first][1].strip(), toc[first][2]
        # A chapter often ends partway down the page the next one starts on,
        # so that boundary page belongs to both.
        end = toc[last][2] if last < len(toc) else doc.page_count
        part = pymupdf.open()
        part.insert_pdf(doc, from_page=start - 1, to_page=end - 1)
        part.set_toc([[level, name, page - start + 1] for level, name, page in toc[first:last]])
        # Keep the book's page numbers, so "page 47" still means page 47.
        part.set_page_labels([{"startpage": 0, "prefix": "", "style": "D", "firstpagenum": start}])
        safe_title = re.sub(r'[\\/:*?"<>|]', "_", title)
        target = out_dir / f"{index + 1:02d}-{safe_title}.pdf"
        part.save(target)
        part.close()
        written.append(target)
        print(f"{target.name}  pages {start}-{end}")
    return written


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    split(Path(sys.argv[1]), Path(sys.argv[2]))
