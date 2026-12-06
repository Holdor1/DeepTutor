import rough from "roughjs";
import type { Drawable, Options as RoughOptions } from "roughjs/bin/core";
import type {
  ActivePenTip,
  Rect,
  Tone,
  WhiteboardElement,
  WhiteboardTheme,
} from "../model/types";

export const STAGE_WIDTH = 1000;
export const STAGE_HEIGHT = 560;

export interface RenderedSvgPath {
  d: string;
  stroke: string;
  strokeWidth: number;
  fill: string;
  opacity?: number;
  dashed?: boolean;
  isFill?: boolean;
  markerSlot?: ActivePenTip["markerSlot"];
}

export interface RenderedElementPaths {
  elementId: string;
  paths: RenderedSvgPath[];
}

export interface SitorMarkerSpec {
  slot: ActivePenTip["markerSlot"];
  label: string;
  whiteboardColor: string;
  chalkboardColor: string;
}

/** Exact Sitor 5-marker dry-erase palette sitting on the aluminum tray. */
export const SITOR_MARKERS: readonly SitorMarkerSpec[] = [
  { slot: "black", label: "Black", whiteboardColor: "#242424", chalkboardColor: "#eef6f1" },
  { slot: "blue", label: "Blue", whiteboardColor: "#2B5EA7", chalkboardColor: "#7dd3fc" },
  { slot: "red", label: "Red", whiteboardColor: "#C84B31", chalkboardColor: "#fca5a5" },
  { slot: "green", label: "Green", whiteboardColor: "#2F855A", chalkboardColor: "#86efac" },
  { slot: "orange", label: "Orange", whiteboardColor: "#D67B27", chalkboardColor: "#fcd34d" },
] as const;

const CHALK_PALETTE: Record<
  Tone,
  { stroke: string; fill: string; text: string; slot: ActivePenTip["markerSlot"] }
> = {
  neutral: { stroke: "#e4efe9", fill: "rgba(228,239,233,0.06)", text: "#eef6f1", slot: "black" },
  blue: { stroke: "#7dd3fc", fill: "rgba(125,211,252,0.12)", text: "#bae6fd", slot: "blue" },
  teal: { stroke: "#5eead4", fill: "rgba(94,234,212,0.12)", text: "#99f6e4", slot: "green" },
  green: { stroke: "#86efac", fill: "rgba(134,239,172,0.12)", text: "#bbf7d0", slot: "green" },
  amber: { stroke: "#fcd34d", fill: "rgba(252,211,77,0.16)", text: "#fde68a", slot: "orange" },
  coral: { stroke: "#fda4af", fill: "rgba(253,164,175,0.12)", text: "#fecdd3", slot: "red" },
  purple: { stroke: "#d8b4fe", fill: "rgba(216,180,254,0.12)", text: "#e9d5ff", slot: "blue" },
  red: { stroke: "#fca5a5", fill: "rgba(252,165,165,0.14)", text: "#fecaca", slot: "red" },
};

const WHITEBOARD_PALETTE: Record<
  Tone,
  { stroke: string; fill: string; text: string; slot: ActivePenTip["markerSlot"] }
> = {
  neutral: { stroke: "#282724", fill: "rgba(40,39,36,0.04)", text: "#22211E", slot: "black" },
  blue: { stroke: "#2B5EA7", fill: "rgba(43,94,167,0.08)", text: "#265396", slot: "blue" },
  teal: { stroke: "#207A7C", fill: "rgba(32,122,124,0.08)", text: "#1B686A", slot: "green" },
  green: { stroke: "#2F855A", fill: "rgba(47,133,90,0.08)", text: "#27704B", slot: "green" },
  amber: { stroke: "#C97A2B", fill: "rgba(201,122,43,0.22)", text: "#B2681F", slot: "orange" },
  coral: { stroke: "#C84B31", fill: "rgba(200,75,49,0.09)", text: "#B43E26", slot: "red" },
  purple: { stroke: "#694D9E", fill: "rgba(105,77,158,0.08)", text: "#583E88", slot: "blue" },
  red: { stroke: "#B84233", fill: "rgba(184,66,51,0.09)", text: "#A83A2C", slot: "red" },
};

export function toneColors(tone: Tone | undefined, theme: WhiteboardTheme) {
  const key: Tone = tone && tone in CHALK_PALETTE ? tone : "neutral";
  return theme === "chalkboard" ? CHALK_PALETTE[key] : WHITEBOARD_PALETTE[key];
}

export function colorToMarkerSlot(hex: string | null | undefined): ActivePenTip["markerSlot"] {
  const c = (hex || "").toLowerCase();
  if (
    c.includes("b842") ||
    c.includes("c84b") ||
    c.includes("c453") ||
    c.includes("fca5") ||
    c.includes("fda4") ||
    c.includes("dc26") ||
    c.includes("e11d")
  ) {
    return "red";
  }
  if (
    c.includes("2b5e") ||
    c.includes("2653") ||
    c.includes("7dd3") ||
    c.includes("694d") ||
    c.includes("2563") ||
    c.includes("38bd")
  ) {
    return "blue";
  }
  if (
    c.includes("2f85") ||
    c.includes("2770") ||
    c.includes("207a") ||
    c.includes("86ef") ||
    c.includes("5eea") ||
    c.includes("4ade")
  ) {
    return "green";
  }
  if (
    c.includes("c97a") ||
    c.includes("d67b") ||
    c.includes("d977") ||
    c.includes("fcd3") ||
    c.includes("fde0") ||
    c.includes("b268")
  ) {
    return "orange";
  }
  return "black";
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1_000_000 || 1;
}

const generator = rough.generator();

function drawableToPaths(
  drawable: Drawable,
  markerSlot: ActivePenTip["markerSlot"],
  dashed = false,
): RenderedSvgPath[] {
  const info = generator.toPaths(drawable);
  return info.map((p) => {
    const isSolidFill = p.stroke === "none" && p.fill !== "none";
    return {
      d: p.d,
      stroke: p.stroke && p.stroke !== "none" ? p.stroke : "transparent",
      strokeWidth: p.strokeWidth || 2.0,
      fill: p.fill && p.fill !== "none" ? p.fill : "none",
      dashed,
      isFill: isSolidFill,
      markerSlot,
    };
  });
}

/**
 * Sitor-style clean single-stroke dry-erase options:
 * disableMultiStroke=true eliminates the messy jagged double-line look and
 * produces crisp, confident, organic hand-drawn marker curves and shapes.
 */
function baseOpts(
  id: string,
  stroke: string,
  fill: string,
  handDrawn: boolean,
  extra?: Partial<RoughOptions>,
): RoughOptions {
  return {
    seed: hashSeed(id),
    roughness: handDrawn ? 0.62 : 0.12,
    bowing: handDrawn ? 0.72 : 0.15,
    stroke,
    strokeWidth: 2.1,
    fill,
    fillStyle: "solid",
    disableMultiStroke: true,
    disableMultiStrokeFill: true,
    preserveVertices: true,
    ...extra,
  };
}

function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const rad = Math.min(r, w / 2, h / 2);
  return [
    `M ${x + rad} ${y}`,
    `L ${x + w - rad} ${y}`,
    `Q ${x + w} ${y} ${x + w} ${y + rad}`,
    `L ${x + w} ${y + h - rad}`,
    `Q ${x + w} ${y + h} ${x + w - rad} ${y + h}`,
    `L ${x + rad} ${y + h}`,
    `Q ${x} ${y + h} ${x} ${y + h - rad}`,
    `L ${x} ${y + rad}`,
    `Q ${x} ${y} ${x + rad} ${y}`,
    "Z",
  ].join(" ");
}

function cloudPath(x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w * 0.45;
  const ry = h * 0.42;
  return [
    `M ${cx - rx * 0.6} ${cy + ry * 0.65}`,
    `C ${cx - rx * 1.15} ${cy + ry * 0.65} ${cx - rx * 1.15} ${cy - ry * 0.15} ${cx - rx * 0.68} ${cy - ry * 0.25}`,
    `C ${cx - rx * 0.65} ${cy - ry * 0.95} ${cx - rx * 0.05} ${cy - ry * 1.05} ${cx + rx * 0.18} ${cy - ry * 0.55}`,
    `C ${cx + rx * 0.52} ${cy - ry * 0.95} ${cx + rx * 1.05} ${cy - ry * 0.5} ${cx + rx * 0.85} ${cy + ry * 0.05}`,
    `C ${cx + rx * 1.12} ${cy + ry * 0.25} ${cx + rx * 0.92} ${cy + ry * 0.65} ${cx + rx * 0.52} ${cy + ry * 0.65}`,
    "Z",
  ].join(" ");
}

export function stagePointToWorld(pt: [number, number]): [number, number] {
  return [(pt[0] / 100) * STAGE_WIDTH, (pt[1] / 100) * STAGE_HEIGHT];
}

export function buildShapePaths(
  el: WhiteboardElement,
  rect: Rect,
  theme: WhiteboardTheme,
  handDrawn = true,
): RenderedSvgPath[] {
  const colors = toneColors(el.tone, theme);
  const fillStyle = el.fill_style ?? "tint";

  if (el.kind === "text") {
    // Frameless Sitor handwritten typography — zero border box!
    return [];
  }

  if (el.kind === "sketch") {
    return buildSketchPaths(el, theme, handDrawn);
  }

  if (el.kind === "section") {
    const dashedOpts = baseOpts(el.id, colors.stroke, colors.fill, handDrawn, {
      strokeWidth: 1.5,
      roughness: handDrawn ? 0.45 : 0.1,
    });
    return drawableToPaths(
      generator.path(roundedRectPath(rect.x, rect.y, rect.w, rect.h, 16), dashedOpts),
      colors.slot,
      true,
    );
  }

  if (el.kind === "node") {
    const shape = el.shape || "rect";
    const fillVal =
      fillStyle === "none"
        ? "none"
        : fillStyle === "hachure"
          ? colors.stroke
          : colors.fill;
    const hachureExtra: Partial<RoughOptions> =
      fillStyle === "hachure"
        ? {
            fillStyle: "hachure",
            hachureAngle: -45,
            hachureGap: 6.5,
            fillWeight: 1.35,
          }
        : {};
    const opts = baseOpts(el.id, colors.stroke, fillVal, handDrawn, hachureExtra);

    if (shape === "sun") {
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      const r = Math.min(rect.w, rect.h) * 0.34;
      const sunOpts = baseOpts(el.id, colors.stroke, colors.stroke, handDrawn, {
        strokeWidth: 2.2,
        fillStyle: "hachure",
        hachureAngle: -46,
        hachureGap: 5.5,
        fillWeight: 1.25,
        roughness: handDrawn ? 0.55 : 0.1,
      });
      const paths = drawableToPaths(
        generator.ellipse(cx, cy, r * 2, r * 2, sunOpts),
        colors.slot,
      );
      // 9 crisp radiating marker rays matching Sitor's sun!
      const rayCount = 9;
      const innerR = r + 9;
      const outerR = r + 23;
      const rayOpts = baseOpts(`${el.id}_rays`, colors.stroke, "none", handDrawn, {
        strokeWidth: 2.0,
        roughness: handDrawn ? 0.45 : 0.1,
      });
      for (let i = 0; i < rayCount; i++) {
        const angle = (i / rayCount) * Math.PI * 2 - Math.PI / 2;
        const x1 = cx + Math.cos(angle) * innerR;
        const y1 = cy + Math.sin(angle) * innerR;
        const x2 = cx + Math.cos(angle) * outerR;
        const y2 = cy + Math.sin(angle) * outerR;
        paths.push(...drawableToPaths(generator.line(x1, y1, x2, y2, rayOpts), colors.slot));
      }
      return paths;
    }

    if (shape === "dot") {
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      const d = Math.max(12, Math.min(rect.w, rect.h));
      const dotOpts = baseOpts(
        el.id,
        colors.stroke,
        theme === "whiteboard" ? "rgba(38,37,34,0.06)" : colors.fill,
        handDrawn,
        { strokeWidth: 1.8, roughness: handDrawn ? 0.5 : 0.1 },
      );
      return drawableToPaths(generator.ellipse(cx, cy, d, d, dotOpts), colors.slot);
    }

    if (shape === "circle") {
      return drawableToPaths(
        generator.ellipse(
          rect.x + rect.w / 2,
          rect.y + rect.h / 2,
          rect.w,
          rect.h,
          opts,
        ),
        colors.slot,
      );
    }

    if (shape === "cloud") {
      return drawableToPaths(
        generator.path(cloudPath(rect.x, rect.y, rect.w, rect.h), opts),
        colors.slot,
      );
    }

    if (shape === "diamond") {
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      return drawableToPaths(
        generator.polygon(
          [
            [cx, rect.y],
            [rect.x + rect.w, cy],
            [cx, rect.y + rect.h],
            [rect.x, cy],
          ],
          opts,
        ),
        colors.slot,
      );
    }

    if (shape === "cylinder") {
      const topH = Math.min(20, rect.h * 0.22);
      const body = drawableToPaths(
        generator.path(
          roundedRectPath(rect.x, rect.y + topH / 2, rect.w, rect.h - topH, 8),
          opts,
        ),
        colors.slot,
      );
      const top = drawableToPaths(
        generator.ellipse(rect.x + rect.w / 2, rect.y + topH / 2, rect.w, topH, opts),
        colors.slot,
      );
      return [...body, ...top];
    }

    const radius = shape === "pill" ? Math.min(rect.w, rect.h) / 2 : 11;
    return drawableToPaths(
      generator.path(roundedRectPath(rect.x, rect.y, rect.w, rect.h, radius), opts),
      colors.slot,
    );
  }

  if (el.kind === "formula") {
    // Clean minimal underline accent instead of a heavy closed box around math!
    const lineOpts = baseOpts(el.id, colors.stroke, "none", handDrawn, {
      strokeWidth: 1.6,
      roughness: handDrawn ? 0.5 : 0.1,
    });
    return drawableToPaths(
      generator.line(rect.x + 12, rect.y + rect.h - 4, rect.x + rect.w - 12, rect.y + rect.h - 4, lineOpts),
      colors.slot,
    );
  }

  if (el.kind === "callout") {
    // Clean hand-drawn left margin bar + light rounded outline
    const barOpts = baseOpts(`${el.id}_bar`, colors.stroke, "none", handDrawn, {
      strokeWidth: 3.0,
      roughness: handDrawn ? 0.5 : 0.1,
    });
    const boxOpts = baseOpts(el.id, colors.stroke, colors.fill, handDrawn, {
      strokeWidth: 1.2,
      roughness: handDrawn ? 0.45 : 0.1,
    });
    return [
      ...drawableToPaths(
        generator.path(roundedRectPath(rect.x, rect.y, rect.w, rect.h, 10), boxOpts),
        colors.slot,
      ),
      ...drawableToPaths(
        generator.line(rect.x + 2, rect.y + 10, rect.x + 2, rect.y + rect.h - 10, barOpts),
        colors.slot,
      ),
    ];
  }

  if (el.kind === "code_block" || el.kind === "table" || el.kind === "bullet_list") {
    const cleanOpts = baseOpts(el.id, colors.stroke, colors.fill, handDrawn, {
      strokeWidth: 1.35,
      roughness: handDrawn ? 0.45 : 0.1,
    });
    return drawableToPaths(
      generator.path(roundedRectPath(rect.x, rect.y, rect.w, rect.h, 10), cleanOpts),
      colors.slot,
    );
  }

  if (el.kind === "axes_plot") {
    return buildAxesPlotPaths(el, rect, theme, handDrawn);
  }

  return [];
}

/**
 * Renders freehand Sitor sketch primitives: smooth arcs, sinusoidal waves,
 * horizon lines, polylines, ellipses, and scattering rays.
 */
export function buildSketchPaths(
  el: WhiteboardElement,
  theme: WhiteboardTheme,
  handDrawn = true,
): RenderedSvgPath[] {
  const rawPts = el.points || [];
  if (rawPts.length < 2) return [];
  const pts = rawPts.map(stagePointToWorld);
  const colors = toneColors(el.tone, theme);
  const sw = el.stroke_width ?? 2.3;
  const shape = el.shape || "curve";
  const opts = baseOpts(
    el.id,
    colors.stroke,
    el.fill_style === "hachure" ? colors.stroke : el.fill_style === "tint" ? colors.fill : "none",
    handDrawn,
    {
      strokeWidth: sw,
      roughness: handDrawn ? 0.48 : 0.08,
      bowing: handDrawn ? 0.55 : 0.1,
      ...(el.fill_style === "hachure"
        ? { fillStyle: "hachure", hachureAngle: -45, hachureGap: 6, fillWeight: 1.3 }
        : {}),
    },
  );

  const paths: RenderedSvgPath[] = [];

  if (shape === "wave") {
    const wavePts = sampleWaveAlongPolyline(
      pts,
      (el.wavelength ?? 7.5) * (STAGE_WIDTH / 100),
      (el.amplitude ?? 1.8) * (STAGE_HEIGHT / 100),
    );
    const d = smoothCatmullRomPath(wavePts);
    paths.push({
      d,
      stroke: colors.stroke,
      strokeWidth: sw,
      fill: "none",
      dashed: Boolean(el.dashed),
      isFill: false,
      markerSlot: colors.slot,
    });
    if (el.arrow === "end" || el.arrow === "both") {
      const n = wavePts.length;
      if (n >= 2) {
        paths.push(
          ...buildArrowhead(
            wavePts[n - 2][0],
            wavePts[n - 2][1],
            wavePts[n - 1][0],
            wavePts[n - 1][1],
            colors.stroke,
            colors.slot,
            `${el.id}_h1`,
            handDrawn,
          ),
        );
      }
    }
    return paths;
  }

  if (shape === "rays") {
    const origin = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const target = pts[i];
      paths.push(
        ...drawableToPaths(
          generator.line(origin[0], origin[1], target[0], target[1], {
            ...opts,
            seed: hashSeed(`${el.id}_r_${i}`),
          }),
          colors.slot,
          Boolean(el.dashed),
        ),
      );
      if (el.arrow === "end" || el.arrow === "both") {
        paths.push(
          ...buildArrowhead(
            origin[0],
            origin[1],
            target[0],
            target[1],
            colors.stroke,
            colors.slot,
            `${el.id}_rh_${i}`,
            handDrawn,
          ),
        );
      }
    }
    return paths;
  }

  if (shape === "ellipse") {
    const center = pts[0];
    const edge = pts[1];
    const rx = Math.max(8, Math.abs(edge[0] - center[0]));
    const ry = Math.max(8, Math.abs(edge[1] - center[1]) || rx);
    return drawableToPaths(
      generator.ellipse(center[0], center[1], rx * 2, ry * 2, opts),
      colors.slot,
      Boolean(el.dashed),
    );
  }

  if (shape === "line") {
    paths.push(
      ...drawableToPaths(
        generator.line(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1], opts),
        colors.slot,
        Boolean(el.dashed),
      ),
    );
  } else if (shape === "polyline") {
    paths.push(
      ...drawableToPaths(generator.linearPath(pts, opts), colors.slot, Boolean(el.dashed)),
    );
  } else {
    // Smooth organic dry-erase curve (atmosphere arc, horizon, trajectory)
    const d = smoothCatmullRomPath(pts);
    paths.push({
      d,
      stroke: colors.stroke,
      strokeWidth: sw,
      fill: "none",
      dashed: Boolean(el.dashed),
      isFill: false,
      markerSlot: colors.slot,
    });
  }

  if (el.arrow === "end" || el.arrow === "both") {
    const a = pts[pts.length - 2];
    const b = pts[pts.length - 1];
    paths.push(
      ...buildArrowhead(a[0], a[1], b[0], b[1], colors.stroke, colors.slot, `${el.id}_h1`, handDrawn),
    );
  }
  if (el.arrow === "both") {
    const a = pts[1];
    const b = pts[0];
    paths.push(
      ...buildArrowhead(a[0], a[1], b[0], b[1], colors.stroke, colors.slot, `${el.id}_h2`, handDrawn),
    );
  }
  return paths;
}

function sampleWaveAlongPolyline(
  pts: [number, number][],
  wavelengthPx: number,
  amplitudePx: number,
): [number, number][] {
  const out: [number, number][] = [];
  const wl = Math.max(14, wavelengthPx);
  let cumulativeDist = 0;

  for (let seg = 0; seg < pts.length - 1; seg++) {
    const [x1, y1] = pts[seg];
    const [x2, y2] = pts[seg + 1];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1) continue;
    const ux = dx / segLen;
    const uy = dy / segLen;
    const nx = -uy;
    const ny = ux;
    const steps = Math.max(18, Math.ceil(segLen / 5));

    for (let i = seg === 0 ? 0 : 1; i <= steps; i++) {
      const frac = i / steps;
      const dist = cumulativeDist + frac * segLen;
      // Soft taper at start/end for natural hand-drawn pen entry/exit
      const envelope = Math.min(1, dist / 14);
      const phase = (dist / wl) * Math.PI * 2;
      const offset = Math.sin(phase) * amplitudePx * envelope;
      out.push([x1 + dx * frac + nx * offset, y1 + dy * frac + ny * offset]);
    }
    cumulativeDist += segLen;
  }
  return out;
}

function smoothCatmullRomPath(pts: [number, number][]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  if (pts.length === 2) {
    return `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)} L ${pts[1][0].toFixed(1)} ${pts[1][1].toFixed(1)}`;
  }
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

export function buildEdgePaths(
  el: WhiteboardElement,
  fromRect: Rect,
  toRect: Rect,
  theme: WhiteboardTheme,
  handDrawn = true,
): { paths: RenderedSvgPath[]; labelPos: { x: number; y: number } } {
  const colors = toneColors(el.tone, theme);
  const { start, end } = computePerimeterAnchors(fromRect, toRect);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const mx = (start.x + end.x) / 2;
  const my = (start.y + end.y) / 2;

  const isCurved = el.style === "curved";
  const isDashed = el.style === "dashed";
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const curveOffset = isCurved ? Math.min(48, len * 0.22) : Math.min(8, len * 0.03);
  const cx = mx + nx * curveOffset;
  const cy = my + ny * curveOffset;

  const opts = baseOpts(el.id, colors.stroke, "none", handDrawn, {
    strokeWidth: 2.0,
    roughness: handDrawn ? 0.55 : 0.1,
  });

  const curveDrawable = generator.curve(
    [
      [start.x, start.y],
      [cx, cy],
      [end.x, end.y],
    ],
    opts,
  );
  const paths = drawableToPaths(curveDrawable, colors.slot, isDashed);

  const arrow = el.arrow || "end";
  if (arrow === "end" || arrow === "both") {
    paths.push(
      ...buildArrowhead(cx, cy, end.x, end.y, colors.stroke, colors.slot, el.id + "_h1", handDrawn),
    );
  }
  if (arrow === "both") {
    paths.push(
      ...buildArrowhead(cx, cy, start.x, start.y, colors.stroke, colors.slot, el.id + "_h2", handDrawn),
    );
  }

  return {
    paths,
    labelPos: { x: cx, y: cy - 11 },
  };
}

function buildArrowhead(
  fromX: number,
  fromY: number,
  tipX: number,
  tipY: number,
  stroke: string,
  markerSlot: ActivePenTip["markerSlot"],
  seedKey: string,
  handDrawn: boolean,
): RenderedSvgPath[] {
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  const headLen = 10;
  const spread = 0.46;
  const leftX = tipX - headLen * Math.cos(angle - spread);
  const leftY = tipY - headLen * Math.sin(angle - spread);
  const rightX = tipX - headLen * Math.cos(angle + spread);
  const rightY = tipY - headLen * Math.sin(angle + spread);

  const opts = baseOpts(seedKey, stroke, "none", handDrawn, {
    strokeWidth: 2.0,
    roughness: handDrawn ? 0.45 : 0.1,
  });
  return [
    ...drawableToPaths(generator.line(leftX, leftY, tipX, tipY, opts), markerSlot),
    ...drawableToPaths(generator.line(rightX, rightY, tipX, tipY, opts), markerSlot),
  ];
}

export function buildHighlightPaths(
  el: WhiteboardElement,
  targetRects: Rect[],
  theme: WhiteboardTheme,
  handDrawn = true,
): { paths: RenderedSvgPath[]; labelPos: { x: number; y: number } } {
  if (targetRects.length === 0) {
    return { paths: [], labelPos: { x: 0, y: 0 } };
  }
  const minX = Math.min(...targetRects.map((r) => r.x));
  const minY = Math.min(...targetRects.map((r) => r.y));
  const maxX = Math.max(...targetRects.map((r) => r.x + r.w));
  const maxY = Math.max(...targetRects.map((r) => r.y + r.h));
  const pad = 12;
  const rect: Rect = {
    x: minX - pad,
    y: minY - pad,
    w: maxX - minX + pad * 2,
    h: maxY - minY + pad * 2,
  };
  const colors = toneColors(el.tone || "red", theme);
  const effect = el.effect || "ring";
  const opts = baseOpts(el.id, colors.stroke, "none", handDrawn, {
    strokeWidth: 2.4,
    roughness: handDrawn ? 0.95 : 0.2,
  });

  if (effect === "underline") {
    const y = maxY + 6;
    return {
      paths: drawableToPaths(generator.line(minX, y, maxX, y, opts), colors.slot),
      labelPos: { x: (minX + maxX) / 2, y: y + 20 },
    };
  }
  if (effect === "bracket") {
    const x = maxX + 10;
    const paths = [
      ...drawableToPaths(generator.line(x - 6, minY, x, minY, opts), colors.slot),
      ...drawableToPaths(generator.line(x, minY, x, maxY, opts), colors.slot),
      ...drawableToPaths(generator.line(x - 6, maxY, x, maxY, opts), colors.slot),
    ];
    return { paths, labelPos: { x: x + 12, y: (minY + maxY) / 2 } };
  }
  return {
    paths: drawableToPaths(
      generator.ellipse(
        rect.x + rect.w / 2,
        rect.y + rect.h / 2,
        rect.w * 1.12,
        rect.h * 1.18,
        opts,
      ),
      colors.slot,
    ),
    labelPos: { x: rect.x + rect.w / 2, y: rect.y - 10 },
  };
}

function buildAxesPlotPaths(
  el: WhiteboardElement,
  rect: Rect,
  theme: WhiteboardTheme,
  handDrawn: boolean,
): RenderedSvgPath[] {
  const pad = 28;
  const x0 = rect.x + pad;
  const y0 = rect.y + pad + 16;
  const w = Math.max(80, rect.w - pad * 2);
  const h = Math.max(80, rect.h - pad * 2 - 16);
  const [xMin, xMax] = el.x_range || [-5, 5];
  const [yMin, yMax] = el.y_range || [-5, 5];

  const toScreen = (mx: number, my: number): [number, number] => [
    x0 + ((mx - xMin) / (xMax - xMin)) * w,
    y0 + h - ((my - yMin) / (yMax - yMin)) * h,
  ];

  const axisColor = toneColors("neutral", theme);
  const axisOpts = baseOpts(el.id + "_axes", axisColor.stroke, "none", handDrawn, {
    strokeWidth: 1.7,
  });

  const paths: RenderedSvgPath[] = [];
  const originY = yMin <= 0 && yMax >= 0 ? toScreen(0, 0)[1] : y0 + h;
  const originX = xMin <= 0 && xMax >= 0 ? toScreen(0, 0)[0] : x0;
  paths.push(...drawableToPaths(generator.line(x0, originY, x0 + w, originY, axisOpts), "black"));
  paths.push(...drawableToPaths(generator.line(originX, y0 + h, originX, y0, axisOpts), "black"));

  for (const series of el.series || []) {
    const sColors = toneColors(series.tone || "blue", theme);
    const sOpts = baseOpts(el.id + "_" + series.id, sColors.stroke, "none", handDrawn, {
      strokeWidth: 2.2,
      roughness: handDrawn ? 0.55 : 0.12,
    });
    const pts: [number, number][] = [];
    if (series.kind === "fn" && series.expr) {
      const fn = compileSafeMathExpr(series.expr);
      if (fn) {
        const samples = 48;
        for (let i = 0; i <= samples; i++) {
          const x = xMin + ((xMax - xMin) * i) / samples;
          const y = fn(x);
          if (Number.isFinite(y) && y >= yMin - 2 && y <= yMax + 2) {
            pts.push(toScreen(x, Math.max(yMin, Math.min(yMax, y))));
          }
        }
      }
    } else if (series.coords && series.coords.length > 0) {
      for (const [mx, my] of series.coords) {
        pts.push(toScreen(mx, my));
      }
    }
    if (pts.length >= 2) {
      paths.push(...drawableToPaths(generator.linearPath(pts, sOpts), sColors.slot));
    }
  }
  return paths;
}

function compileSafeMathExpr(expr: string): ((x: number) => number) | null {
  const cleaned = expr.replace(/\^/g, "**").trim();
  if (!/^[0-9xX+\-*/().,\s\w]+$/.test(cleaned)) return null;
  if (/(constructor|prototype|window|global|process|return|function|=>)/i.test(cleaned)) {
    return null;
  }
  try {
    const fn = new Function(
      "x",
      `const sin=Math.sin,cos=Math.cos,tan=Math.tan,sqrt=Math.sqrt,abs=Math.abs,exp=Math.exp,log=Math.log,pow=Math.pow,pi=Math.PI,PI=Math.PI,e=Math.E; return (${cleaned});`,
    ) as (x: number) => number;
    const probe = fn(0);
    return typeof probe === "number" ? fn : null;
  } catch {
    return null;
  }
}

function computePerimeterAnchors(from: Rect, to: Rect) {
  const fc = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const tc = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  return {
    start: intersectRectRay(from, fc, tc),
    end: intersectRectRay(to, tc, fc),
  };
}

function intersectRectRay(
  rect: Rect,
  origin: { x: number; y: number },
  target: { x: number; y: number },
): { x: number; y: number } {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return origin;
  const hw = rect.w / 2;
  const hh = rect.h / 2;
  const tx = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const ty = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty);
  return { x: origin.x + dx * t, y: origin.y + dy * t };
}
