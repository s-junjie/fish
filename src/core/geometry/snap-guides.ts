import { DesignElement } from "../dsl/types";
import { elementAABB } from "./element-bounds";
import type { GuideLineSet } from "../layout/layout-guides";

export interface GuideLine {
  orientation: "horizontal" | "vertical";
  position: number;
  start: number;
  end: number;
}

export interface SnapResult {
  snappedX: number;
  snappedY: number;
  guides: GuideLine[];
}

export const SNAP_REACH_PX = 6;

const snapReach = (zoom: number): number => SNAP_REACH_PX / (zoom > 0 ? zoom : 1);

export type ResizeHandleType = "tl" | "tr" | "br" | "bl" | "tm" | "bm" | "ml" | "mr";

interface SnapCandidate {
  pos: number;
  start: number;
  end: number;
}

function collectEdgeSnapCandidates(
  bounds: { x: number; y: number; width: number; height: number },
  canvasWidth?: number,
  canvasHeight?: number,
  siblingElements: DesignElement[] = [],
  guideLines?: GuideLineSet
): { vCandidates: SnapCandidate[]; hCandidates: SnapCandidate[] } {
  const { x, y, width, height } = bounds;
  const vCandidates: SnapCandidate[] = [];
  const hCandidates: SnapCandidate[] = [];

  if (canvasWidth !== undefined && canvasWidth > 0 && canvasHeight !== undefined && canvasHeight > 0) {
    vCandidates.push(
      { pos: 0, start: 0, end: canvasHeight },
      { pos: canvasWidth / 2, start: 0, end: canvasHeight },
      { pos: canvasWidth, start: 0, end: canvasHeight }
    );
    hCandidates.push(
      { pos: 0, start: 0, end: canvasWidth },
      { pos: canvasHeight / 2, start: 0, end: canvasWidth },
      { pos: canvasHeight, start: 0, end: canvasWidth }
    );
  }

  if (guideLines) {
    for (const span of guideLines.vertical) {
      vCandidates.push({ pos: span.position, start: span.start, end: span.end });
    }
    for (const span of guideLines.horizontal) {
      hCandidates.push({ pos: span.position, start: span.start, end: span.end });
    }
  }

  for (const el of siblingElements) {
    const s = elementAABB(el);
    const vStart = Math.min(y, s.y);
    const vEnd = Math.max(y + height, s.y + s.height);
    const hStart = Math.min(x, s.x);
    const hEnd = Math.max(x + width, s.x + s.width);
    vCandidates.push(
      { pos: s.x, start: vStart, end: vEnd },
      { pos: s.x + s.width / 2, start: vStart, end: vEnd },
      { pos: s.x + s.width, start: vStart, end: vEnd }
    );
    hCandidates.push(
      { pos: s.y, start: hStart, end: hEnd },
      { pos: s.y + s.height / 2, start: hStart, end: hEnd },
      { pos: s.y + s.height, start: hStart, end: hEnd }
    );
  }

  return { vCandidates, hCandidates };
}

function nearestCandidate(value: number, candidates: SnapCandidate[], reach: number): SnapCandidate | null {
  let best: SnapCandidate | null = null;
  for (const c of candidates) {
    const d = Math.abs(value - c.pos);
    if (d <= reach && (!best || d < Math.abs(value - best.pos))) best = c;
  }
  return best;
}

export function calculatePointSnapping(
  point: { x: number; y: number },
  zoom: number,
  canvasWidth?: number,
  canvasHeight?: number,
  siblingElements: DesignElement[] = [],
  guideLines?: GuideLineSet
): { x: number; y: number; guides: GuideLine[] } {
  const reach = snapReach(zoom);
  const { vCandidates, hCandidates } = collectEdgeSnapCandidates(
    { x: point.x, y: point.y, width: 0, height: 0 },
    canvasWidth,
    canvasHeight,
    siblingElements,
    guideLines
  );
  const guides: GuideLine[] = [];
  let x = point.x;
  let y = point.y;

  const vHit = nearestCandidate(x, vCandidates, reach);
  if (vHit) {
    x = vHit.pos;
    guides.push({ orientation: "vertical", position: vHit.pos, start: vHit.start, end: vHit.end });
  }
  const hHit = nearestCandidate(y, hCandidates, reach);
  if (hHit) {
    y = hHit.pos;
    guides.push({ orientation: "horizontal", position: hHit.pos, start: hHit.start, end: hHit.end });
  }
  return { x, y, guides };
}

export function calculateResizeSnapping(
  handle: ResizeHandleType,
  bounds: { x: number; y: number; width: number; height: number },
  zoom: number,
  canvasWidth?: number,
  canvasHeight?: number,
  siblingElements: DesignElement[] = [],
  guideLines?: GuideLineSet
): { x: number; y: number; width: number; height: number; guides: GuideLine[] } {
  let x = bounds.x;
  let y = bounds.y;
  let width = bounds.width;
  let height = bounds.height;
  const guides: GuideLine[] = [];
  const reach = snapReach(zoom);
  const { vCandidates, hCandidates } = collectEdgeSnapCandidates(
    bounds,
    canvasWidth,
    canvasHeight,
    siblingElements,
    guideLines
  );

  const movesLeft = handle === "ml" || handle === "tl" || handle === "bl";
  const movesRight = handle === "mr" || handle === "tr" || handle === "br";
  const movesTop = handle === "tm" || handle === "tl" || handle === "tr";
  const movesBottom = handle === "bm" || handle === "bl" || handle === "br";

  if (movesLeft) {
    const hit = nearestCandidate(x, vCandidates, reach);
    if (hit) {
      const right = x + width;
      x = hit.pos;
      width = Math.max(1, right - hit.pos);
      guides.push({ orientation: "vertical", position: hit.pos, start: hit.start, end: hit.end });
    }
  } else if (movesRight) {
    const hit = nearestCandidate(x + width, vCandidates, reach);
    if (hit) {
      width = hit.pos - x;
      guides.push({ orientation: "vertical", position: hit.pos, start: hit.start, end: hit.end });
    }
  }

  if (movesTop) {
    const hit = nearestCandidate(y, hCandidates, reach);
    if (hit) {
      const bottom = y + height;
      y = hit.pos;
      height = Math.max(1, bottom - hit.pos);
      guides.push({ orientation: "horizontal", position: hit.pos, start: hit.start, end: hit.end });
    }
  } else if (movesBottom) {
    const hit = nearestCandidate(y + height, hCandidates, reach);
    if (hit) {
      height = hit.pos - y;
      guides.push({ orientation: "horizontal", position: hit.pos, start: hit.start, end: hit.end });
    }
  }

  return { x, y, width, height, guides };
}

interface AxisCandidate {
  delta: number;
  position: number;
  start: number;
  end: number;
}

export function calculateSnapping(
  draggingBounds: { x: number; y: number; width: number; height: number },
  zoom: number,
  canvasWidth?: number,
  canvasHeight?: number,
  siblingElements: DesignElement[] = [],
  guideLines?: GuideLineSet
): SnapResult {
  const reach = snapReach(zoom);
  const targetLeft = draggingBounds.x;
  const targetTop = draggingBounds.y;
  const targetRight = targetLeft + draggingBounds.width;
  const targetBottom = targetTop + draggingBounds.height;
  const targetCenterX = targetLeft + draggingBounds.width / 2;
  const targetCenterY = targetTop + draggingBounds.height / 2;

  const xCandidates: AxisCandidate[] = [];
  const yCandidates: AxisCandidate[] = [];

  if (canvasWidth !== undefined && canvasWidth > 0 && canvasHeight !== undefined && canvasHeight > 0) {
    const centerX = canvasWidth / 2;
    const centerY = canvasHeight / 2;
    xCandidates.push(
      { delta: centerX - targetCenterX, position: centerX, start: 0, end: canvasHeight },
      { delta: -targetLeft, position: 0, start: 0, end: canvasHeight },
      { delta: canvasWidth - targetRight, position: canvasWidth, start: 0, end: canvasHeight }
    );
    yCandidates.push(
      { delta: centerY - targetCenterY, position: centerY, start: 0, end: canvasWidth },
      { delta: -targetTop, position: 0, start: 0, end: canvasWidth },
      { delta: canvasHeight - targetBottom, position: canvasHeight, start: 0, end: canvasWidth }
    );
  }

  for (const el of siblingElements) {
    const sib = elementAABB(el);
    const sibRight = sib.x + sib.width;
    const sibBottom = sib.y + sib.height;
    const gxStart = Math.min(targetTop, sib.y);
    const gxEnd = Math.max(targetBottom, sibBottom);
    const gyStart = Math.min(targetLeft, sib.x);
    const gyEnd = Math.max(targetRight, sibRight);
    for (const c of [
      { delta: sib.x - targetLeft, position: sib.x },
      { delta: sib.x + sib.width / 2 - targetCenterX, position: sib.x + sib.width / 2 },
      { delta: sibRight - targetRight, position: sibRight },
      { delta: sib.x - targetRight, position: sib.x },
      { delta: sibRight - targetLeft, position: sibRight }
    ]) {
      xCandidates.push({ ...c, start: gxStart, end: gxEnd });
    }
    for (const c of [
      { delta: sib.y - targetTop, position: sib.y },
      { delta: sib.y + sib.height / 2 - targetCenterY, position: sib.y + sib.height / 2 },
      { delta: sibBottom - targetBottom, position: sibBottom },
      { delta: sib.y - targetBottom, position: sib.y },
      { delta: sibBottom - targetTop, position: sibBottom }
    ]) {
      yCandidates.push({ ...c, start: gyStart, end: gyEnd });
    }
  }

  if (guideLines) {
    for (const span of guideLines.vertical) {
      for (const delta of [span.position - targetLeft, span.position - targetCenterX, span.position - targetRight]) {
        xCandidates.push({ delta, position: span.position, start: span.start, end: span.end });
      }
    }
    for (const span of guideLines.horizontal) {
      for (const delta of [span.position - targetTop, span.position - targetCenterY, span.position - targetBottom]) {
        yCandidates.push({ delta, position: span.position, start: span.start, end: span.end });
      }
    }
  }

  const resolveAxis = (
    candidates: AxisCandidate[],
    base: number,
    orientation: GuideLine["orientation"]
  ): { value: number; guides: GuideLine[] } => {
    let bestDelta: number | null = null;
    for (const c of candidates) {
      const d = Math.abs(c.delta);
      if (d <= reach && (bestDelta === null || d < Math.abs(bestDelta))) bestDelta = c.delta;
    }
    if (bestDelta === null) return { value: base, guides: [] };
    const merged = new Map<number, GuideLine>();
    for (const c of candidates) {
      if (Math.abs(c.delta - bestDelta) >= 1e-3) continue;
      const existing = merged.get(c.position);
      if (existing) {
        existing.start = Math.min(existing.start, c.start);
        existing.end = Math.max(existing.end, c.end);
      } else {
        merged.set(c.position, { orientation, position: c.position, start: c.start, end: c.end });
      }
    }
    return { value: base + bestDelta, guides: [...merged.values()] };
  };

  const x = resolveAxis(xCandidates, targetLeft, "vertical");
  const y = resolveAxis(yCandidates, targetTop, "horizontal");
  return { snappedX: x.value, snappedY: y.value, guides: [...x.guides, ...y.guides] };
}
