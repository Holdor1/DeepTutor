"use client";

import { ArrowRight, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useLearningIndex } from "@/hooks/useLearningIndex";
import {
  fetchMasteryTopicSessions,
  fetchProgressEvents,
  type MasteryEvent,
  type MasteryTopic,
  type TopicReview,
} from "@/lib/learning-api";
import type { Located } from "@/lib/learning-dashboard";
import { LEARNING_HUB, masterySessionRoute as existingSessionRoute, masterySessionsRoute, masteryTopicRoute } from "@/lib/learning-routes";
import { MASTERY_OPENING_SCOPE, masteryOpeningMessage, masterySessionRoute, type MasteryMode } from "@/lib/mastery-mode";
import { setPendingPrompt } from "@/lib/pending-prompt";
import { scopedUrl } from "@/lib/workspace-scope";
import { KNOWLEDGE_TYPES, useCopy, type Copy } from "./copy";
import { StudyBuildsInProgress } from "./StudyCourseBuilder";

type Topic = Located<MasteryTopic>;

const DAY = 86400;
const WEEKDAYS: Copy[] = [
  { zh: "一", en: "M" },
  { zh: "二", en: "T" },
  { zh: "三", en: "W" },
  { zh: "四", en: "T" },
  { zh: "五", en: "F" },
  { zh: "六", en: "S" },
  { zh: "日", en: "S" },
];

const workspaceOf = (topic: Topic) => topic.content_workspace_id || "";
const topicHref = (topic: Topic) => scopedUrl(masteryTopicRoute(topic.path_id, ""), workspaceOf(topic));
const newSessionHref = (topic: Topic, mode: MasteryMode) =>
  scopedUrl(masterySessionRoute(topic.path_id, mode, ""), workspaceOf(topic));

/** Monday 00:00 of the current week, local time, in epoch seconds. */
function weekStart(now: Date): number {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start.getTime() / 1000;
}

/** Everything the paths recorded about a knowledge point, newest paths first. */
function useStudyEvents(topics: Topic[]) {
  const [events, setEvents] = useState<MasteryEvent[]>([]);
  const key = topics.map((topic) => `${topic.path_id}@${topic.path_revision}`).join("|");
  useEffect(() => {
    let alive = true;
    void Promise.all(topics.slice(0, 6).map((topic) => fetchProgressEvents(topic.path_id).catch(() => [])))
      .then((lists) => {
        if (alive) setEvents(lists.flat().filter((event) => typeof event.payload.knowledge_point_id === "string"));
      });
    return () => {
      alive = false;
    };
    // Refetched when a path's revision moves, not on every poll of the index.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return events;
}

/** The conversation "continue" goes back to: the path's most recent one. */
function useLatestSession(topic: Topic | undefined) {
  const [latest, setLatest] = useState({ pathId: "", sessionId: "" });
  const pathId = topic?.path_id ?? "";
  const count = topic?.session_count ?? 0;
  useEffect(() => {
    if (!pathId || !count) return;
    let alive = true;
    fetchMasteryTopicSessions(pathId, { cache: "no-store" })
      .then((sessions) => {
        if (alive) setLatest({ pathId, sessionId: sessions[0]?.session_id ?? "" });
      })
      // "Continue" then opens a new conversation instead.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [pathId, count]);
  return latest.pathId === pathId ? latest.sessionId : "";
}

export function StudyToday() {
  const { t, i18n } = useTranslation();
  const copy = useCopy();
  const { sources, failed, loading, retry } = useLearningIndex();
  const topics = sources.mastery
    .filter((topic) => topic.metadata.status === "active")
    .sort((a, b) => b.updated_at - a.updated_at);
  const current = topics[0];
  const latestSession = useLatestSession(current);
  const events = useStudyEvents(topics);
  const now = new Date();
  const zh = (i18n?.language ?? "").startsWith("zh");
  const date = new Intl.DateTimeFormat(zh ? "zh-CN" : "en", { month: "long", day: "numeric", weekday: "long" }).format(now);

  const due = topics.flatMap((topic) => topic.reviews.filter((review) => review.due).map((review) => ({ topic, review })));
  const nextDue = Math.min(...topics.flatMap((topic) => topic.reviews.filter((review) => !review.due).map((review) => review.due_at)));
  const startReview = (reviews: TopicReview[]) =>
    setPendingPrompt(
      masteryOpeningMessage("review", t, { dueTitles: reviews.slice(0, 5).map((review) => review.knowledge_point_name) }),
      MASTERY_OPENING_SCOPE,
    );

  const monday = weekStart(now);
  const thisWeek = events.filter((event) => event.created_at >= monday);
  const perDay = WEEKDAYS.map((_, day) => thisWeek.filter((event) => Math.floor((event.created_at - monday) / DAY) === day).length);
  const touched = new Set(thisWeek.map((event) => event.payload.knowledge_point_id));
  const names = new Map(topics.flatMap((topic) => topic.map.modules.flatMap((module) => module.knowledge_points.map((point) => [point.id, point.name] as const))));
  const masteredThisWeek = [
    ...new Set(
      thisWeek
        .filter((event) => event.event_type === "mastery.assessed" && event.payload.passed === true)
        .map((event) => String(event.payload.knowledge_point_id)),
    ),
  ].filter((id) => names.has(id));
  const today = (now.getDay() + 6) % 7;

  const newCourse = (
    <Link href={scopedUrl(`${LEARNING_HUB}/import`)} prefetch={false} className="study-button">
      <Plus size={15} aria-hidden />
      {copy({ zh: "新建课程", en: "New course" })}
    </Link>
  );

  if (!current) {
    return (
      <main className="study-today">
        <p className="study-eyebrow" suppressHydrationWarning>
          {date}
        </p>
        <StudyBuildsInProgress />
        {loading ? (
          <p className="study-today-sub" role="status">
            {copy({ zh: "正在读取你的课程…", en: "Loading your courses…" })}
          </p>
        ) : failed.includes("mastery") ? (
          <>
            <h1>{copy({ zh: "课程没能读出来", en: "Your courses could not be loaded" })}</h1>
            <p className="study-today-sub">{copy({ zh: "服务可能还没启动好。", en: "The service may still be starting." })}</p>
            <button type="button" className="study-button" onClick={retry}>
              {copy({ zh: "再试一次", en: "Try again" })}
            </button>
          </>
        ) : (
          <>
            <h1>{copy({ zh: "从一份资料开始", en: "Start from your material" })}</h1>
            <p className="study-today-sub">
              {copy({
                zh: "上传一本书，PDF、EPUB、Markdown、Word、TXT 都行。它会自动拆成课程，然后一个知识点一个知识点地学。",
                en: "Upload a book as PDF, EPUB, Markdown, Word or text. It becomes a course you learn one point at a time.",
              })}
            </p>
            {newCourse}
          </>
        )}
      </main>
    );
  }

  const { next, map } = current;
  const courseName = current.name || current.metadata.goal;
  const { mastered, total } = map.counts;
  const chapterIndex = map.modules.findIndex((item) => item.knowledge_points.some((point) => point.id === next.knowledge_point_id));
  const chapter = map.modules[chapterIndex];
  const type = KNOWLEDGE_TYPES[next.knowledge_point_type];
  const resumeId = next.session_id || latestSession;

  // What the one button on this page does, in the path's own order of need.
  const primary =
    total === 0
      ? {
          label: { zh: "设计大纲", en: "Design the outline" },
          href: newSessionHref(current, "outline"),
          onClick: () => setPendingPrompt(masteryOpeningMessage("outline", t), MASTERY_OPENING_SCOPE),
        }
      : next.action === "complete"
        ? { label: { zh: "查看课程", en: "Open the course" }, href: topicHref(current) }
        : next.action === "review"
          ? {
              label: { zh: "开始复习", en: "Start the review" },
              href: newSessionHref(current, "review"),
              onClick: () => startReview(current.reviews.filter((review) => review.knowledge_point_id === next.knowledge_point_id)),
            }
          : {
              label: resumeId ? { zh: "继续学习", en: "Continue" } : { zh: "开始学习", en: "Start" },
              href: scopedUrl(
                resumeId ? existingSessionRoute(current.path_id, resumeId, "") : masterySessionsRoute(current.path_id, undefined, ""),
                workspaceOf(current),
              ),
            };
  const heading =
    total === 0
      ? copy({ zh: "还没有大纲", en: "No outline yet" })
      : next.action === "complete"
        ? copy({ zh: "全部掌握了", en: "Everything is mastered" })
        : next.knowledge_point_name;

  return (
    <main className="study-today">
      <div className="study-today-top">
        <p className="study-eyebrow" suppressHydrationWarning>
          {date}
        </p>
        {newCourse}
      </div>
      <StudyBuildsInProgress />
      <h1>{copy({ zh: `接着学《${courseName}》`, en: `Back to “${courseName}”` })}</h1>
      <p className="study-today-sub">
        {due.length
          ? copy({ zh: `今天有 ${due.length} 个知识点到期复习。`, en: `${due.length} reviews are due today.` })
          : copy({ zh: "今天没有到期的复习，学一个新知识点。", en: "No reviews are due today. Learn something new." })}
      </p>

      <section className="study-hero">
        <div>
          <p className="study-eyebrow">
            {next.action === "review" ? copy({ zh: "到期复习", en: "Due for review" }) : copy({ zh: "继续学习", en: "Up next" })}
            {chapter ? ` · ${String(chapterIndex + 1).padStart(2, "0")} ${chapter.name}` : ""}
          </p>
          <h2>{heading}</h2>
          {chapter ? (
            <p>
              {type ? <span className="study-tag">{copy(type)}</span> : null}
              {copy({ zh: `本章共 ${chapter.total} 个知识点，已掌握 ${chapter.mastered} 个`, en: `${chapter.mastered} of ${chapter.total} mastered in this chapter` })}
            </p>
          ) : null}
          <div className="study-hero-actions">
            <Link href={primary.href} prefetch={false} onClick={primary.onClick} className="study-button is-primary">
              {copy(primary.label)}
              <ArrowRight size={16} aria-hidden />
            </Link>
            {primary.href !== topicHref(current) ? (
              <Link href={topicHref(current)} prefetch={false} className="study-button">
                {copy({ zh: "课程大纲", en: "Course outline" })}
              </Link>
            ) : null}
          </div>
        </div>
        <div className="study-hero-ring">
          <div style={{ "--done": `${total ? (mastered / total) * 100 : 0}%` } as CSSProperties}>
            <span>
              {mastered}
              <small> / {total}</small>
            </span>
          </div>
          {copy({ zh: "已掌握", en: "mastered" })}
        </div>
      </section>

      {map.modules.length ? (
        <>
          <div className="study-spine" style={{ gridTemplateColumns: `repeat(${map.modules.length}, 1fr)` }}>
            {map.modules.map((item) => (
              <div key={item.id} title={`${item.name} ${item.mastered}/${item.total}`} className={item.id === chapter?.id ? "is-current" : ""}>
                <i style={{ width: `${item.total ? (item.mastered / item.total) * 100 : 0}%` }} />
              </div>
            ))}
          </div>
          <div className="study-spine-labels">
            <span>01 {map.modules[0].name}</span>
            <span>
              {String(map.modules.length).padStart(2, "0")} {map.modules.at(-1)?.name}
            </span>
          </div>
        </>
      ) : null}

      <div className="study-today-cols">
        <section className="study-box" aria-labelledby="study-today-reviews">
          <div className="study-box-head">
            <h2 id="study-today-reviews">
              {copy({ zh: "今日复习", en: "Reviews today" })} <span>{due.length}</span>
            </h2>
          </div>
          {due.length ? (
            <ul>
              {due.map(({ topic, review }) => (
                <li key={`${topic.path_id}:${review.id}`} className="study-row">
                  <i aria-hidden />
                  <span>
                    {review.knowledge_point_name}
                    <small>{topic.name}</small>
                  </span>
                  <Link href={newSessionHref(topic, "review")} prefetch={false} onClick={() => startReview([review])} className="study-button is-small">
                    {copy({ zh: "复习", en: "Review" })}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="study-box-empty">
              {Number.isFinite(nextDue)
                ? copy({
                    zh: `今天没有到期的。下一次在 ${new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(nextDue * 1000)}。`,
                    en: `Nothing is due. The next one is on ${new Intl.DateTimeFormat("en", { month: "long", day: "numeric" }).format(nextDue * 1000)}.`,
                  })
                : copy({ zh: "掌握一个知识点后，它会按遗忘规律回到这里。", en: "A point comes back here on schedule once you master it." })}
            </p>
          )}
        </section>

        <section className="study-box" aria-labelledby="study-today-week">
          <div className="study-box-head">
            <h2 id="study-today-week">{copy({ zh: "本周", en: "This week" })}</h2>
            <span>{copy({ zh: `学了 ${touched.size} 个知识点`, en: `${touched.size} points studied` })}</span>
          </div>
          <div className="study-week">
            {WEEKDAYS.map((day, index) => (
              <div key={index} className={index === today ? "is-today" : ""}>
                <i className={perDay[index] >= 3 ? "is-busy" : perDay[index] ? "is-active" : ""} />
                {copy(day)}
              </div>
            ))}
          </div>
          {masteredThisWeek.length ? (
            <ul>
              {masteredThisWeek.map((id) => (
                <li key={id} className="study-row">
                  <span>{names.get(id)}</span>
                  <em className="study-tag is-done">{copy({ zh: "已掌握", en: "Mastered" })}</em>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>

      {topics.length > 1 ? (
        <section className="study-box" aria-labelledby="study-today-courses">
          <div className="study-box-head">
            <h2 id="study-today-courses">{copy({ zh: "其他课程", en: "Other courses" })}</h2>
          </div>
          <ul>
            {topics.slice(1).map((topic) => (
              <li key={topic.path_id} className="study-row">
                <Link href={topicHref(topic)} prefetch={false}>
                  {topic.name}
                </Link>
                <small>
                  {topic.map.counts.mastered} / {topic.map.counts.total}
                </small>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
