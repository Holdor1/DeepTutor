import dynamic from "next/dynamic";
import { modernSlots } from "../modern";
import type { UiLayoutSlots } from "../types";
import { StudyCourseOutline } from "./StudyCourseOutline";
import { StudyLessonAids } from "./StudyLessonAids";
import { StudyLessonHead } from "./StudyLessonHead";
import { StudySidebarShell } from "./StudySidebarShell";
import { StudySourcePanel } from "./StudySourcePanel";

/**
 * The study UI: its own navigation, home page and lesson screen. Every page it
 * does not replace is modern's.
 */
export const studySlots: UiLayoutSlots = {
  ...modernSlots,
  SidebarShell: StudySidebarShell,
  LearningHome: dynamic(() => import("./StudyToday").then((module) => module.StudyToday)),
  StudyOutline: StudyCourseOutline,
  StudyLessonHead,
  StudyLessonAids,
  StudySourcePanel,
};
