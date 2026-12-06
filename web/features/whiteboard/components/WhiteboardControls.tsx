"use client";

import {
  AudioLines,
  Captions,
  ChevronDown,
  Download,
  Hand,
  Maximize2,
  Minimize2,
  Pause,
  PenTool,
  Play,
  RotateCcw,
  Scan,
  SkipBack,
  SkipForward,
  SunMoon,
  Undo2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  DirectorSnapshot,
  WhiteboardBeatPayload,
  WhiteboardCheckpoint,
  WhiteboardTheme,
} from "../model/types";
import WhiteboardSubtitleBar from "./WhiteboardSubtitleBar";

interface WhiteboardControlsProps {
  beats: WhiteboardBeatPayload[];
  checkpoints: WhiteboardCheckpoint[];
  snapshot: DirectorSnapshot;
  theme: WhiteboardTheme;
  toolMode: "pan" | "pen" | "select";
  showSubtitles: boolean;
  soundEnabled: boolean;
  studentStrokeCount: number;
  fullscreen: boolean;
  isClassroomMode: boolean;
  isPlanning: boolean;
  onPrevBeat: () => void;
  onTogglePlay: () => void;
  onNextBeat: () => void;
  onReplay: () => void;
  onSetSpeed: (speed: number) => void;
  onTogglePaceMode: () => void;
  onSeekBeat: (beatIndex: number) => void;
  onToggleSubtitles: () => void;
  onToggleSound: () => void;
  onExportBoard?: () => void;
  onTogglePen: () => void;
  onToggleBoxSelect: () => void;
  onToggleTheme: () => void;
  onUndoStroke: () => void;
  onToggleFullscreen: () => void;
  onRaiseHand: () => void;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

/**
 * Exact 1:1 Sitor 3-tier bottom control deck below the marker tray:
 *   Tier 1: Centered karaoke-synced subtitle
 *   Tier 2: Thin 3px segmented charcoal progress bar with terracotta checkpoint rings
 *   Tier 3: Transport (|< ● >|) · tool icons (CC, Pen, Speed, Box-Select) · Pace mode · ✋ 举手提问
 */
export default function WhiteboardControls({
  beats,
  checkpoints,
  snapshot,
  theme,
  toolMode,
  showSubtitles,
  soundEnabled,
  studentStrokeCount,
  fullscreen,
  isClassroomMode,
  isPlanning,
  onPrevBeat,
  onTogglePlay,
  onNextBeat,
  onReplay,
  onSetSpeed,
  onTogglePaceMode,
  onSeekBeat,
  onToggleSubtitles,
  onToggleSound,
  onExportBoard,
  onTogglePen,
  onToggleBoxSelect,
  onToggleTheme,
  onUndoStroke,
  onToggleFullscreen,
  onRaiseHand,
}: WhiteboardControlsProps) {
  const { t } = useTranslation();
  const isPlaying = snapshot.status === "playing";
  const nextSpeed =
    SPEEDS[(SPEEDS.indexOf(snapshot.speed) + 1) % SPEEDS.length] ?? 1;
  const checkpointRevs = new Set(checkpoints.map((cp) => cp.revision));
  const subtitleText =
    isPlanning && beats.length > 0
      ? t("Planning this board...")
      : snapshot.activeSubtitle;

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col items-center px-2 pt-3 pb-1">
      {/* Tier 1: Centered Sitor Karaoke Subtitle */}
      <div className="mb-3.5 flex min-h-[24px] w-full items-center justify-center">
        <WhiteboardSubtitleBar
          text={subtitleText}
          progress={isPlanning ? 0.55 : snapshot.activeSubtitleProgress}
          visible={showSubtitles && (beats.length > 0 || isPlanning)}
        />
      </div>

      {/* Tier 2: Thin 3px Segmented Charcoal Timeline with Terracotta Checkpoint Rings */}
      <div className="flex w-full items-center gap-[4px]">
        {beats.length > 0 ? (
          beats.map((beat, idx) => {
            const fillPct =
              idx < snapshot.activeBeatIndex
                ? 100
                : idx === snapshot.activeBeatIndex
                  ? Math.round(snapshot.beatProgress * 100)
                  : 0;
            const hasCheckpoint =
              checkpointRevs.has(beat.revision) ||
              (beats.length >= 3 && idx === beats.length - 1);

            return (
              <div key={beat.beat_id} className="relative flex flex-1 items-center">
                <button
                  type="button"
                  onClick={() => onSeekBeat(idx)}
                  aria-label={beat.title || `${t("Step")} ${idx + 1}`}
                  className="group relative h-[3px] w-full overflow-hidden rounded-full transition-all hover:h-[4.5px]"
                  style={{ background: "var(--wb-studio-track)" }}
                >
                  <span
                    className="block h-full rounded-full transition-[width] duration-75"
                    style={{
                      width: `${fillPct}%`,
                      background: "var(--wb-studio-fill)",
                    }}
                  />
                </button>
                {hasCheckpoint ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-2 top-1/2 h-[7.5px] w-[7.5px] -translate-y-1/2 rounded-full"
                    style={{
                      border: "1.5px solid var(--wb-accent)",
                      background: theme === "chalkboard" ? "#1a1d1b" : "#e8e3d9",
                    }}
                  />
                ) : null}
              </div>
            );
          })
        ) : (
          <div
            className="h-[3px] w-full rounded-full opacity-55"
            style={{ background: "var(--wb-studio-track)" }}
          />
        )}
      </div>

      {/* Tier 3: Exact Sitor Transport, Tools, Pace Mode & Raise-Hand Pill */}
      <div
        className="mt-3 flex w-full flex-wrap items-center justify-between gap-2"
        style={{ color: "var(--wb-studio-muted)" }}
      >
        {/* Left: Transport + Minimal Utility Icons */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onPrevBeat}
            disabled={beats.length === 0 || snapshot.activeBeatIndex <= 0}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5 disabled:opacity-30"
            aria-label={t("Previous step")}
          >
            <SkipBack size={14} strokeWidth={1.9} />
          </button>

          {/* Iconic Solid Charcoal Circular Play / Pause Anchor */}
          <button
            type="button"
            onClick={onTogglePlay}
            disabled={beats.length === 0}
            className="mx-0.5 inline-flex h-9 w-9 items-center justify-center rounded-full shadow-sm transition-transform hover:scale-[1.03] active:scale-[0.97] disabled:opacity-35"
            style={{
              background: "var(--wb-studio-fill)",
              color: theme === "chalkboard" ? "#141615" : "#ffffff",
            }}
            aria-label={isPlaying ? t("Pause") : t("Play")}
          >
            {isPlaying ? (
              <Pause size={15} strokeWidth={2.2} fill="currentColor" />
            ) : (
              <Play size={15} strokeWidth={2.2} fill="currentColor" className="ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onNextBeat}
            disabled={beats.length === 0 || snapshot.activeBeatIndex >= beats.length - 1}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5 disabled:opacity-30"
            aria-label={t("Next step")}
          >
            <SkipForward size={14} strokeWidth={1.9} />
          </button>

          <span className="mx-1.5 h-3.5 w-px opacity-25" style={{ background: "currentColor" }} />

          <button
            type="button"
            onClick={() => onSetSpeed(nextSpeed)}
            disabled={beats.length === 0}
            className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-[11.5px] font-medium transition-colors hover:bg-black/5 disabled:opacity-35"
            aria-label={t("Playback speed")}
          >
            <AudioLines size={14} strokeWidth={1.8} />
            <span className="font-mono text-[11px]">{snapshot.speed}x</span>
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5 ${
              soundEnabled ? "opacity-100" : "opacity-45"
            }`}
            style={
              soundEnabled
                ? { color: "var(--wb-accent)" }
                : undefined
            }
            aria-label={soundEnabled ? t("Mute voice narration") : t("Enable voice narration")}
          >
            {soundEnabled ? (
              <Volume2 size={15} strokeWidth={1.85} />
            ) : (
              <VolumeX size={15} strokeWidth={1.85} />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleSubtitles}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5 ${
              showSubtitles ? "opacity-100" : "opacity-40"
            }`}
            aria-label={t("Toggle subtitles")}
          >
            <Captions size={15} strokeWidth={1.8} />
          </button>

          <button
            type="button"
            onClick={onTogglePen}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5"
            style={
              toolMode === "pen"
                ? {
                    background: "color-mix(in srgb, var(--wb-accent) 16%, transparent)",
                    color: "var(--wb-accent)",
                  }
                : undefined
            }
            aria-label={t("Sketch with chalk pen")}
          >
            <PenTool size={14.5} strokeWidth={1.8} />
          </button>

          <button
            type="button"
            onClick={onToggleBoxSelect}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5"
            style={
              toolMode === "select"
                ? {
                    background: "color-mix(in srgb, var(--wb-accent) 16%, transparent)",
                    color: "var(--wb-accent)",
                  }
                : undefined
            }
            aria-label={t("Frame region to ask")}
          >
            <Scan size={15} strokeWidth={1.8} />
          </button>

          <button
            type="button"
            onClick={onReplay}
            disabled={beats.length === 0}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5 disabled:opacity-35"
            aria-label={t("Replay from start")}
          >
            <RotateCcw size={14} strokeWidth={1.8} />
          </button>

          {studentStrokeCount > 0 ? (
            <button
              type="button"
              onClick={onUndoStroke}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5"
              aria-label={t("Undo stroke")}
            >
              <Undo2 size={14} strokeWidth={1.8} />
            </button>
          ) : null}

          {!isClassroomMode && onExportBoard && beats.length > 0 ? (
            <button
              type="button"
              onClick={onExportBoard}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5"
              aria-label={t("Export HD diagram")}
            >
              <Download size={14.5} strokeWidth={1.8} />
            </button>
          ) : null}

          {!isClassroomMode ? (
            <>
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5"
                aria-label={t("Switch chalkboard / whiteboard")}
              >
                <SunMoon size={14.5} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                onClick={onToggleFullscreen}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5"
                aria-label={fullscreen ? t("Exit fullscreen") : t("Fullscreen")}
              >
                {fullscreen ? <Minimize2 size={14.5} /> : <Maximize2 size={14.5} />}
              </button>
            </>
          ) : null}
        </div>

        {/* Right: Step Counter · Pace Mode Dropdown · ✋ 举手提问 Pill */}
        <div className="flex items-center gap-3">
          {beats.length > 0 ? (
            <span className="hidden font-mono text-[11.5px] opacity-65 sm:inline">
              {snapshot.activeBeatIndex + 1}/{beats.length}
            </span>
          ) : null}

          <button
            type="button"
            onClick={onTogglePaceMode}
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12.5px] transition-colors hover:bg-black/5"
            style={{ color: "var(--wb-studio-muted)" }}
            aria-label={t("Teaching pace")}
          >
            <span>
              {snapshot.paceMode === "continuous"
                ? t("Continuous")
                : t("Step by step")}
            </span>
            <ChevronDown size={13} strokeWidth={1.8} />
          </button>

          <button
            type="button"
            onClick={onRaiseHand}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-[13px] font-medium shadow-[0_2px_8px_rgba(32,26,18,0.06)] transition-all hover:-translate-y-0.5 hover:shadow-md active:translate-y-0"
            style={{
              background: "var(--wb-studio-pill-bg)",
              borderColor: "var(--wb-studio-pill-border)",
              color: "var(--wb-studio-ink)",
            }}
          >
            <Hand size={14.5} strokeWidth={1.9} />
            <span>{t("Raise hand to ask")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
