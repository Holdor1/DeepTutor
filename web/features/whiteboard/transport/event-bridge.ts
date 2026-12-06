import { parseWhiteboardEvent } from "../model/parse-whiteboard-event";
import type { ParsedWhiteboardEvent } from "../model/types";

export const WHITEBOARD_STREAM_EVENT = "dt:whiteboard-event";

export interface WhiteboardEventEnvelope {
  sessionKey: string;
  event: ParsedWhiteboardEvent;
}

/**
 * Tiny static seam called by ChatStateAdapter.handleRunnerEvent.
 * Dispatches a CustomEvent so /chat never pulls the canvas/layout bundle eagerly.
 */
export function forwardWhiteboardEvent(
  sessionKey: string,
  rawEvent: { type?: string; metadata?: Record<string, unknown> | null } | null | undefined,
): ParsedWhiteboardEvent | null {
  const parsed = parseWhiteboardEvent(rawEvent);
  if (!parsed || typeof window === "undefined") return parsed;
  window.dispatchEvent(
    new CustomEvent<WhiteboardEventEnvelope>(WHITEBOARD_STREAM_EVENT, {
      detail: { sessionKey, event: parsed },
    }),
  );
  return parsed;
}
