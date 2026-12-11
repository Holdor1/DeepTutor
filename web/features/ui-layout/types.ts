import type { ComponentType, ReactNode } from "react";
import type { MessageItem } from "@/features/chat/ChatStateAdapter";
import type { MasteryTopic, MasteryTopicLabel } from "@/lib/learning-api";
import type { MasteryMode } from "@/lib/mastery-mode";
import type { ReadingCollectionLabel } from "@/lib/reading-workspace-api";
import type { SessionOrganizationPatch, SessionSummary } from "@/lib/session-api";

export interface SidebarShellProps {
  sessions?: SessionSummary[];
  activeSessionId?: string | null;
  /** Conversations the caller is streaming right now; they sort to the top. */
  liveSessionIds?: ReadonlySet<string>;
  loadingSessions?: boolean;
  showSessions?: boolean;
  /** Clicking the Chat nav item resets to a fresh session via this handler. */
  onNewChat?: () => void;
  onSelectSession?: (sessionId: string) => void | Promise<void>;
  onRenameSession?: (sessionId: string, title: string) => void | Promise<void>;
  onDeleteSession?: (sessionId: string) => void | Promise<void>;
  /** Topic labels for grouping mastery study conversations under their path. */
  masteryTopics?: MasteryTopicLabel[];
  /** Collection labels for grouping reading conversations under their shelf. */
  readingCollections?: ReadingCollectionLabel[];
  onOrganizeSession?: (
    sessionId: string,
    patch: SessionOrganizationPatch,
  ) => void | Promise<void>;
  /**
   * Footer content rendered below the nav. Pass a render function to receive
   * the current ``collapsed`` state so footer items (e.g. Admin / Sign out) can
   * switch to their icon-only variant when the rail is collapsed.
   */
  footerSlot?: ReactNode | ((collapsed: boolean) => ReactNode);
}

/** What the study screen hands every slot it renders around the conversation. */
export interface StudyLessonProps {
  topic: MasteryTopic;
  /** The knowledge point the path says comes next. */
  pointId: string;
  pointName: string;
  mode: MasteryMode;
  messages: MessageItem[];
  isStreaming: boolean;
  /** Sends a message for the learner; false when a turn cannot start now. */
  onSend: (text: string) => boolean;
}

export interface StudyOutlineProps {
  topic: MasteryTopic;
  /** The waypoint the path says comes next — highlighted, never a link. */
  currentPointId: string;
  /** Knowledge point that just cleared its gate, for the arrival animation. */
  justMasteredId?: string | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** The conversation, for a variant that reads where the tutor actually is. */
  messages: MessageItem[];
  /** Sends a message for the learner; false when a turn cannot start now. */
  onSend: (text: string) => boolean;
}

/*
 * Everything that differs between the two product UIs, in three layers:
 *
 * - Slots  (`slots.tsx`)  — components that differ wholesale.
 * - Tokens (`tokens.ts`)  — copy that differs; a leaf, safe to import anywhere.
 * - CSS    (`<variant>/*.css`) — custom properties on <html data-ui-layout>.
 *
 * Shared code renders a slot or reads a token and never asks which layout is
 * active. A difference that is not expressed here does not exist: to change
 * something for one UI only, add a slot or token, or fork the component into
 * that variant's folder — never branch on the layout inside a shared component.
 */

export interface UiLayoutSlots {
  /** Workspace + utility sidebar. Receives what both route groups pass. */
  SidebarShell: ComponentType<SidebarShellProps>;
  /** `/learning` page body. */
  LearningHome: ComponentType;
  /** Location bar above section index pages, or none. */
  PageBar: ComponentType | null;
  /** The outline rail beside a study conversation. */
  StudyOutline: ComponentType<StudyOutlineProps>;
  /** A fixed strip above the study transcript, or none. */
  StudyLessonHead: ComponentType<StudyLessonProps> | null;
  /** What sits directly above the study composer, or none. */
  StudyLessonAids: ComponentType<StudyLessonProps> | null;
  /** A column to the right of the study conversation, or none. */
  StudySourcePanel: ComponentType<StudyLessonProps> | null;
}

export interface UiLayoutTokens {
  /** i18n keys for copy the two UIs name differently. */
  labels: {
    /** The /space hub and its back links. */
    space: string;
    /** The /learning hub and its back links. */
    learning: string;
    /** The default chat capability in the mode picker. */
    defaultCapability: string;
  };
}
