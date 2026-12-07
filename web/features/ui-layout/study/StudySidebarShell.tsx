"use client";

// Study UI — a personal-fork layout. The navigation follows the order of a
// study session (today → courses → review → materials → tools) instead of the
// product's feature list, and steps back to a narrow rail while a lesson is
// open. Pages keep modern's styling; only this shell is its own.

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  LayoutGrid,
  Library,
  MessageCircle,
  NotebookPen,
  RotateCcw,
  Settings,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSidebarDrawer } from "@/components/layout/AppShell";
import { useDevice } from "@/hooks/useDevice";
import { LEARNING_HUB, MASTERY_HOME, PRACTICE_HOME } from "@/lib/learning-routes";
import { masteryPathIdOf } from "@/lib/mastery-session";
import type { SidebarShellProps } from "../types";

interface Copy {
  zh: string;
  en: string;
}

interface StudyNavItem {
  href: string;
  icon: LucideIcon;
  label: Copy;
  /** Two-character name for the rail; the full label when absent. */
  short?: Copy;
}

const NAV_GROUPS: { label: Copy; items: StudyNavItem[] }[] = [
  {
    label: { zh: "学习", en: "Learn" },
    items: [
      { href: LEARNING_HUB, icon: Sun, label: { zh: "今日", en: "Today" } },
      {
        href: MASTERY_HOME,
        icon: BookOpen,
        label: { zh: "我的课程", en: "My courses" },
        short: { zh: "课程", en: "Courses" },
      },
      { href: PRACTICE_HOME, icon: RotateCcw, label: { zh: "复习", en: "Review" } },
    ],
  },
  {
    label: { zh: "资料", en: "Materials" },
    items: [
      {
        href: "/knowledge-bases",
        icon: Library,
        label: { zh: "资料库", en: "Library" },
        short: { zh: "资料", en: "Library" },
      },
      { href: "/co-writer", icon: NotebookPen, label: { zh: "笔记", en: "Notes" } },
    ],
  },
  {
    label: { zh: "工具", en: "Tools" },
    items: [
      {
        href: "/chat",
        icon: MessageCircle,
        label: { zh: "自由问答", en: "Ask anything" },
        short: { zh: "问答", en: "Ask" },
      },
      { href: "/space", icon: LayoutGrid, label: { zh: "更多", en: "More" } },
    ],
  },
];

const SETTINGS_ITEM: StudyNavItem = {
  href: "/settings",
  icon: Settings,
  label: { zh: "设置", en: "Settings" },
};

const ALL_ITEMS = [...NAV_GROUPS.flatMap((group) => group.items), SETTINGS_ITEM];

/** An open lesson, book, reader or video: the page needs the width. */
const STUDY_VIEW =
  /^\/learning\/(?:(?:mastery|books|watching)\/[^/]+|reading\/(?!folders\/|materials$)[^/]+)/;

const RECENT_LIMIT = 4;

/** The entry a path belongs to: the longest href that contains it. */
function activeHref(pathname: string): string {
  let match = "";
  for (const { href } of ALL_ITEMS) {
    if ((pathname === href || pathname.startsWith(`${href}/`)) && href.length > match.length) {
      match = href;
    }
  }
  return match;
}

export function StudySidebarShell({
  sessions = [],
  activeSessionId = null,
  showSessions = false,
  onSelectSession,
  masteryTopics = [],
  footerSlot,
}: SidebarShellProps) {
  const pathname = usePathname() ?? "";
  const { i18n } = useTranslation();
  const { isMobile } = useDevice();
  const drawer = useSidebarDrawer();

  const zh = (i18n?.language ?? "").startsWith("zh");
  const say = (copy: Copy) => (zh ? copy.zh : copy.en);
  // The drawer is already out of the way when closed, so it never shrinks.
  const rail = !isMobile && STUDY_VIEW.test(pathname);
  const current = activeHref(pathname);

  const topicNames = new Map(masteryTopics.map((topic) => [topic.path_id, topic.name]));
  const recent = showSessions
    ? sessions
        .filter(
          (session) =>
            masteryPathIdOf(session) &&
            !session.preferences?.archived &&
            !session.preferences?.parent_session_id,
        )
        .sort((a, b) => b.updated_at - a.updated_at)
        .slice(0, RECENT_LIMIT)
    : [];

  const renderItem = (item: StudyNavItem) => {
    const active = item.href === current;
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        aria-current={active ? "page" : undefined}
        onClick={() => drawer?.close()}
        className={`study-item${active ? " is-active" : ""}`}
      >
        <item.icon size={17} strokeWidth={1.7} />
        <span>{say(rail && item.short ? item.short : item.label)}</span>
      </Link>
    );
  };

  return (
    <aside className={`study-nav${rail ? " is-rail" : ""}`}>
      <Link href={LEARNING_HUB} prefetch={false} className="study-brand" aria-label={say({ zh: "书房", en: "Study" })}>
        <i aria-hidden>学</i>
        {!rail && <span>{say({ zh: "书房", en: "Study" })}</span>}
      </Link>

      <nav className="study-scroll">
        {NAV_GROUPS.map((group) => (
          <div key={group.label.en} className="study-group">
            {!rail && <div className="study-group-label">{say(group.label)}</div>}
            {group.items.map(renderItem)}
          </div>
        ))}

        {!rail && recent.length > 0 && onSelectSession && (
          <div className="study-group">
            <div className="study-group-label">{say({ zh: "最近学习", en: "Recent" })}</div>
            {recent.map((session) => {
              const topic = topicNames.get(masteryPathIdOf(session)) ?? "";
              const title = session.title?.trim() || topic || say({ zh: "学习会话", en: "Study session" });
              return (
                <button
                  key={session.session_id}
                  type="button"
                  onClick={() => {
                    drawer?.close();
                    void onSelectSession(session.session_id);
                  }}
                  className={`study-recent${session.session_id === activeSessionId ? " is-active" : ""}`}
                >
                  <span className="study-recent-title">{title}</span>
                  {topic && topic !== title && <span className="study-recent-topic">{topic}</span>}
                </button>
              );
            })}
          </div>
        )}
      </nav>

      <div className="study-foot">
        {typeof footerSlot === "function" ? footerSlot(rail) : footerSlot}
        {renderItem(SETTINGS_ITEM)}
      </div>
    </aside>
  );
}
