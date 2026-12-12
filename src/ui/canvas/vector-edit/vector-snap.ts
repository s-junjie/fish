import type { VectorNetwork, VectorPt } from "../../../core/dsl/types";
import { round2 } from "../../../core/geometry/vector-network";

export interface SnapGuide {
  axis: "x" | "y";
  pos: number;
  from: number;
  to: number;
}

export function snapPointToVertices(
  net: VectorNetwork,
  point: VectorPt,
  excludeIds: ReadonlySet<number> | number[],
  threshold: number,
  axisLock: "x" | "y" | null = null
): { point: VectorPt; guides: SnapGuide[] } {
  if (threshold <= 0 || net.vertices.length === 0) {
    return { point, guides: [] };
  }
  const skip = excludeIds instanceof Set ? excludeIds : new Set(excludeIds);

  let bestX: { pos: number; diff: number; minY: number; maxY: number } | null = null;
  let bestY: { pos: number; diff: number; minX: number; maxX: number } | null = null;

  if (axisLock !== "y") {
    for (let i = 0; i < net.vertices.length; i++) {
      if (skip.has(i)) continue;
      const v = net.vertices[i];
      const diff = Math.abs(v.x - point.x);
      if (diff <= threshold && (!bestX || diff < bestX.diff - 1e-6)) {
        bestX = { pos: v.x, diff, minY: v.y, maxY: v.y };
      } else if (bestX && Math.abs(v.x - bestX.pos) < 1e-4) {
        bestX.minY = Math.min(bestX.minY, v.y);
        bestX.maxY = Math.max(bestX.maxY, v.y);
      }
    }
  }

  if (axisLock !== "x") {
    for (let i = 0; i < net.vertices.length; i++) {
      if (skip.has(i)) continue;
      const v = net.vertices[i];
      const diff = Math.abs(v.y - point.y);
      if (diff <= threshold && (!bestY || diff < bestY.diff - 1e-6)) {
        bestY = { pos: v.y, diff, minX: v.x, maxX: v.x };
      } else if (bestY && Math.abs(v.y - bestY.pos) < 1e-4) {
        bestY.minX = Math.min(bestY.minX, v.x);
        bestY.maxX = Math.max(bestY.maxX, v.x);
      }
    }
  }

  const nextPt: VectorPt = {
    x: bestX ? round2(bestX.pos) : point.x,
    y: bestY ? round2(bestY.pos) : point.y
  };
  const guides: SnapGuide[] = [];
  if (bestX) {
    guides.push({
      axis: "x",
      pos: round2(bestX.pos),
      from: round2(Math.min(bestX.minY, nextPt.y)),
      to: round2(Math.max(bestX.maxY, nextPt.y))
    });
  }
  if (bestY) {
    guides.push({
      axis: "y",
      pos: round2(bestY.pos),
      from: round2(Math.min(bestY.minX, nextPt.x)),
      to: round2(Math.max(bestY.maxX, nextPt.x))
    });
  }
  return { point: nextPt, guides };
}

export function snapMoveDeltaToVertices(
  startNet: VectorNetwork,
  movingIds: ReadonlySet<number>,
  delta: VectorPt,
  threshold: number,
  shiftKey: boolean
): { delta: VectorPt; guides: SnapGuide[] } {
  const locked = shiftKey
    ? Math.abs(delta.x) >= Math.abs(delta.y)
      ? { x: delta.x, y: 0 }
      : { x: 0, y: delta.y }
    : delta;
  if (threshold <= 0 || movingIds.size === 0) {
    return { delta: { x: round2(locked.x), y: round2(locked.y) }, guides: [] };
  }

  const lockX = !shiftKey || Math.abs(delta.x) >= Math.abs(delta.y);
  const lockY = !shiftKey || Math.abs(delta.y) > Math.abs(delta.x);

  let bestDx: { adjust: number; absDiff: number; pos: number; minY: number; maxY: number } | null = null;
  let bestDy: { adjust: number; absDiff: number; pos: number; minX: number; maxX: number } | null = null;

  for (const mIdx of movingIds) {
    const mv = startNet.vertices[mIdx];
    if (!mv) continue;
    const tx = mv.x + locked.x;
    const ty = mv.y + locked.y;
    for (let rIdx = 0; rIdx < startNet.vertices.length; rIdx++) {
      if (movingIds.has(rIdx)) continue;
      const rv = startNet.vertices[rIdx];
      if (lockX) {
        const diffX = rv.x - tx;
        const absDiffX = Math.abs(diffX);
        if (absDiffX <= threshold && (!bestDx || absDiffX < bestDx.absDiff - 1e-6)) {
          bestDx = {
            adjust: diffX,
            absDiff: absDiffX,
            pos: rv.x,
            minY: Math.min(rv.y, ty),
            maxY: Math.max(rv.y, ty)
          };
        }
      }
      if (lockY) {
        const diffY = rv.y - ty;
        const absDiffY = Math.abs(diffY);
        if (absDiffY <= threshold && (!bestDy || absDiffY < bestDy.absDiff - 1e-6)) {
          bestDy = {
            adjust: diffY,
            absDiff: absDiffY,
            pos: rv.y,
            minX: Math.min(rv.x, tx),
            maxX: Math.max(rv.x, tx)
          };
        }
      }
    }
  }

  const finalDx = round2(locked.x + (bestDx ? bestDx.adjust : 0));
  const finalDy = round2(locked.y + (bestDy ? bestDy.adjust : 0));
  const guides: SnapGuide[] = [];
  if (bestDx) {
    guides.push({ axis: "x", pos: round2(bestDx.pos), from: round2(bestDx.minY), to: round2(bestDx.maxY) });
  }
  if (bestDy) {
    guides.push({ axis: "y", pos: round2(bestDy.pos), from: round2(bestDy.minX), to: round2(bestDy.maxX) });
  }
  return { delta: { x: finalDx, y: finalDy }, guides };
}
