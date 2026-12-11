"use client";

import { ArrowRight, Check, FileUp, FolderUp, Loader2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { apiFetch, apiUrl } from "@/lib/api";
import { LEARNING_HUB, MASTERY_HOME, masteryTopicRoute } from "@/lib/learning-routes";
import { scopedUrl } from "@/lib/workspace-scope";
import { useCopy, type Copy } from "./copy";

const JOBS = "/api/course-builder/jobs";
/** deeptutor.coursebuilder.normalize.SUPPORTED_SUFFIXES */
const SUFFIXES = [".pdf", ".md", ".markdown", ".txt", ".epub", ".docx"];
/** deeptutor.coursebuilder.normalize.IMAGE_SUFFIXES: pictures the documents of a folder may show. */
const IMAGES = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"];
/** Spread onto a file input: lets it pick a whole folder (not in React's typings). */
const FOLDER_PICKER = { webkitdirectory: "" } as Record<string, string>;
const POLL_MS = 3000;

type StepName = "convert" | "split" | "index" | "outline" | "course" | "lessons";

interface BuildStep {
  state: "pending" | "running" | "done" | "failed";
  current: number;
  total: number;
}

export interface CourseBuild {
  id: string;
  name: string;
  filename: string;
  status: "running" | "paused" | "failed" | "done";
  error: string;
  steps: Record<StepName, BuildStep>;
  courses: { path_id: string; name: string; points: string[] }[];
  chapters: unknown[];
  lessons: { done: string[]; failed: Record<string, string> };
}

/** What the learner picked: one book, or the documents and pictures of one folder. */
interface Picked {
  files: File[];
  /** Each file's path inside the folder; empty for a single book. */
  paths: string[];
  label: string;
  size: number;
  /** Files of the folder that are left out: videos, code, anything else. */
  skipped: number;
}

const STEPS: { name: StepName; label: Copy }[] = [
  { name: "convert", label: { zh: "转成书页", en: "Convert to pages" } },
  { name: "split", label: { zh: "按章拆分", en: "Split into chapters" } },
  { name: "index", label: { zh: "建立检索", en: "Index for search" } },
  { name: "outline", label: { zh: "设计大纲", en: "Design the outline" } },
  { name: "course", label: { zh: "创建课程", en: "Create the course" } },
  { name: "lessons", label: { zh: "预备开头几课", en: "Prepare the first lessons" } },
];

const STATUS: Record<CourseBuild["status"], Copy> = {
  running: { zh: "准备中", en: "Preparing" },
  paused: { zh: "已暂停", en: "Paused" },
  failed: { zh: "出错了", en: "Failed" },
  done: { zh: "已备好", en: "Ready" },
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(apiUrl(path), init);
  if (!response.ok) {
    const detail = await response
      .json()
      .then((body: { detail?: unknown }) => (typeof body.detail === "string" ? body.detail : ""))
      .catch(() => "");
    throw new Error(detail || `${response.status}`);
  }
  return response.json() as Promise<T>;
}

const suffixOf = (name: string) => name.slice(name.lastIndexOf(".")).toLowerCase();

/** What one step has to say for itself: how far it is, or what it found. */
function stepDetail(build: CourseBuild, name: StepName, copy: (text: Copy) => string): string {
  const step = build.steps[name];
  if (name === "split" && step.state === "done") {
    return copy({ zh: `${build.chapters.length} 章`, en: `${build.chapters.length} chapters` });
  }
  if (name === "index" && step.state === "running") return `${step.current}%`;
  if (name === "course" && build.courses.length > 1) {
    return copy({ zh: `${build.courses.length} 门课`, en: `${build.courses.length} courses` });
  }
  if (name === "outline" && step.state !== "pending" && step.total) {
    return copy({ zh: `${step.current}/${step.total} 章`, en: `${step.current}/${step.total} chapters` });
  }
  if (name === "lessons" && step.total) {
    const failed = Object.keys(build.lessons.failed).length;
    const done = `${build.lessons.done.length}/${step.total}`;
    return failed ? copy({ zh: `${done} · ${failed} 个没备好`, en: `${done} · ${failed} not prepared` }) : done;
  }
  return "";
}

function Build({ build, onChange }: { build: CourseBuild; onChange: () => void }) {
  const copy = useCopy();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const act = (path: string, method: string) => {
    setBusy(true);
    void request(`${JOBS}/${build.id}${path}`, { method })
      .catch(() => undefined)
      .then(() => {
        setBusy(false);
        onChange();
      });
  };
  const unprepared = Object.keys(build.lessons.failed).length > 0;

  return (
    <article className={`study-box study-build is-${build.status}`}>
      <header>
        <div>
          <h2>{build.name}</h2>
          <small>{build.filename}</small>
        </div>
        <span className={`study-tag${build.status === "done" ? " is-done" : ""}`}>{copy(STATUS[build.status])}</span>
      </header>
      <ol className="study-build-steps">
        {STEPS.map(({ name, label }) => {
          const { state } = build.steps[name];
          const live = state === "running" && build.status === "running";
          return (
            <li key={name} className={`is-${state}`} aria-current={live ? "step" : undefined}>
              <i aria-hidden>
                {state === "done" ? <Check size={11} strokeWidth={3} /> : null}
                {live ? <Loader2 size={11} className="animate-spin" /> : null}
                {state === "failed" ? <X size={11} strokeWidth={3} /> : null}
              </i>
              <span>{copy(label)}</span>
              <em>{stepDetail(build, name, copy)}</em>
            </li>
          );
        })}
      </ol>
      {build.error ? (
        <p className="study-build-error" role="alert">
          {build.error}
        </p>
      ) : null}
      {build.courses.length ? (
        <p className="study-build-note">
          {build.courses.length > 1
            ? copy({
                zh: `内容超过一门课能容纳的 20 章，按顺序分成了 ${build.courses.length} 门课。`,
                en: `More than one course holds, so it is split, in order, into ${build.courses.length} courses.`,
              })
            : null}
          {copy({
            zh: "现在就能学。学的时候，后台会提前备好你接下来的几个知识点。",
            en: "You can start now. While you study, the next few lessons are prepared ahead of you.",
          })}
        </p>
      ) : null}
      <footer>
        {build.courses.map((course, index) => (
          <Link
            key={course.path_id}
            href={scopedUrl(masteryTopicRoute(course.path_id, ""))}
            prefetch={false}
            className={`study-button is-small${index === 0 ? " is-primary" : ""}`}
          >
            {build.courses.length > 1
              ? copy({ zh: `第 ${index + 1} 门`, en: `Course ${index + 1}` })
              : copy({ zh: "进入课程", en: "Open the course" })}
            <ArrowRight size={13} aria-hidden />
          </Link>
        ))}
        {build.status === "running" ? (
          <button type="button" className="study-button is-small" disabled={busy} onClick={() => act("/pause", "POST")}>
            {copy({ zh: "暂停", en: "Pause" })}
          </button>
        ) : null}
        {build.status === "paused" || build.status === "failed" || (build.status === "done" && unprepared) ? (
          <button type="button" className="study-button is-small" disabled={busy} onClick={() => act("/resume", "POST")}>
            {build.status === "paused" ? copy({ zh: "继续", en: "Resume" }) : copy({ zh: "重试", en: "Retry" })}
          </button>
        ) : null}
        {confirming ? (
          <button type="button" className="study-button is-small" disabled={busy} onClick={() => act("", "DELETE")}>
            {copy({ zh: "确认移除（课程保留）", en: "Remove (the course stays)" })}
          </button>
        ) : (
          <button type="button" className="study-build-remove" onClick={() => setConfirming(true)}>
            {copy({ zh: "移除记录", en: "Remove" })}
          </button>
        )}
      </footer>
    </article>
  );
}

/**
 * Every build, re-read while one is running. Listing them is also what picks
 * up a build the server was restarted in the middle of.
 */
function useBuilds() {
  const [builds, setBuilds] = useState<CourseBuild[] | null>(null);
  const refresh = useCallback(
    () =>
      request<{ jobs: CourseBuild[] }>(JOBS, { cache: "no-store" })
        .then((result) => setBuilds(result.jobs))
        .catch(() => setBuilds((previous) => previous ?? [])),
    [],
  );
  const running = builds?.some((build) => build.status === "running") ?? false;
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, refresh]);
  return { builds, setBuilds, refresh };
}

/** On the Today page: the courses still being prepared, each a way into the builder. */
export function StudyBuildsInProgress() {
  const copy = useCopy();
  const { builds } = useBuilds();
  const open = (builds ?? []).filter((build) => build.status !== "done");
  if (!open.length) return null;
  return (
    <div className="study-builds">
      {open.map((build) => {
        const at = STEPS.find(({ name }) => build.steps[name].state !== "done") ?? STEPS[STEPS.length - 1];
        const detail = stepDetail(build, at.name, copy);
        return (
          <Link key={build.id} href={scopedUrl(`${LEARNING_HUB}/import`)} prefetch={false} className={`is-${build.status}`}>
            <i aria-hidden />
            <span>{copy({ zh: `《${build.name}》${copy(STATUS[build.status])}`, en: `“${build.name}”: ${copy(STATUS[build.status])}` })}</span>
            <em>{`${copy(at.label)}${detail ? ` ${detail}` : ""}`}</em>
            <ArrowRight size={13} aria-hidden />
          </Link>
        );
      })}
    </div>
  );
}

/**
 * A book or a course folder in, courses out: the learner uploads it and
 * watches the courses being prepared, step by step.
 */
export function StudyCourseBuilder() {
  const copy = useCopy();
  const { builds, setBuilds, refresh } = useBuilds();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [name, setName] = useState("");
  const [over, setOver] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const unsupported = copy({ zh: `不支持这种文件。支持：${SUFFIXES.join(" ")}`, en: `Unsupported file. Supported: ${SUFFIXES.join(" ")}` });

  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    if (!SUFFIXES.includes(suffixOf(chosen.name))) {
      setProblem(unsupported);
      return;
    }
    setProblem("");
    setPicked({ files: [chosen], paths: [], label: chosen.name, size: chosen.size, skipped: 0 });
    setName(chosen.name.slice(0, chosen.name.lastIndexOf(".")));
  };
  const chooseFolder = (list: FileList | null) => {
    const all = Array.from(list ?? []);
    if (!all.length) return;
    // Videos and everything else a course folder holds stay on this computer.
    const kept = all.filter((file) => [...SUFFIXES, ...IMAGES].includes(suffixOf(file.name)) && !file.webkitRelativePath.split("/").some((part) => part.startsWith(".")));
    if (!kept.some((file) => SUFFIXES.includes(suffixOf(file.name)))) {
      setProblem(unsupported);
      return;
    }
    const folder = kept[0].webkitRelativePath.split("/")[0];
    setProblem("");
    setPicked({
      files: kept,
      paths: kept.map((file) => file.webkitRelativePath),
      label: copy({
        zh: `${folder}/ · ${kept.filter((file) => SUFFIXES.includes(suffixOf(file.name))).length} 个文档`,
        en: `${folder}/ · ${kept.filter((file) => SUFFIXES.includes(suffixOf(file.name))).length} documents`,
      }),
      size: kept.reduce((total, file) => total + file.size, 0),
      skipped: all.length - kept.length,
    });
    setName(folder);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    choose(event.dataTransfer.files[0]);
  };
  const submit = () => {
    if (!picked || sending) return;
    const body = new FormData();
    picked.files.forEach((file, index) => {
      body.append(picked.paths.length ? "files" : "file", file);
      if (picked.paths.length) body.append("paths", picked.paths[index]);
    });
    body.append("name", name.trim());
    setSending(true);
    void request<CourseBuild>(JOBS, { method: "POST", body })
      .then((build) => {
        setBuilds((previous) => [build, ...(previous ?? [])]);
        setPicked(null);
        setName("");
      })
      .catch((error: Error) => setProblem(copy({ zh: `上传失败：${error.message}`, en: `Upload failed: ${error.message}` })))
      .then(() => setSending(false));
  };

  return (
    <main className="study-today study-builder">
      <p className="study-eyebrow">{copy({ zh: "新建课程", en: "NEW COURSE" })}</p>
      <h1>{copy({ zh: "上传一本书或一个课程文件夹", en: "Upload a book or a course folder" })}</h1>
      <p className="study-today-sub">
        {copy({
          zh: "拆章、建检索、设计大纲都在后台完成，大纲好了就能开始学；讲解跟着你的进度提前备好。",
          en: "Chapters, search index and outline are prepared in the background, and you can start once the outline is ready; lessons are prepared just ahead of you.",
        })}
      </p>

      <div
        className={`study-drop${over ? " is-over" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <input ref={input} type="file" hidden accept={SUFFIXES.join(",")} aria-label={copy({ zh: "书的文件", en: "Book file" })} onChange={(event) => choose(event.target.files?.[0])} />
        <input
          ref={folderInput}
          type="file"
          hidden
          multiple
          {...FOLDER_PICKER}
          aria-label={copy({ zh: "课程文件夹", en: "Course folder" })}
          onChange={(event) => chooseFolder(event.target.files)}
        />
        {picked ? (
          <>
            <label>
              <span>{copy({ zh: "课程名", en: "Course name" })}</span>
              <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
            </label>
            <small>
              {`${picked.label} · ${(picked.size / 1024 / 1024).toFixed(1)} MB`}
              {picked.skipped ? copy({ zh: ` · 略过 ${picked.skipped} 个视频等其他文件`, en: ` · ${picked.skipped} videos and other files left out` }) : ""}
            </small>
            <div className="study-hero-actions">
              <button type="button" className="study-button is-primary" disabled={sending} onClick={submit}>
                {sending ? copy({ zh: "正在上传…", en: "Uploading…" }) : copy({ zh: "开始准备", en: "Start preparing" })}
              </button>
              <button type="button" className="study-button" disabled={sending} onClick={() => setPicked(null)}>
                {copy({ zh: "换一个", en: "Choose another" })}
              </button>
            </div>
          </>
        ) : (
          <>
            <FileUp size={26} aria-hidden />
            <p>{copy({ zh: "把书拖到这里", en: "Drop the book here" })}</p>
            <small>{`PDF · EPUB · Markdown · Word · TXT`}</small>
            <div className="study-hero-actions">
              <button type="button" className="study-button" onClick={() => input.current?.click()}>
                {copy({ zh: "选择文件", en: "Choose a file" })}
              </button>
              <button type="button" className="study-button" onClick={() => folderInput.current?.click()}>
                <FolderUp size={15} aria-hidden />
                {copy({ zh: "选择文件夹", en: "Choose a folder" })}
              </button>
            </div>
          </>
        )}
        {problem ? (
          <p className="study-build-error" role="alert">
            {problem}
          </p>
        ) : null}
      </div>

      {builds?.map((build) => <Build key={build.id} build={build} onChange={() => void refresh()} />)}

      <p className="study-builder-foot">
        <Link href={scopedUrl(`${MASTERY_HOME}?create=1`)} prefetch={false}>
          {copy({ zh: "不上传书，自己和老师一起设计大纲", en: "No book: design an outline with the tutor instead" })}
        </Link>
      </p>
    </main>
  );
}
