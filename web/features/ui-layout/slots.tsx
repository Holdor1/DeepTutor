"use client";

import { useUiLayout } from "@/hooks/useUiLayout";
import type { UiLayout } from "@/lib/ui-layout";
import { modernSlots } from "./modern";
import { studySlots } from "./study";
import type {
  SidebarShellProps,
  StudyLessonProps,
  StudyOutlineProps,
  UiLayoutSlots,
} from "./types";

const UI_LAYOUT_SLOTS: Record<UiLayout, UiLayoutSlots> = {
  modern: modernSlots,
  study: studySlots,
};

function useSlots(): UiLayoutSlots {
  return UI_LAYOUT_SLOTS[useUiLayout()];
}

// Shared code renders these and never the variants' components directly.

export function LayoutSidebarShell(props: SidebarShellProps) {
  const { SidebarShell } = useSlots();
  return <SidebarShell {...props} />;
}

export function LayoutPageBar() {
  const { PageBar } = useSlots();
  return PageBar ? <PageBar /> : null;
}

export function LayoutLearningHome() {
  const { LearningHome } = useSlots();
  return <LearningHome />;
}

export function LayoutStudyOutline(props: StudyOutlineProps) {
  const { StudyOutline } = useSlots();
  return <StudyOutline {...props} />;
}

export function LayoutStudyLessonHead(props: StudyLessonProps) {
  const { StudyLessonHead } = useSlots();
  return StudyLessonHead ? <StudyLessonHead {...props} /> : null;
}

export function LayoutStudyLessonAids(props: StudyLessonProps) {
  const { StudyLessonAids } = useSlots();
  return StudyLessonAids ? <StudyLessonAids {...props} /> : null;
}

export function LayoutStudySourcePanel(props: StudyLessonProps) {
  const { StudySourcePanel } = useSlots();
  return StudySourcePanel ? <StudySourcePanel {...props} /> : null;
}
