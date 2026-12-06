import type {
  ParsedWhiteboardEvent,
  WhiteboardBeatPayload,
  WhiteboardCheckpoint,
  WhiteboardClearPayload,
} from "./types";

interface EventLike {
  type?: string;
  metadata?: Record<string, unknown> | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Extract structured blackboard updates from existing StreamEvent envelopes
 * (Protocol v2.0 compatible: PROGRESS trace_kind + TOOL_RESULT whiteboard_patch).
 */
export function parseWhiteboardEvent(event: EventLike | null | undefined): ParsedWhiteboardEvent | null {
  if (!event || typeof event !== "object") return null;
  const meta = asRecord(event.metadata);
  if (!meta) return null;

  const traceKind = typeof meta.trace_kind === "string" ? meta.trace_kind : "";
  if (event.type === "progress") {
    if (traceKind === "whiteboard_beat") {
      const wb = asRecord(meta.whiteboard);
      if (wb && typeof wb.board_id === "string" && Array.isArray(wb.ops)) {
        return { kind: "beat", payload: wb as unknown as WhiteboardBeatPayload };
      }
    }
    if (traceKind === "whiteboard_clear") {
      const wb = asRecord(meta.whiteboard);
      if (wb && typeof wb.board_id === "string" && typeof wb.mode === "string") {
        return { kind: "clear", payload: wb as unknown as WhiteboardClearPayload };
      }
    }
    if (traceKind === "whiteboard_checkpoint") {
      const cp = asRecord(meta.whiteboard_checkpoint);
      if (cp && typeof cp.board_id === "string" && typeof cp.checkpoint_id === "string") {
        return { kind: "checkpoint", payload: cp as unknown as WhiteboardCheckpoint };
      }
    }
  }

  if (event.type === "tool_result") {
    const toolMeta = asRecord(meta.tool_metadata);
    const patch = asRecord(meta.whiteboard_patch) ?? asRecord(toolMeta?.whiteboard_patch);
    if (patch && typeof patch.board_id === "string") {
      return {
        kind: "patch",
        payload: {
          board_id: patch.board_id,
          title: typeof patch.title === "string" ? patch.title : undefined,
          layout: typeof patch.layout === "string" ? (patch.layout as WhiteboardBeatPayload["layout"]) : undefined,
          from_revision: Number(patch.from_revision ?? 0),
          to_revision: Number(patch.to_revision ?? 0),
        },
      };
    }
    const cp = asRecord(meta.whiteboard_checkpoint) ?? asRecord(toolMeta?.whiteboard_checkpoint);
    if (cp && typeof cp.board_id === "string" && typeof cp.checkpoint_id === "string") {
      return { kind: "checkpoint", payload: cp as unknown as WhiteboardCheckpoint };
    }
  }

  return null;
}
