import type {
  ActivePenTip,
  CameraState,
  DirectorSnapshot,
  DirectorStatus,
  Rect,
  WhiteboardBeatPayload,
} from "../model/types";
import { fitRectToViewport, stepCamera, worldToScreen } from "./camera";
import { colorToMarkerSlot } from "./rough-renderer";

type SnapshotListener = () => void;

function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

/**
 * 60fps Sitor-grade stroke-by-stroke animation + karaoke subtitle + live
 * marker pen + smooth follow-camera director.
 * Pure TypeScript (zero React imports): UI subscribes via useSyncExternalStore
 * while stroke-dashoffset and live marker pen transforms hit DOM refs directly at 60fps.
 */
export class BoardDirector {
  private beats: WhiteboardBeatPayload[] = [];
  private status: DirectorStatus = "idle";
  private activeBeatIndex = 0;
  private elapsedMs = 0;
  private speed = 1.0;
  private paceMode: "continuous" | "step" = "continuous";
  private cameraMode: "follow" | "free" = "follow";
  private camera: CameraState = { x: 24, y: 16, zoom: 1 };
  private targetCamera: CameraState = { x: 24, y: 16, zoom: 1 };
  private viewport = { w: 960, h: 540 };
  private rects = new Map<string, Rect>();
  private boardBounds: Rect = { x: 0, y: 0, w: 1000, h: 560 };

  private svgRoot: SVGSVGElement | null = null;
  private domRoot: HTMLDivElement | null = null;
  private penEl: HTMLDivElement | null = null;
  private rafId: number | null = null;
  private lastFrameTs = 0;
  private lastUiEmitTs = 0;
  private activeTip: ActivePenTip | null = null;
  private lastEmittedMarkerSlot: ActivePenTip["markerSlot"] | null = null;
  private voiceClockBeatIndex: number | null = null;
  private checkpointGateRevisions = new Set<number>();

  private listeners = new Set<SnapshotListener>();
  private cachedSnapshot: DirectorSnapshot = this.buildSnapshot();

  subscribe = (listener: SnapshotListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DirectorSnapshot => this.cachedSnapshot;

  bindRoots(
    svg: SVGSVGElement | null,
    dom: HTMLDivElement | null,
    pen?: HTMLDivElement | null,
  ): void {
    this.svgRoot = svg;
    this.domRoot = dom;
    if (pen !== undefined) this.penEl = pen;
    this.applyCurrentFrameToDom();
  }

  setViewport(w: number, h: number): void {
    if (w < 60 || h < 60) return;
    const changed = Math.abs(this.viewport.w - w) > 2 || Math.abs(this.viewport.h - h) > 2;
    this.viewport = { w, h };
    if (changed && this.cameraMode === "follow") {
      this.recomputeTargetCamera(true);
      this.applyCurrentFrameToDom();
      this.emitNow();
    }
  }

  setLayoutGeometry(rects: Map<string, Rect>, bounds: Rect): void {
    this.rects = rects;
    this.boardBounds = bounds;
    if (this.cameraMode === "follow") {
      this.recomputeTargetCamera();
      this.ensureLoop();
    }
    this.applyCurrentFrameToDom();
  }

  setBeats(beats: WhiteboardBeatPayload[], options?: { autoplayNew?: boolean }): void {
    const prevCount = this.beats.length;
    this.beats = beats;
    if (beats.length === 0) {
      this.status = "idle";
      this.activeBeatIndex = 0;
      this.elapsedMs = 0;
      this.activeTip = null;
      this.emitNow();
      return;
    }

    if (options?.autoplayNew && beats.length > prevCount) {
      if (this.status === "idle" || this.status === "completed") {
        this.activeBeatIndex = prevCount;
        this.elapsedMs = 0;
        this.status = "playing";
      }
      if (this.cameraMode === "follow") {
        this.recomputeTargetCamera(prevCount === 0);
      }
      this.ensureLoop();
      this.emitNow();
      return;
    }

    if (this.activeBeatIndex >= beats.length) {
      this.activeBeatIndex = beats.length - 1;
    }
    if (this.status === "idle") {
      this.activeBeatIndex = beats.length - 1;
      this.elapsedMs = this.beatDurationMs(this.activeBeatIndex);
      this.status = "completed";
      this.recomputeTargetCamera(true);
    }
    this.applyCurrentFrameToDom();
    this.emitNow();
  }

  play(): void {
    if (this.beats.length === 0) return;
    const curDur = this.beatDurationMs(this.activeBeatIndex);
    if (this.status === "completed") {
      this.activeBeatIndex = 0;
      this.elapsedMs = 0;
    } else if (
      this.elapsedMs >= curDur - 10 &&
      this.activeBeatIndex < this.beats.length - 1
    ) {
      // In step-pause mode, hitting Play at end of a beat advances to the next beat.
      this.activeBeatIndex += 1;
      this.elapsedMs = 0;
    }
    this.status = "playing";
    this.lastFrameTs = 0;
    if (this.cameraMode === "follow") this.recomputeTargetCamera();
    this.ensureLoop();
    this.emitNow();
  }

  pause(): void {
    if (this.status === "playing") {
      this.status = "paused";
      this.activeTip = null;
      this.updatePenElement();
      this.emitNow();
    }
  }

  togglePlay(): void {
    if (this.status === "playing") this.pause();
    else this.play();
  }

  replayFromStart(): void {
    if (this.beats.length === 0) return;
    this.activeBeatIndex = 0;
    this.elapsedMs = 0;
    this.cameraMode = "follow";
    this.status = "playing";
    this.lastFrameTs = 0;
    this.recomputeTargetCamera(true);
    this.ensureLoop();
    this.emitNow();
  }

  setSpeed(speed: number): void {
    this.speed = Math.max(0.5, Math.min(2.5, speed));
    this.emitNow();
  }

  setPaceMode(mode: "continuous" | "step"): void {
    this.paceMode = mode;
    this.emitNow();
  }

  prevBeat(): void {
    if (this.beats.length === 0) return;
    const target = Math.max(0, this.activeBeatIndex - 1);
    this.activeBeatIndex = target;
    this.elapsedMs = 0;
    this.status = "playing";
    this.lastFrameTs = 0;
    if (this.cameraMode === "follow") this.recomputeTargetCamera();
    this.applyCurrentFrameToDom();
    this.ensureLoop();
    this.emitNow();
  }

  nextBeat(): void {
    if (this.beats.length === 0) return;
    const target = Math.min(this.beats.length - 1, this.activeBeatIndex + 1);
    this.activeBeatIndex = target;
    this.elapsedMs = 0;
    this.status = "playing";
    this.lastFrameTs = 0;
    if (this.cameraMode === "follow") this.recomputeTargetCamera();
    this.applyCurrentFrameToDom();
    this.ensureLoop();
    this.emitNow();
  }

  getElapsedMs(): number {
    return Math.round(this.elapsedMs);
  }

  /**
   * Locks beat progression for a specific beat to an external voice audio clock
   * (Edge TTS / SpeechSynthesis). Pass null to release back to the internal timer.
   */
  setVoiceClockBeat(beatIndex: number | null): void {
    this.voiceClockBeatIndex = beatIndex;
    if (this.status === "playing") {
      this.ensureLoop();
    }
  }

  /**
   * Registers board revisions that carry an unpassed comprehension checkpoint.
   * When playback completes one of these beats, the director pauses cleanly so the
   * learner can answer the Sitor "Your turn" question before unlocking the next beat.
   */
  setCheckpointGateRevisions(revisions: Iterable<number>): void {
    this.checkpointGateRevisions = new Set(revisions);
  }

  private isBeatGatedByCheckpoint(index: number): boolean {
    const beat = this.beats[index];
    return Boolean(beat && this.checkpointGateRevisions.has(beat.revision));
  }

  /**
   * Updates the active beat's drawing & subtitle progress from the live audio clock.
   */
  syncVoiceBeatProgress(beatIndex: number, progress01: number): void {
    if (this.status !== "playing" || beatIndex !== this.activeBeatIndex) return;
    const dur = this.beatDurationMs(beatIndex);
    const clamped = Math.max(0, Math.min(1, progress01));
    this.elapsedMs = dur * clamped;
    this.applyCurrentFrameToDom();
    this.ensureLoop();
  }

  /**
   * Signals that the voice track for `beatIndex` finished speaking so the director
   * can cleanly advance to the next beat (or pause/complete depending on paceMode).
   */
  finishVoiceBeat(beatIndex: number): void {
    if (this.status !== "playing" || beatIndex !== this.activeBeatIndex) return;
    this.voiceClockBeatIndex = null;
    const dur = this.beatDurationMs(beatIndex);
    this.elapsedMs = dur;
    if (this.isBeatGatedByCheckpoint(beatIndex)) {
      this.status = "paused";
      this.activeTip = null;
      this.updatePenElement();
      this.applyCurrentFrameToDom();
      this.emitNow();
      return;
    }
    if (
      this.paceMode === "continuous" &&
      this.activeBeatIndex < this.beats.length - 1
    ) {
      this.activeBeatIndex += 1;
      this.elapsedMs = 0;
      if (this.cameraMode === "follow") this.recomputeTargetCamera();
      this.applyCurrentFrameToDom();
      this.ensureLoop();
      this.emitNow();
    } else if (this.activeBeatIndex < this.beats.length - 1) {
      this.status = "paused";
      this.activeTip = null;
      this.updatePenElement();
      this.applyCurrentFrameToDom();
      this.emitNow();
    } else {
      this.status = "completed";
      this.activeTip = null;
      this.updatePenElement();
      this.applyCurrentFrameToDom();
      this.emitNow();
    }
  }

  seekToBeat(beatIndex: number, frac = 1): void {
    if (this.beats.length === 0) return;
    const clampedIdx = Math.max(0, Math.min(this.beats.length - 1, beatIndex));
    this.activeBeatIndex = clampedIdx;
    const dur = this.beatDurationMs(clampedIdx);
    this.elapsedMs = Math.max(0, Math.min(dur, dur * frac));
    if (clampedIdx === this.beats.length - 1 && frac >= 0.999) {
      this.status = "completed";
    } else if (this.status === "completed") {
      this.status = "paused";
    }
    if (this.cameraMode === "follow") this.recomputeTargetCamera();
    this.applyCurrentFrameToDom();
    this.ensureLoop();
    this.emitNow();
  }

  setFreeCamera(next: CameraState): void {
    this.cameraMode = "free";
    this.camera = { ...next };
    this.targetCamera = { ...next };
    this.updatePenElement();
    this.emitNow();
  }

  enableFollowCamera(): void {
    this.cameraMode = "follow";
    this.recomputeTargetCamera();
    this.ensureLoop();
    this.emitNow();
  }

  fitAll(): void {
    this.cameraMode = "free";
    this.targetCamera = fitRectToViewport(this.boardBounds, this.viewport.w, this.viewport.h, {
      padX: 20,
      padTop: 16,
      padBottom: 16,
      minZoom: 0.35,
      maxZoom: 1.25,
    });
    this.ensureLoop();
    this.emitNow();
  }

  destroy(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private beatDurationMs(index: number): number {
    const beat = this.beats[index];
    return Math.max(600, Number(beat?.duration_ms || 3200));
  }

  private recomputeTargetCamera(snapImmediately = false): void {
    const beat = this.beats[this.activeBeatIndex];
    const focusIds = beat?.camera_focus || [];
    const targetRects = focusIds
      .map((id) => this.rects.get(id))
      .filter((r): r is Rect => Boolean(r));

    // When the whole board fits cleanly inside a single 16:9 Sitor sheet,
    // keep the entire classroom whiteboard gracefully framed without jerky zoom jumps.
    const isSingleSheet =
      this.boardBounds.w <= 1160 && this.boardBounds.h <= 700;

    let frameRect: Rect;
    if (!isSingleSheet && targetRects.length > 0) {
      const minX = Math.min(...targetRects.map((r) => r.x));
      const minY = Math.min(...targetRects.map((r) => r.y));
      const maxX = Math.max(...targetRects.map((r) => r.x + r.w));
      const maxY = Math.max(...targetRects.map((r) => r.y + r.h));
      frameRect = { x: minX - 32, y: minY - 32, w: maxX - minX + 64, h: maxY - minY + 64 };
    } else {
      frameRect = this.boardBounds;
    }

    this.targetCamera = fitRectToViewport(frameRect, this.viewport.w, this.viewport.h, {
      padX: isSingleSheet ? 16 : 28,
      padTop: isSingleSheet ? 14 : 24,
      padBottom: isSingleSheet ? 14 : 24,
      minZoom: 0.45,
      maxZoom: 1.22,
    });
    if (snapImmediately) {
      this.camera = { ...this.targetCamera };
    }
  }

  private ensureLoop(): void {
    if (this.rafId !== null || typeof requestAnimationFrame !== "function") return;
    this.lastFrameTs = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.rafId = null;
    const dtMs = this.lastFrameTs > 0 ? Math.min(64, now - this.lastFrameTs) : 16;
    this.lastFrameTs = now;

    if (
      this.status === "playing" &&
      this.beats.length > 0 &&
      this.voiceClockBeatIndex !== this.activeBeatIndex
    ) {
      this.elapsedMs += dtMs * this.speed;
      const dur = this.beatDurationMs(this.activeBeatIndex);
      if (this.elapsedMs >= dur) {
        if (this.isBeatGatedByCheckpoint(this.activeBeatIndex)) {
          this.elapsedMs = dur;
          this.status = "paused";
          this.activeTip = null;
          this.updatePenElement();
          this.emitNow();
        } else if (
          this.paceMode === "continuous" &&
          this.activeBeatIndex < this.beats.length - 1
        ) {
          this.activeBeatIndex += 1;
          this.elapsedMs = 0;
          if (this.cameraMode === "follow") this.recomputeTargetCamera();
          this.emitNow();
        } else if (this.activeBeatIndex < this.beats.length - 1) {
          // Step-pause mode: pause cleanly at the end of each beat.
          this.elapsedMs = dur;
          this.status = "paused";
          this.activeTip = null;
          this.updatePenElement();
          this.emitNow();
        } else {
          this.elapsedMs = dur;
          this.status = "completed";
          this.activeTip = null;
          this.updatePenElement();
          this.emitNow();
        }
      }
    }

    const camStep = stepCamera(this.camera, this.targetCamera, dtMs / 1000);
    this.camera = camStep.next;

    this.applyCurrentFrameToDom();

    const shouldContinue = this.status === "playing" || !camStep.settled;
    const currentSlot = this.activeTip?.markerSlot ?? null;
    const slotChanged = currentSlot !== this.lastEmittedMarkerSlot;
    if (slotChanged || now - this.lastUiEmitTs >= 48 || !shouldContinue) {
      this.lastUiEmitTs = now;
      this.lastEmittedMarkerSlot = currentSlot;
      this.emitNow();
    }
    if (shouldContinue) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  private computeElementProgressMap(): Map<string, number> {
    const progressByElement = new Map<string, number>();
    const beat = this.beats[this.activeBeatIndex];
    if (!beat) return progressByElement;

    const dur = this.beatDurationMs(this.activeBeatIndex);
    const ops = beat.ops || [];
    const timings = beat.op_timings || [];

    ops.forEach((op, idx) => {
      const targetId = op.element?.id || op.target_id;
      if (!targetId) return;
      const timing = timings[idx];
      const start = timing ? timing.start_ms : (idx / Math.max(1, ops.length)) * dur * 0.88;
      const end = timing
        ? Math.max(timing.start_ms + 140, timing.end_ms)
        : ((idx + 1) / Math.max(1, ops.length)) * dur * 0.92;
      const local = (this.elapsedMs - start) / Math.max(1, end - start);
      progressByElement.set(targetId, easeOutCubic(local));
    });
    return progressByElement;
  }

  private applyCurrentFrameToDom(): void {
    const progressMap = this.computeElementProgressMap();
    let tipPoint: ActivePenTip | null = null;

    if (this.svgRoot) {
      const groups = this.svgRoot.querySelectorAll<SVGGElement>("g[data-wb-el]");
      groups.forEach((group) => {
        const elId = group.dataset.wbEl || "";
        const beatIdx = Number(group.dataset.wbBeat ?? -1);
        let p = 1;
        if (beatIdx > this.activeBeatIndex) p = 0;
        else if (beatIdx === this.activeBeatIndex) {
          p = progressMap.has(elId) ? progressMap.get(elId)! : 1;
        }

        group.style.opacity = p <= 0.001 ? "0" : "1";
        const paths = group.querySelectorAll<SVGPathElement>("path[data-wb-path]");
        const total = Math.max(1, paths.length);
        paths.forEach((pathEl, idx) => {
          const segStart = idx / total;
          const segEnd = (idx + 1) / total;
          const localT = Math.max(
            0,
            Math.min(1, (p - segStart) / Math.max(0.001, segEnd - segStart)),
          );
          const isFill = pathEl.dataset.wbFill === "1";
          if (isFill) {
            pathEl.style.opacity = String(localT);
          } else {
            pathEl.style.strokeDashoffset = String(1 - localT);
            if (this.status === "playing" && localT > 0.01 && localT < 0.99) {
              try {
                const totalLen = pathEl.getTotalLength();
                const pt = pathEl.getPointAtLength(totalLen * localT);
                const strokeColor = pathEl.getAttribute("stroke") || "#242424";
                const slot =
                  (pathEl.dataset.wbSlot as ActivePenTip["markerSlot"] | undefined) ||
                  colorToMarkerSlot(strokeColor);
                tipPoint = {
                  x: pt.x,
                  y: pt.y,
                  color: strokeColor,
                  markerSlot: slot,
                };
              } catch {
                // SVG path not attached yet
              }
            }
          }
        });
      });
    }

    if (this.domRoot) {
      const cards = this.domRoot.querySelectorAll<HTMLElement>("[data-wb-dom]");
      cards.forEach((card) => {
        const elId = card.dataset.wbDom || "";
        const beatIdx = Number(card.dataset.wbBeat ?? -1);
        let p = 1;
        if (beatIdx > this.activeBeatIndex) p = 0;
        else if (beatIdx === this.activeBeatIndex) {
          p = progressMap.has(elId) ? progressMap.get(elId)! : 1;
        }
        card.style.opacity = String(Math.min(1, p * 1.6));
        card.style.clipPath = p < 0.99 ? `inset(0 ${((1 - p) * 100).toFixed(1)}% 0 0)` : "none";

        // When writing frameless handwritten text or formulas, glide the marker pen across!
        if (!tipPoint && this.status === "playing" && p > 0.02 && p < 0.98) {
          const rect = this.rects.get(elId);
          if (rect) {
            const inkColor = card.style.color || "#242424";
            const slot =
              (card.dataset.wbSlot as ActivePenTip["markerSlot"] | undefined) ||
              colorToMarkerSlot(inkColor);
            const wobble = Math.sin(p * 34) * 3.5;
            tipPoint = {
              x: rect.x + rect.w * (0.08 + p * 0.84),
              y: rect.y + rect.h * 0.6 + wobble,
              color: inkColor,
              markerSlot: slot,
            };
          }
        }
      });
    }

    this.activeTip = tipPoint;
    this.updatePenElement();
  }

  private updatePenElement(): void {
    const el = this.penEl;
    if (!el) return;
    if (!this.activeTip) {
      el.style.opacity = "0";
      return;
    }
    const screen = worldToScreen(this.camera, this.activeTip.x, this.activeTip.y);
    el.style.opacity = "1";
    el.style.transform = `translate3d(${screen.x.toFixed(1)}px, ${screen.y.toFixed(1)}px, 0)`;
  }

  private resolveSubtitleState(): { text: string; progress: number } {
    const beat = this.beats[this.activeBeatIndex];
    if (!beat) return { text: "", progress: 0 };
    const cues = beat.subtitle_cues || [];
    if (cues.length > 0) {
      for (const cue of cues) {
        if (this.elapsedMs >= cue.start_ms && this.elapsedMs <= cue.end_ms + 120) {
          const span = Math.max(1, cue.end_ms - cue.start_ms);
          return {
            text: cue.text,
            progress: Math.max(0, Math.min(1, (this.elapsedMs - cue.start_ms) / span)),
          };
        }
      }
      const last = cues[cues.length - 1];
      return { text: last?.text || beat.narration || "", progress: 1 };
    }
    const dur = this.beatDurationMs(this.activeBeatIndex);
    return {
      text: beat.narration || "",
      progress: Math.max(0, Math.min(1, this.elapsedMs / dur)),
    };
  }

  private buildSnapshot(): DirectorSnapshot {
    const dur = this.beats.length > 0 ? this.beatDurationMs(this.activeBeatIndex) : 1;
    const sub = this.resolveSubtitleState();
    return {
      status: this.status,
      activeBeatIndex: this.activeBeatIndex,
      totalBeats: this.beats.length,
      beatProgress: this.beats.length > 0 ? Math.max(0, Math.min(1, this.elapsedMs / dur)) : 0,
      speed: this.speed,
      paceMode: this.paceMode,
      activeSubtitle: sub.text,
      activeSubtitleProgress: sub.progress,
      cameraMode: this.cameraMode,
      camera: { ...this.camera },
      activeTip: this.activeTip ? { ...this.activeTip } : null,
    };
  }

  private emitNow(): void {
    this.cachedSnapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }
}
