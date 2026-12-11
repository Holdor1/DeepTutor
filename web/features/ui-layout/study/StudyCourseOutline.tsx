"use client";

import { ArrowRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { useState } from "react";
import type { StudyOutlineProps } from "../types";
import { useCopy } from "./copy";
import { focusPoint } from "./lesson";

/**
 * The course outline beside a lesson: every chapter with how much of it is
 * mastered, and the knowledge points of the chapter being studied.
 */
export function StudyCourseOutline({
  topic,
  currentPointId,
  justMasteredId,
  collapsed,
  onToggleCollapsed,
  messages,
  onSend,
}: StudyOutlineProps) {
  const copy = useCopy();
  const focus = focusPoint(topic, messages, currentPointId);
  // A chapter is open because it is being studied, or because it was opened by hand.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  // Pressing a point only offers to study it: a turn takes minutes, so a stray click must not start one.
  const [picked, setPicked] = useState("");
  const title = copy({ zh: "大纲", en: "Outline" });

  if (collapsed) {
    return (
      <button type="button" className="study-outline is-collapsed" onClick={onToggleCollapsed} aria-label={copy({ zh: "展开大纲", en: "Show outline" })}>
        <ChevronsRight size={16} aria-hidden />
        <span>{title}</span>
      </button>
    );
  }

  return (
    <nav className="study-outline" aria-label={title}>
      <div className="study-outline-head">
        <span>{title}</span>
        <span>
          {copy({ zh: `${topic.map.modules.length} 章`, en: `${topic.map.modules.length} chapters` })}
          <button type="button" onClick={onToggleCollapsed} aria-label={copy({ zh: "收起大纲", en: "Hide outline" })}>
            <ChevronsLeft size={14} aria-hidden />
          </button>
        </span>
      </div>
      {topic.map.modules.map((module, index) => {
        const open = toggled[module.id] ?? module.id === focus?.module.id;
        const done = module.total > 0 && module.mastered === module.total;
        return (
          <section key={module.id}>
            <button
              type="button"
              className={`study-chapter${open ? " is-open" : ""}${done ? " is-done" : ""}`}
              aria-expanded={open}
              onClick={() => setToggled((previous) => ({ ...previous, [module.id]: !open }))}
            >
              <span className="study-chapter-no">{String(index + 1).padStart(2, "0")}</span>
              <span className="study-chapter-name">{module.name}</span>
              <span className="study-chapter-count">
                {module.mastered}/{module.total}
              </span>
            </button>
            {open ? (
              <>
                <div className="study-chapter-bar" aria-hidden>
                  <i style={{ width: `${module.total ? (module.mastered / module.total) * 100 : 0}%` }} />
                </div>
                <ul>
                  {module.knowledge_points.map((point) => {
                    const current = point.id === focus?.point.id;
                    const state = `${point.status === "mastered" ? " is-mastered" : point.status === "learning" ? " is-learning" : ""}${current ? " is-current" : ""}`;
                    return (
                      <li
                        key={point.id}
                        className={`study-point${state}${point.id === justMasteredId ? " mastery-just-mastered-row" : ""}`}
                        aria-current={current ? "step" : undefined}
                      >
                        <button type="button" aria-expanded={picked === point.id} onClick={() => setPicked(picked === point.id ? "" : point.id)}>
                          <i aria-hidden />
                          {point.name}
                        </button>
                        {picked === point.id ? (
                          <button
                            type="button"
                            className="study-point-go"
                            onClick={() => {
                              const sent = onSend(
                                copy({
                                  zh: `我想现在学「${point.name}」这个知识点，直接开始讲。`,
                                  en: `I want to study “${point.name}” now. Start teaching it.`,
                                }),
                              );
                              if (sent) setPicked("");
                            }}
                          >
                            {point.status === "mastered" ? copy({ zh: "再讲一遍", en: "Teach it again" }) : copy({ zh: "学这个知识点", en: "Study this point" })}
                            <ArrowRight size={13} aria-hidden />
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}
          </section>
        );
      })}
    </nav>
  );
}
