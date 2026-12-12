import type { VectorNetwork, VectorPt } from "../../../core/dsl/types";
import {
  bendSegment,
  closestPointOnCubic,
  nearestOnNetwork,
  segmentCubic,
  toggleVertexSmooth
} from "../../../core/geometry/vector-network";

export interface BendHoverHit {
  segIdx: number;
  t: number;
  point: VectorPt;
}

export function resolveBendHover(
  net: VectorNetwork,
  local: VectorPt,
  reach: number
): { vertexIdx: number | null; segHit: BendHoverHit | null } {
  const near = nearestOnNetwork(net, local);
  if (near.vertex && near.vertex.dist <= reach) {
    return { vertexIdx: near.vertex.idx, segHit: null };
  }
  if (near.segment && near.segment.dist <= reach) {
    return {
      vertexIdx: null,
      segHit: {
        segIdx: near.segment.segIdx,
        t: near.segment.t,
        point: near.segment.point
      }
    };
  }
  return { vertexIdx: null, segHit: null };
}

export function hitTestSegmentT(net: VectorNetwork, segIdx: number, local: VectorPt): number {
  const cub = segmentCubic(net, segIdx, false);
  if (!cub) return 0.5;
  const hit = closestPointOnCubic(cub, local);
  return Math.min(0.95, Math.max(0.05, hit.t));
}

export function applySegmentBend(
  startNet: VectorNetwork,
  segIdx: number,
  t: number,
  targetPt: VectorPt
): VectorNetwork {
  return bendSegment(startNet, segIdx, t, targetPt);
}

export function clickVertexBend(net: VectorNetwork, vIdx: number): VectorNetwork {
  return toggleVertexSmooth(net, vIdx);
}
