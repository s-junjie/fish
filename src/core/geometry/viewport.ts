import type { Rect } from "./bounds";

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 64;

export function visibleRectOf(area: Rect, zoom: number, pan: { x: number; y: number }): Rect {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return {
    x: (area.x - pan.x) / z,
    y: (area.y - pan.y) / z,
    width: area.width / z,
    height: area.height / z
  };
}

export function centerInRect(
  rect: Rect,
  size: { width: number; height: number }
): { x: number; y: number } {
  return {
    x: Math.round(rect.x + rect.width / 2 - size.width / 2),
    y: Math.round(rect.y + rect.height / 2 - size.height / 2)
  };
}

export const clampZoom = (zoom: number): number =>
  Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) : 1;

export interface PageViewport {
  x: number;
  y: number;
  zoom: number;
}

export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 100 : deltaY;
  return Math.exp(-Math.max(-80, Math.min(80, pixels)) * 0.015);
}

export const ZOOM_STEPS = [0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64] as const;

export function zoomStep(zoom: number, direction: 1 | -1): number {
  const current = Number.isFinite(zoom) ? zoom : 1;
  if (direction === 1) {
    for (const rung of ZOOM_STEPS) if (rung > current * 1.001) return rung;
    return MAX_ZOOM;
  }
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (ZOOM_STEPS[i] < current * 0.999) return ZOOM_STEPS[i];
  }
  return MIN_ZOOM;
}

export function formatZoomPercent(zoom: number): string {
  const percent = Math.round((Number.isFinite(zoom) ? zoom : 1) * 100 * 100) / 100;
  if (percent >= 10) return `${Math.round(percent)}%`;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(1)}%`;
}

export function normalizePageViewport(raw: unknown): PageViewport | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const { x, y, zoom } = raw as Record<string, unknown>;
  if (typeof x !== "number" || !Number.isFinite(x)) return undefined;
  if (typeof y !== "number" || !Number.isFinite(y)) return undefined;
  if (typeof zoom !== "number" || !Number.isFinite(zoom)) return undefined;
  return { x, y, zoom: clampZoom(zoom) };
}
