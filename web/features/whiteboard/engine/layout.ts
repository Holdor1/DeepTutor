import dagre from "@dagrejs/dagre";
import type { LayoutMode, Rect, WhiteboardElement } from "../model/types";
import { STAGE_HEIGHT, STAGE_WIDTH, stagePointToWorld } from "./rough-renderer";

export interface LayoutResult {
  rects: Map<string, Rect>;
  bounds: Rect;
}

const GUTTER = 28;
const MAX_COLLISION_ITERS = 24;

export function estimateElementSize(el: WhiteboardElement): { w: number; h: number } {
  switch (el.kind) {
    case "text": {
      const chars = (el.text || "").length;
      const variant = el.variant || "label";
      if (variant === "title") {
        return { w: Math.max(240, Math.min(720, chars * 38 + 48)), h: 56 };
      }
      if (variant === "heading") {
        return { w: Math.max(180, Math.min(520, chars * 24 + 36)), h: 38 };
      }
      if (variant === "caption") {
        return { w: Math.max(110, Math.min(360, chars * 14 + 24)), h: 26 };
      }
      return { w: Math.max(96, Math.min(380, chars * 18 + 24)), h: 32 };
    }
    case "sketch": {
      const pts = (el.points || []).map(stagePointToWorld);
      if (pts.length === 0) return { w: 120, h: 60 };
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return {
        w: Math.max(24, Math.max(...xs) - Math.min(...xs)),
        h: Math.max(24, Math.max(...ys) - Math.min(...ys)),
      };
    }
    case "node": {
      const shape = el.shape || "rect";
      if (shape === "sun") return { w: 136, h: 136 };
      if (shape === "dot") return { w: 18, h: 18 };
      const labelLen = (el.label || "").length;
      const subLen = (el.sublabel || "").length;
      const refLen = (el.code_ref || "").length;
      const hasMeta = Boolean(el.badge || el.code_ref);
      const w = Math.max(
        hasMeta ? 196 : 138,
        Math.min(300, Math.max(labelLen * 13, subLen * 10, refLen * 7.2) + 56),
      );
      const h =
        (el.sublabel ? 78 : 58) +
        (el.badge ? 16 : 0) +
        (el.code_ref ? 22 : 0);
      if (shape === "diamond") return { w: Math.max(w, 152), h: Math.max(h, 90) };
      if (shape === "circle") {
        const d = Math.max(88, Math.min(160, labelLen * 11 + 48));
        return { w: d, h: d };
      }
      if (shape === "cloud") return { w: Math.max(w, 160), h: Math.max(h, 88) };
      return { w, h };
    }
    case "formula": {
      const stepCount = el.steps?.length ? Math.max(1, el.revealed_steps ?? el.steps.length) : 1;
      const maxChars = Math.max(
        (el.latex || "").length,
        ...(el.steps || []).map((s) => s.length),
      );
      const w = Math.max(220, Math.min(460, maxChars * 7.5 + 84));
      const h = (el.label ? 30 : 12) + stepCount * 46 + 24;
      return { w, h };
    }
    case "code_block": {
      const lines = (el.code || "").split("\n");
      const maxLine = Math.max(20, ...lines.map((l) => l.length));
      const w = Math.max(260, Math.min(480, maxLine * 7.4 + 44));
      const h = Math.min(340, lines.length * 19 + (el.title ? 46 : 28));
      return { w, h };
    }
    case "callout": {
      const textLen = (el.body || "").length;
      const w = Math.max(220, Math.min(350, 290));
      const lines = Math.ceil(textLen / 24);
      const h = Math.max(76, 46 + lines * 20);
      return { w, h };
    }
    case "table": {
      const cols = Math.max(1, el.headers?.length || 2);
      const rows = (el.rows?.length || 0) + 1;
      return {
        w: Math.max(240, Math.min(540, cols * 118)),
        h: Math.min(360, rows * 34 + (el.title ? 40 : 20)),
      };
    }
    case "bullet_list": {
      const items = el.items || [];
      const maxLen = Math.max(16, ...items.map((it) => it.length));
      const w = Math.max(220, Math.min(390, maxLen * 9.5 + 48));
      const h = (el.title ? 38 : 18) + items.length * 26 + 16;
      return { w, h };
    }
    case "axes_plot":
      return { w: 360, h: 260 };
    case "section":
      return { w: 320, h: 200 };
    default:
      return { w: 180, h: 64 };
  }
}

/**
 * Deterministic hybrid layout engine:
 * - Freehand Sitor illustrations (elements with normalized 0..100 stage coords
 *   or sketch paths) map directly onto the clean 1000x560 16:9 stage.
 * - Flowcharts/architecture diagrams without explicit coords use Dagre +
 *   zone-shelf placement with iterative AABB collision separation & pinning.
 */
export function computeBoardLayout(
  elements: WhiteboardElement[],
  layout: LayoutMode,
  pinnedRects?: Map<string, Rect>,
  measuredSizes?: Map<string, { w: number; h: number }>,
): LayoutResult {
  const rects = new Map<string, Rect>();
  const pinnedIds = new Set<string>();
  const explicitIds = new Set<string>();

  if (pinnedRects) {
    for (const [id, r] of pinnedRects.entries()) {
      rects.set(id, { ...r });
      pinnedIds.add(id);
    }
  }

  const placeable = elements.filter(
    (el) => el.kind !== "edge" && el.kind !== "highlight_ring" && el.kind !== "section",
  );
  const edges = elements.filter((el) => el.kind === "edge");
  const sections = elements.filter((el) => el.kind === "section");

  let hasExplicitStageCoords = false;

  // Stage 0: Place sketch paths and elements with normalized (x, y) stage placement.
  const autoPlaceable: WhiteboardElement[] = [];
  for (const el of placeable) {
    if (el.kind === "sketch" && el.points && el.points.length >= 2) {
      hasExplicitStageCoords = true;
      const pts = el.points.map(stagePointToWorld);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const pad = Math.max(10, (el.amplitude ?? 0) * (STAGE_HEIGHT / 100));
      const minX = Math.min(...xs) - pad;
      const minY = Math.min(...ys) - pad;
      const maxX = Math.max(...xs) + pad;
      const maxY = Math.max(...ys) + pad;
      rects.set(el.id, {
        x: minX,
        y: minY,
        w: Math.max(20, maxX - minX),
        h: Math.max(20, maxY - minY),
      });
      explicitIds.add(el.id);
      continue;
    }

    const px = el.placement?.x;
    const py = el.placement?.y;
    if (typeof px === "number" && typeof py === "number") {
      hasExplicitStageCoords = true;
      const baseSize = measuredSizes?.get(el.id) ?? estimateElementSize(el);
      const w =
        typeof el.placement?.w === "number"
          ? (el.placement.w / 100) * STAGE_WIDTH
          : baseSize.w;
      const h =
        typeof el.placement?.h === "number"
          ? (el.placement.h / 100) * STAGE_HEIGHT
          : baseSize.h;
      const cx = (px / 100) * STAGE_WIDTH;
      const cy = (py / 100) * STAGE_HEIGHT;
      rects.set(el.id, {
        x: cx - w / 2,
        y: cy - h / 2,
        w,
        h,
      });
      explicitIds.add(el.id);
      continue;
    }

    if (!rects.has(el.id)) {
      autoPlaceable.push(el);
    }
  }

  let existingMaxY = 48;
  for (const [id, r] of rects.entries()) {
    if (!explicitIds.has(id)) {
      existingMaxY = Math.max(existingMaxY, r.y + r.h + 64);
    }
  }

  // Stage 1A: Place elements with explicit relative_to against an already-placed anchor.
  const remaining: WhiteboardElement[] = [];
  for (const el of autoPlaceable) {
    const size = measuredSizes?.get(el.id) ?? estimateElementSize(el);
    const relId = el.placement?.relative_to;
    const anchor = relId ? rects.get(relId) : undefined;
    if (anchor) {
      const pos = el.placement?.position || "below";
      rects.set(el.id, placeRelative(anchor, size, pos));
    } else {
      remaining.push(el);
    }
  }

  // Stage 1B: Dagre layout for remaining nodes (graph/flow) or zone-shelf for split/derivation.
  if (remaining.length > 0) {
    const remainingIds = new Set(remaining.map((el) => el.id));
    const internalEdges = edges.filter(
      (e) => e.from_id && e.to_id && remainingIds.has(e.from_id) && remainingIds.has(e.to_id),
    );
    const hasSplitZones =
      layout === "split_lr" ||
      remaining.some((el) => el.placement?.zone === "left" || el.placement?.zone === "right");

    // Separate header title text so it sits cleanly centered at the top like Sitor!
    const headerItems = remaining.filter(
      (el) => el.placement?.zone === "header" || (el.kind === "text" && el.variant === "title"),
    );
    const bodyItems = remaining.filter((el) => !headerItems.includes(el));

    let bodyStartY = existingMaxY;
    for (const hEl of headerItems) {
      const size = measuredSizes?.get(hEl.id) ?? estimateElementSize(hEl);
      rects.set(hEl.id, {
        x: (STAGE_WIDTH - size.w) / 2,
        y: bodyStartY,
        w: size.w,
        h: size.h,
      });
      bodyStartY += size.h + 36;
    }

    if (bodyItems.length > 0) {
      const bodyIds = new Set(bodyItems.map((el) => el.id));
      const bodyEdges = internalEdges.filter(
        (e) => e.from_id && e.to_id && bodyIds.has(e.from_id) && bodyIds.has(e.to_id),
      );

      if (layout === "architecture") {
        // Layered architectural swimlanes: group by section.id, lay out modules
        // cleanly side-by-side inside each horizontal band with generous clearance.
        const laneOrder: string[] = [];
        const byLane = new Map<string, WhiteboardElement[]>();
        for (const sec of sections) {
          laneOrder.push(sec.id);
          byLane.set(sec.id, []);
        }
        const ungrouped: WhiteboardElement[] = [];
        for (const el of bodyItems) {
          const gid = el.placement?.group_id;
          if (gid && byLane.has(gid)) {
            byLane.get(gid)!.push(el);
          } else {
            ungrouped.push(el);
          }
        }
        if (ungrouped.length > 0) {
          laneOrder.push("__ungrouped__");
          byLane.set("__ungrouped__", ungrouped);
        }

        let cursorY = bodyStartY + 24;
        const maxCols = 4;
        const gapX = 48;
        const gapY = 36;
        const laneGapY = 86;

        for (const laneId of laneOrder) {
          const items = byLane.get(laneId) || [];
          if (items.length === 0) continue;
          const rows: WhiteboardElement[][] = [];
          for (let i = 0; i < items.length; i += maxCols) {
            rows.push(items.slice(i, i + maxCols));
          }
          for (const row of rows) {
            const sizes = row.map((el) => measuredSizes?.get(el.id) ?? estimateElementSize(el));
            const rowW =
              sizes.reduce((sum, s) => sum + s.w, 0) + Math.max(0, row.length - 1) * gapX;
            const rowH = Math.max(...sizes.map((s) => s.h));
            let curX = Math.max(72, (STAGE_WIDTH - rowW) / 2);
            row.forEach((el, idx) => {
              const s = sizes[idx];
              rects.set(el.id, {
                x: curX,
                y: cursorY + (rowH - s.h) / 2,
                w: s.w,
                h: s.h,
              });
              curX += s.w + gapX;
            });
            cursorY += rowH + gapY;
          }
          cursorY += laneGapY - gapY;
        }
      } else if (layout === "roadmap") {
        // Editorial serpentine learning roadmap: 3 milestones per row, alternating L->R and R->L
        const cols = 3;
        const gapX = 72;
        const gapY = 82;
        let cursorY = bodyStartY + 18;
        for (let start = 0; start < bodyItems.length; start += cols) {
          const row = bodyItems.slice(start, start + cols);
          const rowIdx = Math.floor(start / cols);
          const orderedRow = rowIdx % 2 === 1 ? [...row].reverse() : row;
          const sizes = orderedRow.map((el) => measuredSizes?.get(el.id) ?? estimateElementSize(el));
          const rowW =
            sizes.reduce((sum, s) => sum + s.w, 0) + Math.max(0, orderedRow.length - 1) * gapX;
          const rowH = Math.max(...sizes.map((s) => s.h));
          let curX = Math.max(64, (STAGE_WIDTH - rowW) / 2);
          orderedRow.forEach((el, idx) => {
            const s = sizes[idx];
            rects.set(el.id, {
              x: curX,
              y: cursorY + (rowH - s.h) / 2,
              w: s.w,
              h: s.h,
            });
            curX += s.w + gapX;
          });
          cursorY += rowH + gapY;
        }
      } else if (bodyEdges.length > 0 && !hasSplitZones) {
        const g = new dagre.graphlib.Graph();
        g.setGraph({
          rankdir: layout === "flow_lr" ? "LR" : "TB",
          nodesep: 56,
          ranksep: 82,
          marginx: 48,
          marginy: 40,
        });
        g.setDefaultEdgeLabel(() => ({}));

        for (const el of bodyItems) {
          const size = measuredSizes?.get(el.id) ?? estimateElementSize(el);
          g.setNode(el.id, { width: size.w, height: size.h });
        }
        for (const e of bodyEdges) {
          if (e.from_id && e.to_id) g.setEdge(e.from_id, e.to_id);
        }
        dagre.layout(g);

        let minY = Number.POSITIVE_INFINITY;
        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        for (const el of bodyItems) {
          const n = g.node(el.id);
          if (n) {
            minY = Math.min(minY, n.y - n.height / 2);
            minX = Math.min(minX, n.x - n.width / 2);
            maxX = Math.max(maxX, n.x + n.width / 2);
          }
        }
        const graphW = Number.isFinite(maxX - minX) ? maxX - minX : 0;
        const offsetX = graphW < STAGE_WIDTH - 80 ? (STAGE_WIDTH - graphW) / 2 - minX : 0;
        const offsetY = Number.isFinite(minY) ? bodyStartY - minY : bodyStartY;

        for (const el of bodyItems) {
          const n = g.node(el.id);
          const size = measuredSizes?.get(el.id) ?? estimateElementSize(el);
          rects.set(el.id, {
            x: (n ? n.x - n.width / 2 : 60) + offsetX,
            y: (n ? n.y - n.height / 2 : 0) + offsetY,
            w: size.w,
            h: size.h,
          });
        }
      } else {
        const zoneCursors: Record<string, { x: number; y: number }> = {
          header: { x: 80, y: bodyStartY },
          left: { x: 70, y: bodyStartY },
          main: { x: 100, y: bodyStartY },
          right: { x: 520, y: bodyStartY },
          sidebar: { x: 540, y: bodyStartY },
          bottom: { x: 100, y: bodyStartY + 260 },
        };

        const isHorizontalFlow = layout === "flow_lr";
        let flowX = 80;
        let gridCol = 0;

        for (const el of bodyItems) {
          const size = measuredSizes?.get(el.id) ?? estimateElementSize(el);
          const zone = el.placement?.zone || "main";
          if (layout === "grid_2x2") {
            const x = gridCol % 2 === 0 ? 80 : 520;
            const row = Math.floor(gridCol / 2);
            const y = bodyStartY + row * 195;
            rects.set(el.id, { x, y, w: size.w, h: size.h });
            gridCol += 1;
          } else if (isHorizontalFlow && !hasSplitZones) {
            rects.set(el.id, { x: flowX, y: bodyStartY, w: size.w, h: size.h });
            flowX += size.w + 76;
          } else {
            const cursor = zoneCursors[zone] || zoneCursors.main;
            rects.set(el.id, { x: cursor.x, y: cursor.y, w: size.w, h: size.h });
            cursor.y += size.h + 40;
          }
        }
      }
    }
  }

  // Stage 2: Iterative AABB collision separation ONLY on auto-placed unpinned elements.
  const collisionIds = placeable
    .map((el) => el.id)
    .filter((id) => rects.has(id) && !explicitIds.has(id));
  for (let iter = 0; iter < MAX_COLLISION_ITERS; iter++) {
    let moved = false;
    for (let i = 0; i < collisionIds.length; i++) {
      for (let j = i + 1; j < collisionIds.length; j++) {
        const idA = collisionIds[i];
        const idB = collisionIds[j];
        const a = rects.get(idA)!;
        const b = rects.get(idB)!;
        const overlapX = Math.min(a.x + a.w + GUTTER, b.x + b.w + GUTTER) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h + GUTTER, b.y + b.h + GUTTER) - Math.max(a.y, b.y);
        if (overlapX > 0 && overlapY > 0) {
          const aPinned = pinnedIds.has(idA);
          const bPinned = pinnedIds.has(idB);
          if (aPinned && bPinned) continue;
          moved = true;
          if (overlapY <= overlapX * 1.4) {
            if (!bPinned) b.y += overlapY;
            else a.y -= overlapY;
          } else {
            if (!bPinned) b.x += overlapX;
            else a.x -= overlapX;
          }
        }
      }
    }
    if (!moved) break;
  }

  // Stage 3: Wrap section containers tightly around their child elements.
  for (const sec of sections) {
    const children = placeable
      .filter((el) => el.placement?.group_id === sec.id && rects.has(el.id))
      .map((el) => rects.get(el.id)!);
    if (children.length > 0) {
      const padX = 24;
      const padTop = 40;
      const padBottom = 22;
      const minX = Math.min(...children.map((r) => r.x));
      const minY = Math.min(...children.map((r) => r.y));
      const maxX = Math.max(...children.map((r) => r.x + r.w));
      const maxY = Math.max(...children.map((r) => r.y + r.h));
      rects.set(sec.id, {
        x: minX - padX,
        y: minY - padTop,
        w: maxX - minX + padX * 2,
        h: maxY - minY + padTop + padBottom,
      });
    } else if (!rects.has(sec.id)) {
      const size = estimateElementSize(sec);
      rects.set(sec.id, { x: 50, y: existingMaxY, w: size.w, h: size.h });
    }
  }

  // Compute global bounds (keep exact 16:9 Sitor stage framing for freehand scenes!)
  let minX = hasExplicitStageCoords ? 0 : Number.POSITIVE_INFINITY;
  let minY = hasExplicitStageCoords ? 0 : Number.POSITIVE_INFINITY;
  let maxX = hasExplicitStageCoords ? STAGE_WIDTH : Number.NEGATIVE_INFINITY;
  let maxY = hasExplicitStageCoords ? STAGE_HEIGHT : Number.NEGATIVE_INFINITY;
  for (const r of rects.values()) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  const pad = hasExplicitStageCoords ? 12 : 48;
  const bounds: Rect = Number.isFinite(minX)
    ? { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
    : { x: 0, y: 0, w: STAGE_WIDTH, h: STAGE_HEIGHT };

  return { rects, bounds };
}

function placeRelative(
  anchor: Rect,
  size: { w: number; h: number },
  position: string,
): Rect {
  const gap = 54;
  switch (position) {
    case "right_of":
      return { x: anchor.x + anchor.w + gap, y: anchor.y, w: size.w, h: size.h };
    case "left_of":
      return { x: anchor.x - size.w - gap, y: anchor.y, w: size.w, h: size.h };
    case "above":
      return { x: anchor.x, y: anchor.y - size.h - gap, w: size.w, h: size.h };
    case "inside":
      return { x: anchor.x + 20, y: anchor.y + 40, w: size.w, h: size.h };
    case "align_top":
      return { x: anchor.x + anchor.w + gap, y: anchor.y, w: size.w, h: size.h };
    case "below":
    default:
      return { x: anchor.x, y: anchor.y + anchor.h + gap, w: size.w, h: size.h };
  }
}
