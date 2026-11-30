import { getActivePage } from "../dsl/document-ops";
import type { DesignDocument, OverlayPosition, OverlaySpec } from "../dsl/types";
import type { Rect } from "../geometry/bounds";
import { overlayFrames, presentationFrameIdOf } from "../presentation/frames";

export interface OverlaySnapResult {
  x: number;
  y: number;
  guideX: number | null;
  guideY: number | null;
}

export function hostFrameForElement(
  doc: DesignDocument,
  elementId: string
): { id: string; bounds: Rect } | null {
  const frames = overlayFrames(getActivePage(doc).children ?? []);
  const hostId = presentationFrameIdOf(frames, doc, elementId);
  if (!hostId) return null;
  const host = frames.find((f) => f.id === hostId);
  return host ? { id: host.id, bounds: host.bounds } : null;
}

export function presetOverlayOffset(
  position: OverlayPosition,
  hostW: number,
  hostH: number,
  overlayW: number,
  overlayH: number,
  existing?: Pick<OverlaySpec, "x" | "y">
): { x: number; y: number } {
  switch (position) {
    case "custom":
      return {
        x: typeof existing?.x === "number" && Number.isFinite(existing.x) ? Math.round(existing.x) : 0,
        y: typeof existing?.y === "number" && Number.isFinite(existing.y) ? Math.round(existing.y) : 0
      };
    case "top-left":
      return { x: 0, y: 0 };
    case "top-center":
      return { x: Math.round((hostW - overlayW) / 2), y: 0 };
    case "top-right":
      return { x: Math.round(hostW - overlayW), y: 0 };
    case "bottom-left":
      return { x: 0, y: Math.round(hostH - overlayH) };
    case "bottom-center":
      return { x: Math.round((hostW - overlayW) / 2), y: Math.round(hostH - overlayH) };
    case "bottom-right":
      return { x: Math.round(hostW - overlayW), y: Math.round(hostH - overlayH) };
    case "left":
      return { x: 0, y: Math.round((hostH - overlayH) / 2) };
    case "right":
      return { x: Math.round(hostW - overlayW), y: Math.round((hostH - overlayH) / 2) };
    case "center":
    default:
      return { x: Math.round((hostW - overlayW) / 2), y: Math.round((hostH - overlayH) / 2) };
  }
}

function snapAxis(
  raw: number,
  hostSpan: number,
  overlaySpan: number,
  threshold: number
): { value: number; guide: number | null } {
  const candidates = [
    { pos: 0, guide: 0 },
    { pos: (hostSpan - overlaySpan) / 2, guide: hostSpan / 2 },
    { pos: hostSpan - overlaySpan, guide: hostSpan }
  ];
  let bestPos = raw;
  let bestDist = threshold;
  let bestGuide: number | null = null;
  for (const c of candidates) {
    const dist = Math.abs(raw - c.pos);
    if (dist <= bestDist) {
      bestDist = dist;
      bestPos = c.pos;
      bestGuide = c.guide;
    }
  }
  return { value: Math.round(bestPos), guide: bestGuide };
}

export function snapCustomOverlayOffset(
  rawX: number,
  rawY: number,
  hostW: number,
  hostH: number,
  overlayW: number,
  overlayH: number,
  threshold = 5
): OverlaySnapResult {
  const sx = snapAxis(rawX, hostW, overlayW, threshold);
  const sy = snapAxis(rawY, hostH, overlayH, threshold);
  return { x: sx.value, y: sy.value, guideX: sx.guide, guideY: sy.guide };
}
