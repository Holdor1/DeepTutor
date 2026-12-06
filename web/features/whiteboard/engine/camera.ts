import type { CameraState, Rect } from "../model/types";

export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 2.4;

export function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

/**
 * Compute camera framing for *targetRect* inside a viewport of (vw, vh),
 * reserving bottom safe space for subtitles and top margin for toolbars.
 */
export function fitRectToViewport(
  targetRect: Rect,
  viewportW: number,
  viewportH: number,
  options?: { minZoom?: number; maxZoom?: number; padX?: number; padTop?: number; padBottom?: number },
): CameraState {
  const padX = options?.padX ?? 44;
  const padTop = options?.padTop ?? 36;
  const padBottom = options?.padBottom ?? 76;
  const availW = Math.max(120, viewportW - padX * 2);
  const availH = Math.max(120, viewportH - padTop - padBottom);

  const rawZoom = Math.min(
    availW / Math.max(1, targetRect.w),
    availH / Math.max(1, targetRect.h),
  );
  const zoom = Math.max(
    options?.minZoom ?? 0.55,
    Math.min(options?.maxZoom ?? 1.2, clampZoom(rawZoom)),
  );

  const cx = targetRect.x + targetRect.w / 2;
  const cy = targetRect.y + targetRect.h / 2;
  const viewCx = padX + availW / 2;
  const viewCy = padTop + availH / 2;

  return {
    x: viewCx - cx * zoom,
    y: viewCy - cy * zoom,
    zoom,
  };
}

export function stepCamera(
  current: CameraState,
  target: CameraState,
  dtSeconds: number,
): { next: CameraState; settled: boolean } {
  const alpha = 1 - Math.exp(-8.5 * Math.min(0.1, Math.max(0.001, dtSeconds)));
  const nx = current.x + (target.x - current.x) * alpha;
  const ny = current.y + (target.y - current.y) * alpha;
  const nz = current.zoom + (target.zoom - current.zoom) * alpha;

  const settled =
    Math.abs(target.x - nx) < 0.4 &&
    Math.abs(target.y - ny) < 0.4 &&
    Math.abs(target.zoom - nz) < 0.002;

  return {
    next: settled ? { ...target } : { x: nx, y: ny, zoom: nz },
    settled,
  };
}

export function zoomAtScreenPoint(
  camera: CameraState,
  screenX: number,
  screenY: number,
  nextZoomRaw: number,
): CameraState {
  const nextZoom = clampZoom(nextZoomRaw);
  const worldX = (screenX - camera.x) / camera.zoom;
  const worldY = (screenY - camera.y) / camera.zoom;
  return {
    x: screenX - worldX * nextZoom,
    y: screenY - worldY * nextZoom,
    zoom: nextZoom,
  };
}

export function screenToWorld(
  camera: CameraState,
  screenX: number,
  screenY: number,
): { x: number; y: number } {
  return {
    x: (screenX - camera.x) / camera.zoom,
    y: (screenY - camera.y) / camera.zoom,
  };
}

export function worldToScreen(
  camera: CameraState,
  worldX: number,
  worldY: number,
): { x: number; y: number } {
  return {
    x: worldX * camera.zoom + camera.x,
    y: worldY * camera.zoom + camera.y,
  };
}
