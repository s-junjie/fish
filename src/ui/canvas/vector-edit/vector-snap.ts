import type { VectorNetwork, VectorPt } from "../../../core/dsl/types";
import { round2 } from "../../../core/geometry/vector-network";

export interface SnapGuide {
  axis: "x" | "y";
  pos: number;
  from: number;
  to: number;
}

type Axis = "x" | "y";

export function snapPointToVertices(
  net: VectorNetwork,
  point: VectorPt,
  excludeIds: ReadonlySet<number> | number[],
  threshold: number,
  axisLock: Axis | null = null
): { point: VectorPt; guides: SnapGuide[] } {
  if (threshold <= 0 || net.vertices.length === 0) {
    return { point, guides: [] };
  }
  const skip = excludeIds instanceof Set ? excludeIds : new Set(excludeIds);

  const findAxis = (axis: Axis) => {
    const cross: Axis = axis === "x" ? "y" : "x";
    let best: { pos: number; diff: number; minC: number; maxC: number } | null = null;
    for (let i = 0; i < net.vertices.length; i++) {
      if (skip.has(i)) continue;
      const v = net.vertices[i];
      const diff = Math.abs(v[axis] - point[axis]);
      if (diff <= threshold && (!best || diff < best.diff - 1e-6)) {
        best = { pos: v[axis], diff, minC: v[cross], maxC: v[cross] };
      } else if (best && Math.abs(v[axis] - best.pos) < 1e-4) {
        best.minC = Math.min(best.minC, v[cross]);
        best.maxC = Math.max(best.maxC, v[cross]);
      }
    }
    return best;
  };

  const bestX = axisLock !== "y" ? findAxis("x") : null;
  const bestY = axisLock !== "x" ? findAxis("y") : null;
  const nextPt: VectorPt = {
    x: bestX ? round2(bestX.pos) : point.x,
    y: bestY ? round2(bestY.pos) : point.y
  };
  const guides: SnapGuide[] = [];
  if (bestX) {
    guides.push({ axis: "x", pos: round2(bestX.pos), from: round2(Math.min(bestX.minC, nextPt.y)), to: round2(Math.max(bestX.maxC, nextPt.y)) });
  }
  if (bestY) {
    guides.push({ axis: "y", pos: round2(bestY.pos), from: round2(Math.min(bestY.minC, nextPt.x)), to: round2(Math.max(bestY.maxC, nextPt.x)) });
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

  const enabled: Record<Axis, boolean> = {
    x: !shiftKey || Math.abs(delta.x) >= Math.abs(delta.y),
    y: !shiftKey || Math.abs(delta.y) > Math.abs(delta.x)
  };
  const best: Record<Axis, { adjust: number; absDiff: number; pos: number; minC: number; maxC: number } | null> = {
    x: null,
    y: null
  };

  for (const mIdx of movingIds) {
    const mv = startNet.vertices[mIdx];
    if (!mv) continue;
    const t: VectorPt = { x: mv.x + locked.x, y: mv.y + locked.y };
    for (let rIdx = 0; rIdx < startNet.vertices.length; rIdx++) {
      if (movingIds.has(rIdx)) continue;
      const rv = startNet.vertices[rIdx];
      for (const axis of ["x", "y"] as const) {
        if (!enabled[axis]) continue;
        const cross: Axis = axis === "x" ? "y" : "x";
        const diff = rv[axis] - t[axis];
        const absDiff = Math.abs(diff);
        const cur = best[axis];
        if (absDiff <= threshold && (!cur || absDiff < cur.absDiff - 1e-6)) {
          best[axis] = {
            adjust: diff,
            absDiff,
            pos: rv[axis],
            minC: Math.min(rv[cross], t[cross]),
            maxC: Math.max(rv[cross], t[cross])
          };
        }
      }
    }
  }

  const guides: SnapGuide[] = [];
  for (const axis of ["x", "y"] as const) {
    const b = best[axis];
    if (b) guides.push({ axis, pos: round2(b.pos), from: round2(b.minC), to: round2(b.maxC) });
  }
  return {
    delta: {
      x: round2(locked.x + (best.x ? best.x.adjust : 0)),
      y: round2(locked.y + (best.y ? best.y.adjust : 0))
    },
    guides
  };
}
