import { Rect } from "./bounds";

export interface FitResult {
  zoom: number;
  pan: { x: number; y: number };
}

export interface FitOptions {
  margin?: number;
  minZoom?: number;
  maxZoom?: number;
}

export function fitRect(bounds: Rect | null, area: Rect, options: FitOptions = {}): FitResult | null {
  const { margin = 48, minZoom = 0.1, maxZoom = 5 } = options;
  if (area.width <= 0 || area.height <= 0) return null;

  if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
    return { zoom: 1, pan: { x: area.x + area.width / 2, y: area.y + area.height / 2 } };
  }

  const usableWidth = Math.max(1, area.width - margin * 2);
  const usableHeight = Math.max(1, area.height - margin * 2);
  const raw = Math.min(usableWidth / bounds.width, usableHeight / bounds.height);
  const zoom = Number.isFinite(raw) ? Math.min(maxZoom, Math.max(minZoom, raw)) : 1;

  return {
    zoom,
    pan: {
      x: area.x + area.width / 2 - (bounds.x + bounds.width / 2) * zoom,
      y: area.y + area.height / 2 - (bounds.y + bounds.height / 2) * zoom
    }
  };
}
