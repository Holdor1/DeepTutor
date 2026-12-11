"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Maximize2, Minimize2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useBinarySource } from "@/components/chat/preview/previewers/useBinarySource";
import { listKnowledgeBaseFiles } from "@/features/knowledge/api/client";
import { apiUrl } from "@/lib/api";
import type { TopicSource } from "@/lib/learning-api";
import { browserStorage } from "@/shared/storage";
import type { StudyLessonProps } from "../types";
import { useCopy } from "./copy";
import { citedPages, type CitedPage, type SourceDoc } from "./lesson";

const OPEN_STORAGE_KEY = "dt.study.source";

const isPdf = (path: string) => path.toLowerCase().endsWith(".pdf");
const stem = (path: string) => (path.split("/").at(-1) ?? path).replace(/\.pdf$/i, "");
const samePage = (a: CitedPage, b: CitedPage) => a.kb === b.kb && a.path === b.path && a.page === b.page;

/** Every PDF among the path's materials: whole knowledge bases, and single files. */
function useSourceDocs(sources: TopicSource[]): SourceDoc[] {
  const [docs, setDocs] = useState<SourceDoc[]>([]);
  const key = sources.map((source) => `${source.kind}:${source.source_id}`).join("|");
  useEffect(() => {
    let alive = true;
    void Promise.all(
      sources.map(async (source): Promise<SourceDoc[]> => {
        if (source.kind === "knowledge_base" && source.source_id) {
          const files = await listKnowledgeBaseFiles(source.source_id).catch(() => []);
          return files.filter((file) => isPdf(file.name)).map((file) => ({ kb: source.source_id, path: file.name }));
        }
        const { kb_name: kb, path } = source.metadata as { kb_name?: unknown; path?: unknown };
        return source.kind === "file" && typeof kb === "string" && typeof path === "string" && isPdf(path) ? [{ kb, path }] : [];
      }),
    ).then((lists) => {
      if (alive) setDocs(lists.flat());
    });
    return () => {
      alive = false;
    };
    // The key is the sources' identity; the array itself is new on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return docs;
}

function SourcePage({ shown }: { shown: CitedPage }) {
  const copy = useCopy();
  const query = new URLSearchParams({ source_path: shown.path, page: String(shown.page) });
  const state = useBinarySource(apiUrl(`/api/knowledge-bases/${encodeURIComponent(shown.kb)}/source-page?${query}`), "image/png");
  if (state.kind === "ready" && state.objectUrl) {
    return (
      // A blob URL of a page the server rendered: next/image has nothing to optimise.
      // eslint-disable-next-line @next/next/no-img-element
      <img className="study-source-page" src={state.objectUrl} alt={copy({ zh: `${stem(shown.path)} 第 ${shown.page} 页`, en: `${stem(shown.path)}, page ${shown.page}` })} />
    );
  }
  return (
    <p className="study-source-note" role="status">
      {state.kind === "error"
        ? copy({ zh: "没有这一页，或这一页无法显示。", en: "This page does not exist or cannot be shown." })
        : copy({ zh: "正在取这一页…", en: "Loading the page…" })}
    </p>
  );
}

/**
 * The book beside the lesson. It follows the tutor — a page the tutor cites
 * opens here — and can be paged through by hand.
 */
export function StudySourcePanel({ topic, messages }: StudyLessonProps) {
  const copy = useCopy();
  const docs = useSourceDocs(topic.sources);
  const cited = useMemo(() => citedPages(messages, docs), [messages, docs]);
  const latest = cited.at(-1);
  // What the learner turned to by hand, and the citation that was newest then:
  // a newer citation takes the panel back.
  const [picked, setPicked] = useState<{ page: CitedPage; seen: CitedPage | undefined } | null>(null);
  const [open, setOpen] = useState(true);
  // A whole page in a narrow column is too small to read; this trades the lesson's width for it.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOpen(browserStorage.readRaw("local", OPEN_STORAGE_KEY) !== "0");
    } catch {
      // Blocked storage: the panel stays open.
    }
  }, []);
  const toggle = () => {
    try {
      browserStorage.writeRaw("local", OPEN_STORAGE_KEY, open ? "0" : "1");
    } catch {
      // The choice still holds for this visit.
    }
    setOpen(!open);
  };

  if (!docs.length) return null;
  const title = copy({ zh: "原文", en: "Source" });
  if (!open) {
    return (
      <button type="button" className="study-source is-collapsed" onClick={toggle} aria-label={copy({ zh: "展开原文", en: "Show source" })}>
        <ChevronsLeft size={16} aria-hidden />
        <span>{title}</span>
      </button>
    );
  }

  const followsLatest = !picked || (latest && (!picked.seen || !samePage(picked.seen, latest)));
  const shown = (followsLatest ? latest : picked?.page) ?? { ...docs[0], page: 1 };
  const show = (page: CitedPage) => setPicked({ page, seen: latest });

  return (
    <aside className={`study-source${wide ? " is-wide" : ""}`} aria-label={title}>
      <div className="study-source-head">
        <span>{title}</span>
        <span>
          <button type="button" onClick={() => setWide(!wide)} aria-label={wide ? copy({ zh: "缩小原文", en: "Narrow the source" }) : copy({ zh: "放大原文", en: "Widen the source" })}>
            {wide ? <Minimize2 size={13} aria-hidden /> : <Maximize2 size={13} aria-hidden />}
          </button>
          <button type="button" onClick={toggle} aria-label={copy({ zh: "收起原文", en: "Hide source" })}>
            <ChevronsRight size={14} aria-hidden />
          </button>
        </span>
      </div>
      <div className="study-source-bar">
        <select
          aria-label={copy({ zh: "文件", en: "File" })}
          value={docs.findIndex((doc) => doc.kb === shown.kb && doc.path === shown.path)}
          onChange={(event) => show({ ...docs[Number(event.target.value)], page: 1 })}
        >
          {docs.map((doc, index) => (
            <option key={`${doc.kb}/${doc.path}`} value={index}>
              {stem(doc.path)}
            </option>
          ))}
        </select>
        <button type="button" disabled={shown.page <= 1} onClick={() => show({ ...shown, page: shown.page - 1 })} aria-label={copy({ zh: "上一页", en: "Previous page" })}>
          <ChevronLeft size={15} aria-hidden />
        </button>
        <span>{copy({ zh: `第 ${shown.page} 页`, en: `Page ${shown.page}` })}</span>
        <button type="button" onClick={() => show({ ...shown, page: shown.page + 1 })} aria-label={copy({ zh: "下一页", en: "Next page" })}>
          <ChevronRight size={15} aria-hidden />
        </button>
      </div>
      {cited.length ? (
        <div className="study-source-cited">
          <span>{copy({ zh: "讲解引用", en: "Cited" })}</span>
          {cited.map((page) => (
            <button key={`${page.kb}/${page.path}#${page.page}`} type="button" aria-pressed={samePage(page, shown)} onClick={() => show(page)}>
              {`${stem(page.path)} · P${page.page}`}
            </button>
          ))}
        </div>
      ) : (
        <p className="study-source-note">{copy({ zh: "讲解提到原书的哪一页，这里就翻到哪一页。", en: "When the tutor cites a page, it opens here." })}</p>
      )}
      <div className="study-source-scroll">
        <SourcePage key={`${shown.kb}/${shown.path}#${shown.page}`} shown={shown} />
      </div>
    </aside>
  );
}
