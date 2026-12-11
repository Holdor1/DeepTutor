"use client";

import { Check } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { apiFetch, apiUrl } from "@/lib/api";
import { fetchObjectiveReport } from "@/lib/learning-api";
import type { StudyLessonProps } from "../types";
import { KNOWLEDGE_TYPES, useCopy, type Copy } from "./copy";
import { conversationProgress, focusPoint } from "./lesson";

const STEPS: Copy[] = [
  { zh: "讲解", en: "Explain" },
  { zh: "检验", en: "Check" },
  { zh: "掌握", en: "Mastered" },
];

/** Actions that mean the path wants an answer from the learner before anything else. */
const TESTING_ACTIONS = new Set(["probe", "practice", "assess", "answer_pending"]);

/** What the path has on record for one point, refetched whenever the path changes. */
function useRecord(pathId: string, pointId: string, revision: number) {
  const [record, setRecord] = useState({ pointId: "", explained: false, tested: false });
  useEffect(() => {
    if (!pointId) return;
    const controller = new AbortController();
    fetchObjectiveReport(pathId, pointId, { cache: "no-store", signal: controller.signal })
      .then((report) =>
        setRecord({
          pointId,
          explained: Boolean(report.explained),
          tested: report.attempts.length > 0 || (report.evidence_count ?? 0) > 0,
        }),
      )
      // The strip then shows what the conversation alone can tell.
      .catch(() => undefined);
    return () => controller.abort();
  }, [pathId, pointId, revision]);
  return record.pointId === pointId ? record : { explained: false, tested: false };
}

/**
 * Keeps the next few lessons of this course prepared on the server: asked when
 * the lesson opens and after every turn that moved the path on, so the learner
 * reaches a point after its lesson is ready rather than waiting for it.
 */
function usePrepareAhead(pathId: string, revision: number, isStreaming: boolean) {
  useEffect(() => {
    if (isStreaming || !pathId) return;
    void apiFetch(apiUrl(`/api/course-builder/ahead/${encodeURIComponent(pathId)}`), { method: "POST" })
      // Without it the tutor still prepares each lesson in its own turn.
      .catch(() => undefined);
  }, [pathId, revision, isStreaming]);
}

/** Where the lesson stands on the point being studied: explain, check, mastered. */
export function StudyLessonHead({ topic, pointId, mode, messages, isStreaming }: StudyLessonProps) {
  const copy = useCopy();
  usePrepareAhead(topic.path_id, topic.path_revision, isStreaming);
  const focus = focusPoint(topic, messages, pointId);
  const record = useRecord(topic.path_id, focus?.point.id ?? "", topic.path_revision);
  if (mode !== "study" || !focus) return null;

  const { point, module, moduleIndex } = focus;
  const said = conversationProgress(messages, point.id);
  const mastered = point.status === "mastered";
  const explained = record.explained || said.taught;
  const tested = record.tested || said.tested || point.status === "learning";
  const asksFirst = topic.next.knowledge_point_id === point.id && TESTING_ACTIONS.has(topic.next.action);
  // The step in progress; past the last one once the point is mastered.
  const active = mastered ? 3 : explained || tested || asksFirst ? 1 : 0;
  const type = KNOWLEDGE_TYPES[point.type];

  return (
    <header className="study-lesson-head">
      <ol className="study-steps">
        {STEPS.map((step, index) => {
          const done = mastered || (index === 0 && explained);
          return (
            <Fragment key={step.en}>
              {index > 0 ? <li className="study-steps-rule" aria-hidden /> : null}
              <li className={done ? "is-done" : index === active ? "is-on" : ""} aria-current={index === active ? "step" : undefined}>
                <i>{done ? <Check size={12} strokeWidth={3} aria-hidden /> : index + 1}</i>
                {copy(step)}
              </li>
            </Fragment>
          );
        })}
      </ol>
      <h1>{point.name}</h1>
      <p>
        {String(moduleIndex + 1).padStart(2, "0")} {module.name}
        {type ? ` · ${copy(type)}` : ""}
        {` · ${copy({ zh: `本章已掌握 ${module.mastered}/${module.total}`, en: `${module.mastered}/${module.total} mastered in this chapter` })}`}
      </p>
    </header>
  );
}
