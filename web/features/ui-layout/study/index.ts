import { modernSlots } from "../modern";
import type { UiLayoutSlots } from "../types";
import { StudySidebarShell } from "./StudySidebarShell";

/** A personal-fork layout: its own navigation shell over modern's pages. */
export const studySlots: UiLayoutSlots = {
  ...modernSlots,
  SidebarShell: StudySidebarShell,
};
