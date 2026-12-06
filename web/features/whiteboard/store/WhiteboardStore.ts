import { apiFetch } from "@/lib/api";
import type {
  LayoutMode,
  ParsedWhiteboardEvent,
  StudentStroke,
  WhiteboardBeatPayload,
  WhiteboardCheckpoint,
  WhiteboardElement,
  WhiteboardOp,
  WhiteboardTheme,
} from "../model/types";
import {
  WHITEBOARD_STREAM_EVENT,
  type WhiteboardEventEnvelope,
} from "../transport/event-bridge";

const MAX_SESSIONS = 12;

export interface WhiteboardSessionState {
  sessionKey: string;
  boardId: string;
  title: string;
  layout: LayoutMode;
  revision: number;
  beats: WhiteboardBeatPayload[];
  checkpoints: WhiteboardCheckpoint[];
  studentStrokes: StudentStroke[];
  theme: WhiteboardTheme;
  hydrated: boolean;
  loading: boolean;
  /** Incremented whenever live beats arrive so UI can auto-play new beats. */
  liveArrivalSeq: number;
}

type Listener = () => void;

function createEmptyState(sessionKey: string, boardId = ""): WhiteboardSessionState {
  return {
    sessionKey,
    boardId,
    title: "",
    layout: "flow_tb",
    revision: 0,
    beats: [],
    checkpoints: [],
    studentStrokes: [],
    theme: "whiteboard",
    hydrated: false,
    loading: false,
    liveArrivalSeq: 0,
  };
}

/**
 * Deterministically replay beats[0..upToBeatIndex] into a clean element list.
 * Used for both initial render and timeline scrubber seeking.
 */
export function materializeElementsAtBeat(
  beats: WhiteboardBeatPayload[],
  upToBeatIndex: number,
): { elements: WhiteboardElement[]; layout: LayoutMode; elementBeatMap: Map<string, number> } {
  const map = new Map<string, WhiteboardElement>();
  const order: string[] = [];
  const elementBeatMap = new Map<string, number>();
  let layout: LayoutMode = "flow_tb";

  const maxIdx = Math.min(upToBeatIndex, beats.length - 1);
  for (let i = 0; i <= maxIdx; i++) {
    const beat = beats[i];
    if (!beat) continue;
    if (beat.replaced) {
      map.clear();
      order.length = 0;
      elementBeatMap.clear();
    }
    if (beat.layout) layout = beat.layout;
    for (const op of beat.ops || []) {
      applySingleOp(op, i, map, order, elementBeatMap);
    }
  }

  const elements: WhiteboardElement[] = [];
  for (const id of order) {
    const el = map.get(id);
    if (el) elements.push(el);
  }
  return { elements, layout, elementBeatMap };
}

function applySingleOp(
  op: WhiteboardOp,
  beatIndex: number,
  map: Map<string, WhiteboardElement>,
  order: string[],
  elementBeatMap: Map<string, number>,
): void {
  if (op.op === "add" && op.element?.id) {
    if (!map.has(op.element.id)) order.push(op.element.id);
    map.set(op.element.id, op.element);
    elementBeatMap.set(op.element.id, beatIndex);
    return;
  }
  if (op.op === "update" && op.target_id && op.patch) {
    const prev = map.get(op.target_id);
    if (prev) {
      map.set(op.target_id, { ...prev, ...op.patch, id: prev.id, kind: prev.kind });
    }
    return;
  }
  if (op.op === "remove" && op.target_id) {
    map.delete(op.target_id);
    return;
  }
  if (op.op === "reveal_formula_step" && op.target_id) {
    const prev = map.get(op.target_id);
    if (prev && prev.kind === "formula") {
      const steps = prev.steps || [];
      const count =
        typeof op.step_index === "number" ? op.step_index + 1 : steps.length;
      map.set(op.target_id, {
        ...prev,
        revealed_steps: Math.min(steps.length, Math.max(1, count)),
      });
    }
    return;
  }
  if (op.op === "highlight" && op.element?.id) {
    if (!map.has(op.element.id)) order.push(op.element.id);
    map.set(op.element.id, op.element);
    elementBeatMap.set(op.element.id, beatIndex);
    return;
  }
  if (op.op === "clear_ephemeral") {
    for (const [id, el] of Array.from(map.entries())) {
      if (el.kind === "highlight_ring" && el.ephemeral !== false) {
        map.delete(id);
      }
    }
  }
}

class WhiteboardStoreManager {
  private states = new Map<string, WhiteboardSessionState>();
  private listeners = new Map<string, Set<Listener>>();
  private listeningWindow = false;
  private inflightHydrations = new Map<string, Promise<void>>();

  private ensureWindowListener(): void {
    if (this.listeningWindow || typeof window === "undefined") return;
    this.listeningWindow = true;
    window.addEventListener(WHITEBOARD_STREAM_EVENT, (ev: Event) => {
      const custom = ev as CustomEvent<WhiteboardEventEnvelope>;
      if (!custom.detail?.sessionKey || !custom.detail?.event) return;
      this.applyStreamEvent(custom.detail.sessionKey, custom.detail.event);
    });
  }

  private evictIfNeeded(): void {
    while (this.states.size > MAX_SESSIONS) {
      const oldest = this.states.keys().next().value;
      if (!oldest) break;
      this.states.delete(oldest);
    }
  }

  private emit(sessionKey: string): void {
    const set = this.listeners.get(sessionKey);
    if (!set) return;
    for (const fn of set) fn();
  }

  getSnapshot(sessionKey: string): WhiteboardSessionState {
    this.ensureWindowListener();
    const existing = this.states.get(sessionKey);
    if (existing) return existing;
    const fresh = createEmptyState(sessionKey);
    this.states.set(sessionKey, fresh);
    this.evictIfNeeded();
    return fresh;
  }

  subscribe(sessionKey: string, listener: Listener): () => void {
    this.ensureWindowListener();
    let set = this.listeners.get(sessionKey);
    if (!set) {
      set = new Set();
      this.listeners.set(sessionKey, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.listeners.delete(sessionKey);
    };
  }

  rebindSession(oldKey: string, newKey: string): void {
    if (!oldKey || !newKey || oldKey === newKey) return;
    const prev = this.states.get(oldKey);
    if (!prev) return;
    this.states.delete(oldKey);
    this.states.set(newKey, { ...prev, sessionKey: newKey });
    this.emit(newKey);
  }

  setTheme(sessionKey: string, theme: WhiteboardTheme): void {
    const prev = this.getSnapshot(sessionKey);
    if (prev.theme === theme) return;
    this.states.set(sessionKey, { ...prev, theme });
    this.emit(sessionKey);
  }

  setStudentStrokes(sessionKey: string, strokes: StudentStroke[]): void {
    const prev = this.getSnapshot(sessionKey);
    this.states.set(sessionKey, { ...prev, studentStrokes: strokes });
    this.emit(sessionKey);
    if (prev.boardId) {
      void apiFetch(`/api/whiteboard/boards/${encodeURIComponent(prev.boardId)}/student-strokes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strokes }),
      }).catch(() => {});
    }
  }

  applyStreamEvent(sessionKey: string, parsed: ParsedWhiteboardEvent): void {
    const prev = this.getSnapshot(sessionKey);
    if (parsed.kind === "beat") {
      const beat = parsed.payload;
      if (prev.beats.some((b) => b.beat_id === beat.beat_id || b.revision === beat.revision)) {
        return;
      }
      const nextBeats = [...prev.beats, beat].sort((a, b) => a.revision - b.revision);
      this.states.set(sessionKey, {
        ...prev,
        boardId: beat.board_id,
        title: beat.board_title || beat.title || prev.title,
        layout: beat.layout || prev.layout,
        revision: Math.max(prev.revision, beat.revision),
        beats: nextBeats,
        hydrated: true,
        liveArrivalSeq: prev.liveArrivalSeq + 1,
      });
      this.emit(sessionKey);
      return;
    }

    if (parsed.kind === "clear") {
      const clr = parsed.payload;
      const syntheticOps: WhiteboardOp[] =
        clr.mode === "ephemeral" ? [{ op: "clear_ephemeral" }] : [];
      const clearBeat: WhiteboardBeatPayload = {
        board_id: clr.board_id,
        revision: clr.revision,
        beat_id: clr.beat_id,
        beat_index: prev.beats.length,
        title: clr.mode === "all" ? "New board" : "Clear highlights",
        ops: syntheticOps,
        replaced: clr.mode === "all",
        duration_ms: 400,
      };
      if (prev.beats.some((b) => b.revision === clr.revision)) return;
      this.states.set(sessionKey, {
        ...prev,
        boardId: clr.board_id,
        revision: Math.max(prev.revision, clr.revision),
        beats: [...prev.beats, clearBeat].sort((a, b) => a.revision - b.revision),
        hydrated: true,
        liveArrivalSeq: prev.liveArrivalSeq + 1,
      });
      this.emit(sessionKey);
      return;
    }

    if (parsed.kind === "checkpoint") {
      const cp = parsed.payload;
      if (prev.checkpoints.some((c) => c.checkpoint_id === cp.checkpoint_id)) return;
      this.states.set(sessionKey, {
        ...prev,
        boardId: cp.board_id || prev.boardId,
        checkpoints: [...prev.checkpoints, cp],
      });
      this.emit(sessionKey);
      return;
    }

    if (parsed.kind === "patch") {
      const patch = parsed.payload;
      if (patch.board_id && patch.to_revision > prev.revision) {
        this.states.set(sessionKey, {
          ...prev,
          boardId: patch.board_id,
          title: patch.title || prev.title,
          layout: patch.layout || prev.layout,
        });
        this.emit(sessionKey);
        void this.hydrateSession(sessionKey, true);
      }
    }
  }

  async hydrateSession(sessionKey: string, force = false): Promise<void> {
    if (!sessionKey || sessionKey.startsWith("draft")) return;
    const current = this.getSnapshot(sessionKey);
    if (current.hydrated && !force) return;
    const inflight = this.inflightHydrations.get(sessionKey);
    if (inflight) return inflight;

    this.states.set(sessionKey, { ...current, loading: true });
    this.emit(sessionKey);

    const task = (async () => {
      try {
        const res = await apiFetch(
          `/api/whiteboard/sessions/${encodeURIComponent(sessionKey)}`,
        );
        if (!res.ok) {
          const latest = this.getSnapshot(sessionKey);
          this.states.set(sessionKey, { ...latest, loading: false, hydrated: true });
          this.emit(sessionKey);
          return;
        }
        const data = (await res.json()) as {
          board: {
            board_id: string;
            title?: string;
            layout?: LayoutMode;
            current_revision?: number;
          } | null;
          steps?: WhiteboardBeatPayload[];
          checkpoints?: WhiteboardCheckpoint[];
          student_strokes?: StudentStroke[];
        };
        const latest = this.getSnapshot(sessionKey);
        if (!data.board) {
          this.states.set(sessionKey, { ...latest, loading: false, hydrated: true });
          this.emit(sessionKey);
          return;
        }
        const fetchedSteps = (data.steps || []).filter(
          (step) => Array.isArray(step.ops) || step.replaced,
        );
        const byRev = new Map<number, WhiteboardBeatPayload>();
        for (const step of fetchedSteps) byRev.set(step.revision, step);
        for (const step of latest.beats) byRev.set(step.revision, step);
        const mergedBeats = Array.from(byRev.values()).sort((a, b) => a.revision - b.revision);

        this.states.set(sessionKey, {
          ...latest,
          boardId: data.board.board_id,
          title: data.board.title || latest.title,
          layout: data.board.layout || latest.layout,
          revision: Math.max(Number(data.board.current_revision || 0), latest.revision),
          beats: mergedBeats,
          checkpoints: data.checkpoints || latest.checkpoints,
          studentStrokes: data.student_strokes || latest.studentStrokes,
          hydrated: true,
          loading: false,
        });
        this.emit(sessionKey);
      } catch {
        const latest = this.getSnapshot(sessionKey);
        this.states.set(sessionKey, { ...latest, loading: false, hydrated: true });
        this.emit(sessionKey);
      } finally {
        this.inflightHydrations.delete(sessionKey);
      }
    })();

    this.inflightHydrations.set(sessionKey, task);
    return task;
  }
}

export const whiteboardStore = new WhiteboardStoreManager();
