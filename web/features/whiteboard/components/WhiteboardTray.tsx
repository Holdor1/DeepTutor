"use client";

import { useTranslation } from "react-i18next";
import { SITOR_MARKERS } from "../engine/rough-renderer";
import type { ActivePenTip, WhiteboardTheme } from "../model/types";

interface WhiteboardTrayProps {
  theme: WhiteboardTheme;
  toolMode: "pan" | "pen" | "select";
  selectedSlot: ActivePenTip["markerSlot"];
  /** Marker slot currently lifted by the AI teacher while drawing or planning. */
  aiActiveSlot: ActivePenTip["markerSlot"] | null;
  studentStrokeCount: number;
  onSelectMarker: (slot: ActivePenTip["markerSlot"], color: string) => void;
  onEraserClick: () => void;
}

/**
 * Sitor-style physical aluminum marker tray (or wooden chalk ledge in chalkboard mode)
 * mounted directly beneath the bottom aluminum frame.
 */
export default function WhiteboardTray({
  theme,
  toolMode,
  selectedSlot,
  aiActiveSlot,
  studentStrokeCount,
  onSelectMarker,
  onEraserClick,
}: WhiteboardTrayProps) {
  const { t } = useTranslation();
  const isChalk = theme === "chalkboard";

  return (
    <div className="dt-wb-tray select-none" role="toolbar" aria-label={t("Blackboard")}>
      {/* Left: Tactile Flat-3D Whiteboard Eraser / Chalkboard Duster */}
      <button
        type="button"
        onClick={onEraserClick}
        aria-label={
          studentStrokeCount > 0 ? t("Clear my strokes") : t("Pan & zoom canvas")
        }
        className="group relative -mt-2 flex items-end transition-transform duration-150 hover:-translate-y-0.5 active:translate-y-0"
      >
        <div
          className="relative h-[10px] w-[52px] rounded-[2.5px] shadow-sm transition-shadow group-hover:shadow"
          style={{
            background: isChalk
              ? "linear-gradient(180deg, #9b734b 0%, #7c5835 65%, #3d3935 65%, #2b2926 100%)"
              : "linear-gradient(180deg, #988b7d 0%, #84776a 64%, #d5cfc7 64%, #c2bbb2 100%)",
            border: "1px solid rgba(0,0,0,0.14)",
          }}
        >
          {studentStrokeCount > 0 ? (
            <span
              className="absolute -right-1.5 -top-2 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 font-mono text-[8.5px] font-bold text-white shadow-sm"
              style={{ background: "#C84B31" }}
            >
              {studentStrokeCount}
            </span>
          ) : null}
        </div>
      </button>

      {/* Right: 5 Crisp Horizontal Dry-Erase Markers (or Pastel Chalk Sticks) */}
      <div className="flex items-end gap-2 -mt-1.5">
        {SITOR_MARKERS.map((marker) => {
          const color = isChalk ? marker.chalkboardColor : marker.whiteboardColor;
          const isStudentHolding = toolMode === "pen" && selectedSlot === marker.slot;
          const isAiHolding = aiActiveSlot === marker.slot;
          const isLifted = isStudentHolding || isAiHolding;

          return (
            <button
              key={marker.slot}
              type="button"
              onClick={() => onSelectMarker(marker.slot, color)}
              aria-pressed={isStudentHolding}
              aria-label={`${t("Sketch with chalk pen")} (${marker.label})`}
              className={`group relative flex items-center transition-all duration-200 ${
                isLifted
                  ? "-translate-y-0.5 opacity-22"
                  : "opacity-95 hover:-translate-y-0.5 hover:opacity-100"
              }`}
            >
              {isChalk ? (
                <span
                  className="block h-[7.5px] w-[42px] rounded-[2px] shadow-sm"
                  style={{
                    background: `linear-gradient(180deg, ${color} 0%, color-mix(in srgb, ${color} 78%, #000) 100%)`,
                    border: "1px solid rgba(255,255,255,0.22)",
                  }}
                />
              ) : (
                <svg
                  width="46"
                  height="10"
                  viewBox="0 0 46 10"
                  className="overflow-visible drop-shadow-[0_1px_1px_rgba(0,0,0,0.18)]"
                  aria-hidden="true"
                >
                  {/* Colored cap on left */}
                  <rect x="0.5" y="1" width="10.5" height="8" rx="1.6" fill={color} />
                  <rect x="1.5" y="1.8" width="8.5" height="1.8" rx="0.8" fill="#ffffff" opacity="0.22" />
                  {/* Glossy white barrel */}
                  <rect
                    x="11"
                    y="1.2"
                    width="32"
                    height="7.6"
                    rx="1"
                    fill="#fafaf8"
                    stroke="rgba(0,0,0,0.13)"
                    strokeWidth="0.65"
                  />
                  <rect x="11.5" y="6.1" width="31" height="2.2" rx="0.5" fill="rgba(0,0,0,0.05)" />
                  {/* Colored tail plug on right */}
                  <rect x="43" y="1.5" width="2.4" height="7" rx="0.8" fill={color} opacity="0.88" />
                </svg>
              )}
              {isStudentHolding ? (
                <span
                  className="pointer-events-none absolute -bottom-1.5 left-1/2 h-[3px] w-4 -translate-x-1/2 rounded-full"
                  style={{ background: color }}
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
