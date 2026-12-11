"use client";

import { useEffect, useState } from "react";
import type { MessageItem } from "@/features/chat/ChatStateAdapter";
import { formatTurnDuration, getTurnDurationSeconds } from "@/lib/trace-timing";
import type { StudyLessonProps } from "../types";
import { useCopy, type Copy } from "./copy";
import { waitProgress, type WaitStep } from "./lesson";

/** Each one is sent as the learner's own message, exactly as written here. */
const QUICK: { label: Copy; message: Copy }[] = [
  {
    label: { zh: "讲简单点", en: "Simpler" },
    message: { zh: "刚才的讲解再讲简单一点。", en: "Explain that again more simply." },
  },
  {
    label: { zh: "举个例子", en: "An example" },
    message: { zh: "举一个具体的例子。", en: "Give me a concrete example." },
  },
  {
    label: { zh: "直接考我", en: "Test me" },
    message: { zh: "直接出题考我。", en: "Test me on this now." },
  },
  {
    label: { zh: "我已经会了", en: "I know this" },
    message: {
      zh: "这个知识点我已经会了，请直接评估，通过就学下一个。",
      en: "I already know this. Assess me now and move on if I pass.",
    },
  },
];

const ORDER: WaitStep[] = ["start", "work", "write"];

/** What a running turn is doing and how long it has taken: a turn here runs for minutes. */
function WaitStrip({ message }: { message: MessageItem }) {
  const copy = useCopy();
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const { step, grading } = waitProgress(message);
  const labels: Record<WaitStep, Copy> = {
    start: { zh: "查看进度", en: "Checking progress" },
    work: grading ? { zh: "核对并评分", en: "Checking your answer" } : { zh: "读原书备课", en: "Reading the source" },
    write: { zh: "写回答", en: "Writing" },
  };
  const elapsed = getTurnDurationSeconds(message.events ?? [], now, true, message.trace);
  const at = ORDER.indexOf(step);

  return (
    <div className="study-wait" role="status">
      {ORDER.map((name, index) => (
        <span key={name} className={index < at ? "is-done" : index === at ? "is-on" : ""}>
          <i aria-hidden />
          {copy(labels[name])}
        </span>
      ))}
      <em>
        {elapsed === null ? "" : copy({ zh: `已等 ${formatTurnDuration(elapsed)} · `, en: `${formatTurnDuration(elapsed)} so far · ` })}
        {copy({ zh: "通常 1–3 分钟", en: "usually 1–3 minutes" })}
      </em>
    </div>
  );
}

/** Above the composer: the wait while a turn runs, and one-press replies between turns. */
export function StudyLessonAids({ mode, messages, isStreaming, onSend }: StudyLessonProps) {
  const copy = useCopy();
  const last = messages.at(-1);
  const waiting = isStreaming && last?.role === "assistant";
  const quick = mode === "study" && messages.length > 0;
  if (!waiting && !quick) return null;

  return (
    <div className="study-aids">
      {waiting ? <WaitStrip message={last} /> : null}
      {quick ? (
        <div className="study-quick">
          {QUICK.map((item) => (
            <button key={item.label.en} type="button" disabled={isStreaming} onClick={() => onSend(copy(item.message))}>
              {copy(item.label)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
