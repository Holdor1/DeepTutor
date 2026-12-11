import type { MessageItem } from "@/features/chat/ChatStateAdapter";
import type { MapKnowledgePoint, MapModule, MasteryTopic } from "@/lib/learning-api";

export interface FocusPoint {
  point: MapKnowledgePoint;
  module: MapModule;
  /** The module's position in the outline, from 0. */
  moduleIndex: number;
}

function toolCalls(message: MessageItem | undefined) {
  return (message?.events ?? []).filter((event) => event.type === "tool_call");
}

function argPointId(metadata: Record<string, unknown>): string {
  const args = metadata.args as { knowledge_point_id?: unknown } | undefined;
  return typeof args?.knowledge_point_id === "string" ? args.knowledge_point_id : "";
}

/**
 * The knowledge point this conversation is on.
 *
 * The path's own "next" point is only where the tutor would go if nobody said
 * otherwise; a learner can ask for any point, and then every tool call names
 * that one instead. The last point a tool call named is where the tutor is —
 * until it is mastered: the tutor then moves on to the path's next point in
 * the same breath, before any tool call has named it.
 */
export function focusPoint(
  topic: MasteryTopic,
  messages: MessageItem[],
  fallbackId: string,
): FocusPoint | null {
  const byId = new Map<string, FocusPoint>();
  topic.map.modules.forEach((module, moduleIndex) => {
    for (const point of module.knowledge_points) byId.set(point.id, { point, module, moduleIndex });
  });
  const next = byId.get(fallbackId) ?? null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const calls = toolCalls(messages[index]);
    for (let call = calls.length - 1; call >= 0; call -= 1) {
      const named = byId.get(argPointId(calls[call].metadata));
      if (named) return named.point.status === "mastered" && next ? next : named;
    }
  }
  return next;
}

/** Tools that mean the tutor has taught, or tested, a point in this conversation. */
const TEACHING_TOOLS = new Set(["mastery_prepare_lesson", "mastery_note_explained"]);
const TESTING_TOOLS = new Set(["mastery_quiz", "mastery_grade", "mastery_assess"]);

/** What a finished turn in this conversation already did for a point. */
export function conversationProgress(messages: MessageItem[], pointId: string) {
  let taught = false;
  let tested = false;
  for (const message of messages) {
    if (!message.content.trim()) continue;
    for (const call of toolCalls(message)) {
      if (argPointId(call.metadata) !== pointId) continue;
      if (TEACHING_TOOLS.has(call.content)) taught = true;
      if (TESTING_TOOLS.has(call.content)) tested = true;
    }
  }
  return { taught, tested };
}

export type WaitStep = "start" | "work" | "write";

/**
 * How far a running turn has got. A mastery turn is one long "responding"
 * stage, so the tool calls are the only signal there is: nothing slow has been
 * called yet, something slow has, or the answer has started to arrive.
 */
export function waitProgress(message: MessageItem): { step: WaitStep; grading: boolean } {
  const names = toolCalls(message).map((call) => call.content);
  const grading = names.some((name) => name === "mastery_grade" || name === "mastery_assess");
  if (message.content.trim()) return { step: "write", grading };
  const slow = names.some(
    (name) => TEACHING_TOOLS.has(name) || TESTING_TOOLS.has(name) || name === "rag" || name === "read_source",
  );
  return { step: slow ? "work" : "start", grading };
}

export interface SourceDoc {
  /** The knowledge base that holds the file. */
  kb: string;
  /** The file's path inside that knowledge base. */
  path: string;
}

export interface CitedPage extends SourceDoc {
  page: number;
}

const PAGE_AFTER_NAME = /^[`\s,，·:：]*(?:第\s*(\d+)|(?:PDF\s+)?p(?:age|\.)?\s*(\d+))/i;

/**
 * The book pages the tutor named, in the order it named them.
 *
 * A mastery tutor reads its sources privately and cites them in prose —
 * "`03-设计原则.pdf` 第 4 页" — so the pages are read back out of the text,
 * and only for files that really are among the path's materials.
 */
export function citedPages(messages: MessageItem[], docs: SourceDoc[]): CitedPage[] {
  const pages = new Map<string, CitedPage>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const hits: { at: number; cited: CitedPage }[] = [];
    for (const doc of docs) {
      const name = doc.path.split("/").at(-1) ?? doc.path;
      let at = message.content.indexOf(name);
      while (at >= 0) {
        const end = at + name.length;
        const match = PAGE_AFTER_NAME.exec(message.content.slice(end, end + 24));
        const page = Number(match?.[1] ?? match?.[2]);
        if (page > 0) hits.push({ at, cited: { ...doc, page } });
        at = message.content.indexOf(name, end);
      }
    }
    hits.sort((a, b) => a.at - b.at);
    for (const { cited } of hits) {
      const key = `${cited.kb}\n${cited.path}\n${cited.page}`;
      // Named again later: it moves to the end, where the newest citation is.
      pages.delete(key);
      pages.set(key, cited);
    }
  }
  return [...pages.values()];
}
