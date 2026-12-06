"use client";

import katex from "katex";
import "katex/dist/katex.min.css";
import { Code2, Sparkles, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { BoardDirector } from "../engine/BoardDirector";
import { screenToWorld, worldToScreen, zoomAtScreenPoint } from "../engine/camera";
import { computeBoardLayout } from "../engine/layout";
import {
  buildEdgePaths,
  buildHighlightPaths,
  buildShapePaths,
  stagePointToWorld,
  toneColors,
  type RenderedSvgPath,
} from "../engine/rough-renderer";
import type {
  CameraState,
  DirectorSnapshot,
  LayoutMode,
  Rect,
  StudentStroke,
  WhiteboardElement,
  WhiteboardTheme,
} from "../model/types";

interface WhiteboardStageProps {
  elements: WhiteboardElement[];
  elementBeatMap: Map<string, number>;
  layout: LayoutMode;
  theme: WhiteboardTheme;
  director: BoardDirector;
  snapshot: DirectorSnapshot;
  toolMode: "pan" | "pen" | "select";
  penColor: string;
  studentStrokes: StudentStroke[];
  isPlanning?: boolean;
  recallVeiled?: boolean;
  onAddStudentStroke: (stroke: StudentStroke) => void;
  onBoxSelect?: (
    elementIds: string[],
    bbox: [number, number, number, number],
    anchorScreen: { x: number; y: number },
  ) => void;
  onDrillDownElement?: (element: WhiteboardElement, intent: "explain" | "code") => void;
}

function renderLatexHtml(latex: string): string {
  try {
    return katex.renderToString(latex, {
      displayMode: true,
      throwOnError: false,
      strict: false,
    });
  } catch {
    return latex;
  }
}

function strokePointsToPath(points: [number, number][]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0][0]} ${points[0][1]} l 0.1 0.1`;
  let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i][0].toFixed(1)} ${points[i][1].toFixed(1)}`;
  }
  return d;
}

/**
 * Sitor's signature angled dry-erase marker SVG (nib anchored at exact (0,0)).
 * Tilts naturally up-and-right with color-matched cap and nib + soft whiteboard shadow.
 */
export function AnimatedMarkerPen({
  color,
  theme,
}: {
  color: string;
  theme: WhiteboardTheme;
}) {
  if (theme === "chalkboard") {
    return (
      <svg
        width="54"
        height="54"
        viewBox="0 0 54 54"
        style={{ transform: "translate(-2px, -50px)" }}
        className="overflow-visible drop-shadow-[0_4px_6px_rgba(0,0,0,0.45)]"
        aria-hidden="true"
      >
        <g transform="translate(2, 50) rotate(-52)">
          <rect
            x="0"
            y="-4.5"
            width="44"
            height="9"
            rx="2.5"
            fill={color}
            stroke="rgba(255,255,255,0.35)"
            strokeWidth="0.8"
          />
          <rect x="2" y="-3.2" width="38" height="2.4" rx="1" fill="#ffffff" opacity="0.28" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      width="74"
      height="74"
      viewBox="0 0 74 74"
      style={{ transform: "translate(-2px, -70px)" }}
      className="overflow-visible drop-shadow-[2px_6px_6px_rgba(24,22,18,0.18)]"
      aria-hidden="true"
    >
      {/* Nib anchored precisely at local (2, 70) -> translate(-2, -70) puts nib at exact (0,0) */}
      <g transform="translate(2, 70) rotate(-54)">
        {/* Fine ink nib touching the whiteboard */}
        <path d="M 0 0 L 7 -2.6 L 7 2.6 Z" fill={color} />
        {/* Tapered dark grip collar */}
        <path
          d="M 6.5 -3.4 L 16 -5.2 L 16 5.2 L 6.5 3.4 Z"
          fill="#2d2c29"
        />
        {/* Subtle collar ring */}
        <rect x="15.5" y="-5.3" width="2.5" height="10.6" fill="#474540" />
        {/* Clean glossy white barrel */}
        <rect
          x="18"
          y="-5.6"
          width="42"
          height="11.2"
          rx="1.5"
          fill="#fafaf8"
          stroke="rgba(34,33,30,0.18)"
          strokeWidth="0.9"
        />
        {/* Specular highlight stripe along barrel */}
        <rect x="19" y="-4.1" width="39" height="2.6" rx="1" fill="#ffffff" opacity="0.85" />
        {/* Soft lower barrel shading */}
        <rect x="19" y="1.8" width="39" height="2.9" rx="1" fill="rgba(34,33,30,0.06)" />
        {/* Color-matched rear marker plug / cap */}
        <rect x="59" y="-5.5" width="11" height="11" rx="3.2" fill={color} />
        <rect x="60.5" y="-3.8" width="8" height="2.4" rx="1" fill="#ffffff" opacity="0.28" />
      </g>
    </svg>
  );
}

export default function WhiteboardStage({
  elements,
  elementBeatMap,
  layout,
  theme,
  director,
  snapshot,
  toolMode,
  penColor,
  studentStrokes,
  isPlanning = false,
  recallVeiled = false,
  onAddStudentStroke,
  onBoxSelect,
  onDrillDownElement,
}: WhiteboardStageProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const domRef = useRef<HTMLDivElement>(null);
  const penRef = useRef<HTMLDivElement>(null);

  const dragRef = useRef<{
    kind: "pan" | "pen" | "select";
    startX: number;
    startY: number;
    startCam: CameraState;
    strokePoints: [number, number][];
    selectEndX: number;
    selectEndY: number;
    moved: number;
  } | null>(null);
  const [draftPoints, setDraftPoints] = useState<[number, number][] | null>(null);
  const [selectBox, setSelectBox] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const [clickedElementId, setClickedElementId] = useState<string | null>(null);

  // Pure wave-by-wave layout: compute each beat's layout with earlier beats pinned
  // so subsequent beats never reshuffle prior elements and scrubbing stays deterministic.
  const layoutResult = useMemo(() => {
    if (elements.length === 0) {
      return computeBoardLayout(elements, layout);
    }
    const beats = Array.from(
      new Set(elements.map((el) => elementBeatMap.get(el.id) ?? 0)),
    ).sort((a, b) => a - b);

    let pinned = new Map<string, Rect>();
    let latest = computeBoardLayout([], layout);

    for (const beat of beats) {
      const subset = elements.filter((el) => (elementBeatMap.get(el.id) ?? 0) <= beat);
      latest = computeBoardLayout(subset, layout, pinned);
      const nextPinned = new Map<string, Rect>();
      for (const el of subset) {
        const r = latest.rects.get(el.id);
        if (r && el.kind !== "section") {
          nextPinned.set(el.id, r);
        }
      }
      pinned = nextPinned;
    }

    return latest;
  }, [elements, elementBeatMap, layout]);

  useEffect(() => {
    director.setLayoutGeometry(layoutResult.rects, layoutResult.bounds);
  }, [director, layoutResult]);

  useLayoutEffect(() => {
    director.bindRoots(svgRef.current, domRef.current, penRef.current);
  }, [director, elements, layoutResult]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const box = el.getBoundingClientRect();
      director.setViewport(box.width, box.height);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [director]);

  const vectorItems = useMemo(() => {
    const items: Array<{
      id: string;
      beatIndex: number;
      paths: RenderedSvgPath[];
      label?: string | null;
      labelPos?: { x: number; y: number };
      toneColor: string;
      isHighlight?: boolean;
    }> = [];

    for (const el of elements) {
      const beatIndex = elementBeatMap.get(el.id) ?? 0;
      const colors = toneColors(el.tone, theme);

      if (el.kind === "edge") {
        const fromRect = el.from_id ? layoutResult.rects.get(el.from_id) : undefined;
        const toRect = el.to_id ? layoutResult.rects.get(el.to_id) : undefined;
        if (!fromRect || !toRect) continue;
        const { paths, labelPos } = buildEdgePaths(el, fromRect, toRect, theme, true);
        items.push({
          id: el.id,
          beatIndex,
          paths,
          label: el.label,
          labelPos,
          toneColor: colors.text,
        });
        continue;
      }

      if (el.kind === "highlight_ring") {
        const targets = (el.target_ids || [])
          .map((tid) => layoutResult.rects.get(tid))
          .filter((r): r is Rect => Boolean(r));
        const { paths, labelPos } = buildHighlightPaths(el, targets, theme, true);
        items.push({
          id: el.id,
          beatIndex,
          paths,
          label: el.label,
          labelPos,
          toneColor: colors.text,
          isHighlight: true,
        });
        continue;
      }

      if (el.kind === "sketch") {
        const rect = layoutResult.rects.get(el.id);
        if (!rect) continue;
        const paths = buildShapePaths(el, rect, theme, true);
        const pts = (el.points || []).map(stagePointToWorld);
        const midPt = pts[Math.floor(pts.length / 2)];
        items.push({
          id: el.id,
          beatIndex,
          paths,
          label: el.label,
          labelPos: midPt ? { x: midPt[0], y: midPt[1] - 14 } : undefined,
          toneColor: colors.text,
        });
        continue;
      }

      const rect = layoutResult.rects.get(el.id);
      if (!rect) continue;
      const paths = buildShapePaths(el, rect, theme, true);
      if (paths.length > 0) {
        items.push({
          id: el.id,
          beatIndex,
          paths,
          toneColor: colors.text,
        });
      }
    }
    return items;
  }, [elements, elementBeatMap, layoutResult, theme]);

  const handleWheel = useCallback(
    (e: ReactWheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const box = containerRef.current?.getBoundingClientRect();
      if (!box) return;
      const sx = e.clientX - box.left;
      const sy = e.clientY - box.top;
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      const next = zoomAtScreenPoint(snapshot.camera, sx, sy, snapshot.camera.zoom * factor);
      director.setFreeCamera(next);
    },
    [director, snapshot.camera],
  );

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const box = containerRef.current?.getBoundingClientRect();
      if (!box) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const sx = e.clientX - box.left;
      const sy = e.clientY - box.top;

      if (toolMode === "pen") {
        setClickedElementId(null);
        const pt = screenToWorld(snapshot.camera, sx, sy);
        const startPts: [number, number][] = [[pt.x, pt.y]];
        dragRef.current = {
          kind: "pen",
          startX: sx,
          startY: sy,
          startCam: snapshot.camera,
          strokePoints: startPts,
          selectEndX: sx,
          selectEndY: sy,
          moved: 0,
        };
        setDraftPoints(startPts);
      } else if (toolMode === "select") {
        setClickedElementId(null);
        dragRef.current = {
          kind: "select",
          startX: sx,
          startY: sy,
          startCam: snapshot.camera,
          strokePoints: [],
          selectEndX: sx,
          selectEndY: sy,
          moved: 0,
        };
        setSelectBox({ x: sx, y: sy, w: 0, h: 0 });
      } else {
        dragRef.current = {
          kind: "pan",
          startX: e.clientX,
          startY: e.clientY,
          startCam: snapshot.camera,
          strokePoints: [],
          selectEndX: sx,
          selectEndY: sy,
          moved: 0,
        };
      }
    },
    [toolMode, snapshot.camera],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.kind === "pan") {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
        if (drag.moved >= 4) {
          setClickedElementId(null);
          director.setFreeCamera({
            x: drag.startCam.x + dx,
            y: drag.startCam.y + dy,
            zoom: drag.startCam.zoom,
          });
        }
      } else if (drag.kind === "select") {
        const box = containerRef.current?.getBoundingClientRect();
        if (!box) return;
        const sx = e.clientX - box.left;
        const sy = e.clientY - box.top;
        drag.selectEndX = sx;
        drag.selectEndY = sy;
        setSelectBox({
          x: Math.min(drag.startX, sx),
          y: Math.min(drag.startY, sy),
          w: Math.abs(sx - drag.startX),
          h: Math.abs(sy - drag.startY),
        });
      } else {
        const box = containerRef.current?.getBoundingClientRect();
        if (!box) return;
        const pt = screenToWorld(
          drag.startCam,
          e.clientX - box.left,
          e.clientY - box.top,
        );
        const prev = drag.strokePoints[drag.strokePoints.length - 1];
        if (!prev || Math.hypot(pt.x - prev[0], pt.y - prev[1]) >= 2.2) {
          drag.strokePoints.push([pt.x, pt.y]);
          setDraftPoints([...drag.strokePoints]);
        }
      }
    },
    [director],
  );

  const handlePointerUp = useCallback(() => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === "pan" && drag.moved < 6 && onDrillDownElement) {
      const worldPt = screenToWorld(drag.startCam, drag.selectEndX, drag.selectEndY);
      let best: { id: string; area: number } | null = null;
      for (const el of elements) {
        if (
          el.kind !== "node" &&
          el.kind !== "section" &&
          el.kind !== "formula" &&
          el.kind !== "code_block" &&
          el.kind !== "callout"
        ) {
          continue;
        }
        const r = layoutResult.rects.get(el.id);
        if (!r) continue;
        if (
          worldPt.x >= r.x &&
          worldPt.x <= r.x + r.w &&
          worldPt.y >= r.y &&
          worldPt.y <= r.y + r.h
        ) {
          const area = r.w * r.h;
          if (!best || area < best.area) {
            best = { id: el.id, area };
          }
        }
      }
      setClickedElementId(best ? best.id : null);
    } else if (drag?.kind === "pen" && drag.strokePoints.length >= 2) {
      onAddStudentStroke({
        stroke_id: `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        color: penColor,
        width: 2.5,
        points: drag.strokePoints,
        created_at: Date.now() / 1000,
      });
    } else if (drag?.kind === "select") {
      const x1 = Math.min(drag.startX, drag.selectEndX);
      const y1 = Math.min(drag.startY, drag.selectEndY);
      const x2 = Math.max(drag.startX, drag.selectEndX);
      const y2 = Math.max(drag.startY, drag.selectEndY);
      if (x2 - x1 >= 12 && y2 - y1 >= 12) {
        const tl = screenToWorld(drag.startCam, x1, y1);
        const br = screenToWorld(drag.startCam, x2, y2);
        const hitIds: string[] = [];
        for (const [id, r] of layoutResult.rects.entries()) {
          const overlaps =
            r.x < br.x && r.x + r.w > tl.x && r.y < br.y && r.y + r.h > tl.y;
          if (overlaps) hitIds.push(id);
        }
        onBoxSelect?.(
          hitIds,
          [
            Math.round(tl.x),
            Math.round(tl.y),
            Math.round(br.x - tl.x),
            Math.round(br.y - tl.y),
          ],
          { x: x2, y: y1 },
        );
      }
      setSelectBox(null);
    }
    setDraftPoints(null);
  }, [elements, onAddStudentStroke, onBoxSelect, onDrillDownElement, penColor, layoutResult.rects]);

  const clickedElement = useMemo(
    () => (clickedElementId ? elements.find((el) => el.id === clickedElementId) ?? null : null),
    [clickedElementId, elements],
  );
  const clickedElementScreen = useMemo(() => {
    if (!clickedElement) return null;
    const r = layoutResult.rects.get(clickedElement.id);
    if (!r) return null;
    const topCenter = worldToScreen(snapshot.camera, r.x + r.w / 2, r.y);
    return { x: topCenter.x, y: Math.max(44, topCenter.y - 10) };
  }, [clickedElement, layoutResult.rects, snapshot.camera]);

  const cam = snapshot.camera;
  const worldTransform = `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.zoom})`;
  const useChalkFilter = theme === "chalkboard" && elements.length <= 100;
  const activePenColor = snapshot.activeTip?.color || (theme === "chalkboard" ? "#eef6f1" : "#C84B31");

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`relative h-full w-full select-none overflow-hidden ${
        toolMode === "pen" || toolMode === "select"
          ? "cursor-crosshair"
          : "cursor-grab active:cursor-grabbing"
      }`}
      style={{ touchAction: "none" }}
    >
      {/* Layer 1: Vector Rough.js Hand-Drawn Marker / Chalk SVG Layer */}
      <svg
        ref={svgRef}
        className="pointer-events-none absolute left-0 top-0 overflow-visible"
        width="1"
        height="1"
        style={{
          transform: worldTransform,
          transformOrigin: "0 0",
        }}
      >
        <defs>
          <filter id="wb-chalk-grain" x="-8%" y="-8%" width="116%" height="116%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.65"
              numOctaves="2"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="1.15"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>

        <g filter={useChalkFilter ? "url(#wb-chalk-grain)" : undefined}>
          {vectorItems.map((item) => (
            <g key={item.id} data-wb-el={item.id} data-wb-beat={item.beatIndex}>
              {item.paths.map((p, idx) => (
                <path
                  key={`${item.id}_${idx}`}
                  data-wb-path="1"
                  data-wb-fill={p.isFill ? "1" : "0"}
                  data-wb-slot={p.markerSlot || "black"}
                  d={p.d}
                  fill={p.fill}
                  stroke={p.stroke}
                  strokeWidth={p.strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  pathLength={p.isFill ? undefined : 1}
                  strokeDasharray={p.isFill ? undefined : p.dashed ? "0.025 0.018" : "1"}
                  strokeDashoffset={p.isFill ? undefined : 0}
                />
              ))}
              {item.label && item.labelPos ? (
                <text
                  x={item.labelPos.x}
                  y={item.labelPos.y}
                  textAnchor="middle"
                  fill={item.toneColor}
                  fontSize="14"
                  fontWeight={item.isHighlight ? "600" : "500"}
                  className="dt-wb-hand"
                >
                  {item.label}
                </text>
              ) : null}
            </g>
          ))}
        </g>

        {/* Layer 3: Student Freehand Dry-Erase Pen Layer */}
        <g>
          {studentStrokes.map((st) => (
            <path
              key={st.stroke_id}
              d={strokePointsToPath(st.points)}
              fill="none"
              stroke={st.color}
              strokeWidth={st.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.92}
            />
          ))}
          {draftPoints && draftPoints.length >= 2 ? (
            <path
              d={strokePointsToPath(draftPoints)}
              fill="none"
              stroke={penColor}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.9}
            />
          ) : null}
        </g>
      </svg>

      {/* Layer 2: Synchronized Semantic DOM Layer (Handwritten Text, KaTeX, Code, Tables) */}
      <div
        ref={domRef}
        className="pointer-events-none absolute left-0 top-0 transition-[filter] duration-300"
        style={{
          transform: worldTransform,
          transformOrigin: "0 0",
          filter: recallVeiled ? "blur(7px)" : undefined,
        }}
      >
        {elements.map((el) => {
          if (el.kind === "edge" || el.kind === "highlight_ring" || el.kind === "sketch") {
            return null;
          }
          if (
            el.kind === "node" &&
            (el.shape === "sun" || el.shape === "dot") &&
            !el.label &&
            !el.sublabel
          ) {
            return null;
          }
          const rect = layoutResult.rects.get(el.id);
          if (!rect) return null;
          const beatIndex = elementBeatMap.get(el.id) ?? 0;
          const colors = toneColors(el.tone, theme);

          return (
            <div
              key={el.id}
              data-wb-dom={el.id}
              data-wb-beat={beatIndex}
              data-wb-slot={colors.slot}
              className="absolute flex flex-col justify-center overflow-visible"
              style={{
                left: rect.x,
                top: rect.y,
                width: rect.w,
                height: rect.h,
                color: colors.text,
              }}
            >
              {el.kind === "text" ? (
                <div
                  className={`dt-wb-hand w-full leading-tight ${
                    el.align === "left"
                      ? "text-left"
                      : el.align === "right"
                        ? "text-right"
                        : "text-center"
                  } ${
                    el.variant === "title"
                      ? "text-[34px] font-medium tracking-[0.04em]"
                      : el.variant === "heading"
                        ? "text-[22px] font-medium tracking-[0.02em]"
                        : el.variant === "caption"
                          ? "text-[14px] opacity-80"
                          : "text-[17.5px] font-normal tracking-[0.02em]"
                  }`}
                >
                  {el.text}
                </div>
              ) : null}

              {el.kind === "section" ? (
                <div className="dt-wb-hand self-start px-3 pt-2 text-[14px] font-semibold tracking-wide opacity-90">
                  {el.title}
                </div>
              ) : null}

              {el.kind === "node" && (el.label || el.sublabel || el.badge || el.code_ref) ? (
                <div className="flex h-full flex-col items-center justify-center gap-0.5 px-3 py-1.5 text-center">
                  {el.badge ? (
                    <span
                      className="mb-0.5 inline-flex max-w-full items-center truncate rounded-full px-2 py-[1px] text-[10px] font-semibold tracking-wide"
                      style={{
                        background: colors.fill,
                        border: `1px solid ${colors.stroke}`,
                        color: colors.text,
                      }}
                    >
                      {el.badge}
                    </span>
                  ) : null}
                  {el.label ? (
                    <div className="dt-wb-hand text-[15.5px] font-medium leading-snug">
                      {el.label}
                    </div>
                  ) : null}
                  {el.sublabel ? (
                    <div
                      className="text-[11.5px] leading-tight"
                      style={{ color: "var(--wb-muted)" }}
                    >
                      {el.sublabel}
                    </div>
                  ) : null}
                  {el.code_ref ? (
                    <div
                      className="mt-0.5 max-w-full truncate rounded px-1.5 py-[1px] font-mono text-[9.5px] opacity-80"
                      style={{
                        background:
                          theme === "chalkboard"
                            ? "rgba(255,255,255,0.08)"
                            : "rgba(34,33,30,0.06)",
                        color: "var(--wb-muted)",
                      }}
                    >
                      {el.code_ref}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {el.kind === "formula" ? (
                <div className="flex h-full flex-col justify-center px-4 py-2">
                  {el.label ? (
                    <div className="dt-wb-hand mb-1 text-[13px] font-medium opacity-80">
                      {el.label}
                    </div>
                  ) : null}
                  {el.steps && el.steps.length > 0 ? (
                    <div className="dt-wb-math space-y-1">
                      {el.steps
                        .slice(0, Math.max(1, el.revealed_steps ?? el.steps.length))
                        .map((tex, idx) => (
                          <div
                            key={idx}
                            dangerouslySetInnerHTML={{ __html: renderLatexHtml(tex) }}
                          />
                        ))}
                    </div>
                  ) : (
                    <div
                      className="dt-wb-math"
                      dangerouslySetInnerHTML={{ __html: renderLatexHtml(el.latex || "") }}
                    />
                  )}
                </div>
              ) : null}

              {el.kind === "code_block" ? (
                <div
                  className="flex h-full flex-col rounded-lg px-3.5 py-2.5"
                  style={{ background: "var(--wb-code-bg)" }}
                >
                  {el.title ? (
                    <div className="mb-1 flex items-center justify-between text-[11.5px] font-semibold opacity-85">
                      <span>{el.title}</span>
                      <span className="font-mono text-[10px] opacity-65">{el.language}</span>
                    </div>
                  ) : null}
                  <pre className="overflow-hidden font-mono text-[11.5px] leading-[1.55]">
                    {(el.code || "").split("\n").map((line, i) => {
                      const highlighted = (el.highlight_lines || []).includes(i + 1);
                      return (
                        <div
                          key={i}
                          className={highlighted ? "rounded bg-amber-400/20 px-1" : "px-1"}
                        >
                          {line || " "}
                        </div>
                      );
                    })}
                  </pre>
                </div>
              ) : null}

              {el.kind === "callout" ? (
                <div className="flex h-full flex-col justify-center px-4 py-2">
                  <div className="dt-wb-hand text-[14px] font-semibold">{el.title}</div>
                  <div
                    className="mt-1 text-[12px] leading-relaxed"
                    style={{ color: "var(--wb-ink)" }}
                  >
                    {el.body}
                  </div>
                </div>
              ) : null}

              {el.kind === "bullet_list" ? (
                <div className="flex h-full flex-col justify-center px-4 py-2">
                  {el.title ? (
                    <div className="dt-wb-hand mb-1 text-[15px] font-semibold">{el.title}</div>
                  ) : null}
                  <ul className="space-y-1 text-[12.5px] leading-snug">
                    {(el.items || []).map((item, idx) => (
                      <li key={idx} className="flex gap-1.5">
                        <span className="opacity-70">{el.ordered ? `${idx + 1}.` : "•"}</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {el.kind === "table" ? (
                <div className="flex h-full flex-col justify-center px-3.5 py-2 text-[11.5px]">
                  {el.title ? (
                    <div className="dt-wb-hand mb-1 text-[13.5px] font-semibold">{el.title}</div>
                  ) : null}
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        {(el.headers || []).map((h, i) => (
                          <th
                            key={i}
                            className="border-b px-2 py-1 text-left font-semibold"
                            style={{ borderColor: "var(--wb-border)" }}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(el.rows || []).map((row, ri) => (
                        <tr key={ri}>
                          {row.map((cell, ci) => (
                            <td
                              key={ci}
                              className="border-b px-2 py-1"
                              style={{ borderColor: "var(--wb-border)" }}
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {el.kind === "axes_plot" && el.title ? (
                <div className="dt-wb-hand self-start px-3 pt-1.5 text-[13.5px] font-semibold">
                  {el.title}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Live 60fps Animated Sitor Dry-Erase Marker / Chalk Pen */}
      <div
        ref={penRef}
        className="dt-wb-live-pen"
        style={{ opacity: 0 }}
      >
        <AnimatedMarkerPen color={activePenColor} theme={theme} />
      </div>

      {/* Exact Sitor Loading State Overlay (Top-left tapping black marker + 3 breathing dots) */}
      {isPlanning ? (
        <div className="pointer-events-none absolute left-[7%] top-[19%] z-20 flex items-center gap-2.5">
          <span
            className="dt-wb-plan-dot dt-wb-plan-dot-1 h-[6.5px] w-[6.5px] rounded-full"
            style={{ background: theme === "chalkboard" ? "#eef6f1" : "#3a3834" }}
          />
          <span
            className="dt-wb-plan-dot dt-wb-plan-dot-2 h-[6.5px] w-[6.5px] rounded-full"
            style={{ background: theme === "chalkboard" ? "#eef6f1" : "#3a3834" }}
          />
          <span
            className="dt-wb-plan-dot dt-wb-plan-dot-3 h-[6.5px] w-[6.5px] rounded-full"
            style={{ background: theme === "chalkboard" ? "#eef6f1" : "#3a3834" }}
          />
          <div className="dt-wb-plan-pen-motion relative -ml-8 -mt-1">
            <AnimatedMarkerPen
              color={theme === "chalkboard" ? "#eef6f1" : "#22211E"}
              theme={theme}
            />
          </div>
        </div>
      ) : null}

      {/* Box-Select (Frame-to-Ask) Dashed Terracotta Selection Rectangle */}
      {selectBox && selectBox.w > 2 && selectBox.h > 2 ? (
        <div
          className="pointer-events-none absolute z-20 rounded-md"
          style={{
            left: selectBox.x,
            top: selectBox.y,
            width: selectBox.w,
            height: selectBox.h,
            border: "1.5px dashed var(--wb-accent)",
            background: "color-mix(in srgb, var(--wb-accent) 10%, transparent)",
          }}
        />
      ) : null}

      {/* Click-to-Drill-Down Floating Pill on Selected Whiteboard Element */}
      {clickedElement && clickedElementScreen && onDrillDownElement ? (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute z-30 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-full border px-1.5 py-1 shadow-lg backdrop-blur-md"
          style={{
            left: clickedElementScreen.x,
            top: clickedElementScreen.y,
            background: "var(--wb-studio-pill-bg)",
            borderColor: "var(--wb-studio-pill-border)",
            color: "var(--wb-studio-ink)",
          }}
        >
          <button
            type="button"
            onClick={() => {
              const target = clickedElement;
              setClickedElementId(null);
              onDrillDownElement(target, "explain");
            }}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors hover:bg-black/5"
          >
            <Sparkles size={12} style={{ color: "var(--wb-accent)" }} />
            <span>{t("Drill into this")}</span>
          </button>
          {clickedElement.code_ref ? (
            <button
              type="button"
              onClick={() => {
                const target = clickedElement;
                setClickedElementId(null);
                onDrillDownElement(target, "code");
              }}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors hover:bg-black/5"
            >
              <Code2 size={12} style={{ color: "var(--wb-accent)" }} />
              <span>{t("Inspect source")}</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setClickedElementId(null)}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full opacity-60 hover:bg-black/5 hover:opacity-100"
            aria-label={t("Close")}
          >
            <X size={12} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
