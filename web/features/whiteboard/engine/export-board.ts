import type {
  LayoutMode,
  Rect,
  StudentStroke,
  WhiteboardElement,
  WhiteboardTheme,
} from "../model/types";
import { computeBoardLayout } from "./layout";
import {
  buildEdgePaths,
  buildHighlightPaths,
  buildShapePaths,
  stagePointToWorld,
  toneColors,
} from "./rough-renderer";

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function strokePointsToPath(points: [number, number][]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)} l 0.1 0.1`;
  let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i][0].toFixed(1)} ${points[i][1].toFixed(1)}`;
  }
  return d;
}

function wrapLines(text: string, maxChars: number): string[] {
  const trimmed = (text || "").trim();
  if (!trimmed) return [];
  const rawLines = trimmed.split("\n");
  const out: string[] = [];
  for (const line of rawLines) {
    if (line.length <= maxChars) {
      out.push(line);
      continue;
    }
    let cur = "";
    for (const ch of line) {
      cur += ch;
      if (cur.length >= maxChars) {
        out.push(cur);
        cur = "";
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

export interface BoardExportOptions {
  elements: WhiteboardElement[];
  layout: LayoutMode;
  theme: WhiteboardTheme;
  studentStrokes?: StudentStroke[];
  title?: string;
}

/**
 * Generates a crisp, self-contained vector SVG of the entire whiteboard
 * (including rough hand-drawn shapes, edges, badges, code references, callouts,
 * and student ink strokes) suitable for direct SVG download or 2x Retina PNG rasterization.
 */
export function buildBoardExportSvg({
  elements,
  layout,
  theme,
  studentStrokes = [],
  title,
}: BoardExportOptions): { svg: string; width: number; height: number } {
  const { rects, bounds } = computeBoardLayout(elements, layout);
  const pad = 44;
  const minX = Math.floor(bounds.x - pad);
  const minY = Math.floor(bounds.y - pad);
  const width = Math.max(800, Math.ceil(bounds.w + pad * 2));
  const height = Math.max(460, Math.ceil(bounds.h + pad * 2));

  const bg = theme === "chalkboard" ? "#1c3329" : "#ffffff";
  const subtleInk = theme === "chalkboard" ? "#b6cdc2" : "#6c6960";
  const fontHand =
    "'Kalam', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', system-ui, sans-serif";
  const fontMono = "'JetBrains Mono', 'Fira Code', ui-monospace, monospace";

  const chunks: string[] = [];
  chunks.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}">`,
  );
  chunks.push(`<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${bg}" />`);

  // Subtle corner watermark
  if (title) {
    chunks.push(
      `<text x="${minX + 20}" y="${minY + height - 14}" fill="${subtleInk}" opacity="0.55" font-size="11" font-family="${fontHand}">DeepTutor · ${escapeXml(title)}</text>`,
    );
  }

  // Layer 1: Vector shapes, edges, highlights, sketches
  for (const el of elements) {
    const colors = toneColors(el.tone, theme);

    if (el.kind === "edge") {
      const fromRect = el.from_id ? rects.get(el.from_id) : undefined;
      const toRect = el.to_id ? rects.get(el.to_id) : undefined;
      if (!fromRect || !toRect) continue;
      const { paths, labelPos } = buildEdgePaths(el, fromRect, toRect, theme, true);
      for (const p of paths) {
        chunks.push(
          `<path d="${p.d}" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${p.dashed ? ' stroke-dasharray="6 5"' : ""} />`,
        );
      }
      if (el.label) {
        chunks.push(
          `<text x="${labelPos.x.toFixed(1)}" y="${labelPos.y.toFixed(1)}" text-anchor="middle" fill="${colors.text}" font-size="13" font-weight="500" font-family="${fontHand}">${escapeXml(el.label)}</text>`,
        );
      }
      continue;
    }

    if (el.kind === "highlight_ring") {
      const targets = (el.target_ids || [])
        .map((tid) => rects.get(tid))
        .filter((r): r is Rect => Boolean(r));
      const { paths, labelPos } = buildHighlightPaths(el, targets, theme, true);
      for (const p of paths) {
        chunks.push(
          `<path d="${p.d}" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />`,
        );
      }
      if (el.label) {
        chunks.push(
          `<text x="${labelPos.x.toFixed(1)}" y="${labelPos.y.toFixed(1)}" text-anchor="middle" fill="${colors.text}" font-size="13" font-weight="600" font-family="${fontHand}">${escapeXml(el.label)}</text>`,
        );
      }
      continue;
    }

    const rect = rects.get(el.id);
    if (!rect) continue;
    const paths = buildShapePaths(el, rect, theme, true);
    for (const p of paths) {
      chunks.push(
        `<path d="${p.d}" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${p.dashed ? ' stroke-dasharray="6 5"' : ""} />`,
      );
    }

    if (el.kind === "sketch" && el.label && el.points && el.points.length > 0) {
      const pts = el.points.map(stagePointToWorld);
      const mid = pts[Math.floor(pts.length / 2)];
      chunks.push(
        `<text x="${mid[0].toFixed(1)}" y="${(mid[1] - 12).toFixed(1)}" text-anchor="middle" fill="${colors.text}" font-size="13.5" font-weight="500" font-family="${fontHand}">${escapeXml(el.label)}</text>`,
      );
    }
  }

  // Layer 2: Semantic Typography (Text, Nodes with Badge & Code Ref, Sections, Callouts, etc.)
  for (const el of elements) {
    const rect = rects.get(el.id);
    if (!rect) continue;
    const colors = toneColors(el.tone, theme);

    if (el.kind === "text" && el.text) {
      const fontSize =
        el.variant === "title"
          ? 30
          : el.variant === "heading"
            ? 20
            : el.variant === "caption"
              ? 13
              : 16;
      const anchor =
        el.align === "left" ? "start" : el.align === "right" ? "end" : "middle";
      const tx =
        el.align === "left"
          ? rect.x
          : el.align === "right"
            ? rect.x + rect.w
            : rect.x + rect.w / 2;
      chunks.push(
        `<text x="${tx.toFixed(1)}" y="${(rect.y + rect.h * 0.65).toFixed(1)}" text-anchor="${anchor}" fill="${colors.text}" font-size="${fontSize}" font-weight="${el.variant === "title" ? "600" : "500"}" font-family="${fontHand}">${escapeXml(el.text)}</text>`,
      );
      continue;
    }

    if (el.kind === "section" && el.title) {
      chunks.push(
        `<text x="${(rect.x + 14).toFixed(1)}" y="${(rect.y + 22).toFixed(1)}" fill="${colors.text}" font-size="13.5" font-weight="600" font-family="${fontHand}">${escapeXml(el.title)}</text>`,
      );
      continue;
    }

    if (el.kind === "node" && (el.label || el.sublabel || el.badge || el.code_ref)) {
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      const hasBadge = Boolean(el.badge);
      const hasCode = Boolean(el.code_ref);
      const hasSub = Boolean(el.sublabel);
      let labelY = cy + 4;
      if (hasBadge && (hasSub || hasCode)) labelY = cy - 1;
      else if (hasBadge) labelY = cy + 9;
      else if (hasSub || hasCode) labelY = cy - 7;

      if (el.badge) {
        const bw = Math.min(rect.w - 16, Math.max(46, el.badge.length * 7.5 + 16));
        const bx = cx - bw / 2;
        const by = rect.y + 8;
        chunks.push(
          `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="17" rx="8.5" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="0.9" />`,
        );
        chunks.push(
          `<text x="${cx.toFixed(1)}" y="${(by + 12).toFixed(1)}" text-anchor="middle" fill="${colors.text}" font-size="10" font-weight="600" font-family="${fontHand}">${escapeXml(el.badge)}</text>`,
        );
      }

      if (el.label) {
        chunks.push(
          `<text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" fill="${colors.text}" font-size="15" font-weight="600" font-family="${fontHand}">${escapeXml(el.label)}</text>`,
        );
      }

      if (el.sublabel) {
        chunks.push(
          `<text x="${cx.toFixed(1)}" y="${(labelY + 17).toFixed(1)}" text-anchor="middle" fill="${subtleInk}" font-size="11.5" font-family="${fontHand}">${escapeXml(el.sublabel)}</text>`,
        );
      }

      if (el.code_ref) {
        const refText = el.code_ref.length > 34 ? `…${el.code_ref.slice(-32)}` : el.code_ref;
        const ry = rect.y + rect.h - 11;
        chunks.push(
          `<text x="${cx.toFixed(1)}" y="${ry.toFixed(1)}" text-anchor="middle" fill="${subtleInk}" font-size="9.5" font-family="${fontMono}">${escapeXml(refText)}</text>`,
        );
      }
      continue;
    }

    if (el.kind === "formula") {
      const content = el.steps?.length ? el.steps.join("  ⇒  ") : el.latex || "";
      chunks.push(
        `<text x="${(rect.x + rect.w / 2).toFixed(1)}" y="${(rect.y + rect.h * 0.6).toFixed(1)}" text-anchor="middle" fill="${colors.text}" font-size="15" font-family="${fontMono}">${escapeXml(content)}</text>`,
      );
      continue;
    }

    if (el.kind === "callout") {
      if (el.title) {
        chunks.push(
          `<text x="${(rect.x + 16).toFixed(1)}" y="${(rect.y + 24).toFixed(1)}" fill="${colors.text}" font-size="13.5" font-weight="600" font-family="${fontHand}">${escapeXml(el.title)}</text>`,
        );
      }
      const lines = wrapLines(el.body || "", 32).slice(0, 4);
      lines.forEach((ln, idx) => {
        chunks.push(
          `<text x="${(rect.x + 16).toFixed(1)}" y="${(rect.y + 44 + idx * 17).toFixed(1)}" fill="${subtleInk}" font-size="11.5" font-family="${fontHand}">${escapeXml(ln)}</text>`,
        );
      });
      continue;
    }

    if (el.kind === "bullet_list") {
      let y = rect.y + 22;
      if (el.title) {
        chunks.push(
          `<text x="${(rect.x + 16).toFixed(1)}" y="${y.toFixed(1)}" fill="${colors.text}" font-size="14" font-weight="600" font-family="${fontHand}">${escapeXml(el.title)}</text>`,
        );
        y += 20;
      }
      for (const [idx, item] of (el.items || []).entries()) {
        const prefix = el.ordered ? `${idx + 1}. ` : "• ";
        chunks.push(
          `<text x="${(rect.x + 16).toFixed(1)}" y="${y.toFixed(1)}" fill="${colors.text}" font-size="12" font-family="${fontHand}">${escapeXml(prefix + item)}</text>`,
        );
        y += 18;
      }
      continue;
    }

    if (el.kind === "code_block") {
      let y = rect.y + 20;
      if (el.title) {
        chunks.push(
          `<text x="${(rect.x + 14).toFixed(1)}" y="${y.toFixed(1)}" fill="${colors.text}" font-size="11.5" font-weight="600" font-family="${fontHand}">${escapeXml(el.title)}</text>`,
        );
        y += 18;
      }
      for (const ln of (el.code || "").split("\n").slice(0, 14)) {
        chunks.push(
          `<text x="${(rect.x + 14).toFixed(1)}" y="${y.toFixed(1)}" fill="${colors.text}" font-size="11" font-family="${fontMono}">${escapeXml(ln)}</text>`,
        );
        y += 16;
      }
    }
  }

  // Layer 3: Student Freehand Strokes
  for (const st of studentStrokes) {
    const d = strokePointsToPath(st.points);
    if (!d) continue;
    chunks.push(
      `<path d="${d}" fill="none" stroke="${st.color}" stroke-width="${st.width}" stroke-linecap="round" stroke-linejoin="round" opacity="0.92" />`,
    );
  }

  chunks.push("</svg>");
  return { svg: chunks.join("\n"), width, height };
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function sanitizeFilename(raw: string): string {
  const cleaned = (raw || "whiteboard")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "_")
    .slice(0, 60);
  return cleaned || "whiteboard";
}

/**
 * Exports the whiteboard as a crisp 2x Retina PNG image (with automatic SVG
 * fallback if the browser blocks canvas rasterization).
 */
export async function exportBoardAsPng(options: BoardExportOptions): Promise<"png" | "svg"> {
  const { svg, width, height } = buildBoardExportSvg(options);
  const baseName = sanitizeFilename(options.title || "deeptutor-whiteboard");
  const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });

  if (typeof window === "undefined" || typeof document === "undefined") {
    return "svg";
  }

  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("SVG rasterization failed"));
      el.src = svgUrl;
    });

    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(4096, Math.round(width * scale));
    canvas.height = Math.min(4096, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D unavailable");
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.drawImage(img, 0, 0, width, height);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), "image/png"),
    );
    if (!pngBlob) throw new Error("PNG encode failed");
    triggerDownload(pngBlob, `${baseName}.png`);
    return "png";
  } catch {
    triggerDownload(svgBlob, `${baseName}.svg`);
    return "svg";
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
