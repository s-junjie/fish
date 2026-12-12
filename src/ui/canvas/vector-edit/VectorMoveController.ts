import type { VectorNetwork, VectorPt } from "../../../core/dsl/types";
import { moveVertices, round2, setSegmentTangent } from "../../../core/geometry/vector-network";
import { snapAngle45 } from "./VectorPenController";
import { snapMoveDeltaToVertices, type SnapGuide } from "./vector-snap";

export function lockAxisDelta(dx: number, dy: number): VectorPt {
  return Math.abs(dx) >= Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: dy };
}

export function dragSelectedVerticesWithSnap(
  startNet: VectorNetwork,
  selectedIds: Set<number>,
  delta: VectorPt,
  shiftKey: boolean,
  snapThreshold: number
): { network: VectorNetwork; guides: SnapGuide[] } {
  const { delta: snapped, guides } = snapMoveDeltaToVertices(startNet, selectedIds, delta, snapThreshold, shiftKey);
  return { network: moveVertices(startNet, selectedIds, snapped.x, snapped.y), guides };
}

export function dragSelectedVertices(
  startNet: VectorNetwork,
  selectedIds: Set<number>,
  delta: VectorPt,
  shiftKey: boolean
): VectorNetwork {
  return dragSelectedVerticesWithSnap(startNet, selectedIds, delta, shiftKey, 0).network;
}

export function dragSegmentVerticesWithSnap(
  startNet: VectorNetwork,
  segIdx: number,
  delta: VectorPt,
  shiftKey: boolean,
  snapThreshold: number
): { network: VectorNetwork; guides: SnapGuide[] } {
  const seg = startNet.segments[segIdx];
  if (!seg) return { network: startNet, guides: [] };
  const moving = new Set([seg.start, seg.end]);
  const { delta: snapped, guides } = snapMoveDeltaToVertices(startNet, moving, delta, snapThreshold, shiftKey);
  return { network: moveVertices(startNet, moving, snapped.x, snapped.y), guides };
}

export function dragSegmentVertices(
  startNet: VectorNetwork,
  segIdx: number,
  delta: VectorPt,
  shiftKey: boolean
): VectorNetwork {
  return dragSegmentVerticesWithSnap(startNet, segIdx, delta, shiftKey, 0).network;
}

export function dragTangentHandle(
  startNet: VectorNetwork,
  segIdx: number,
  end: "start" | "end",
  localPt: VectorPt,
  modifiers: { altKey: boolean; shiftKey: boolean }
): VectorNetwork {
  const seg = startNet.segments[segIdx];
  if (!seg) return startNet;
  const anchor = startNet.vertices[end === "start" ? seg.start : seg.end];
  if (!anchor) return startNet;
  let dx = localPt.x - anchor.x;
  let dy = localPt.y - anchor.y;
  if (modifiers.shiftKey) {
    const snapped = snapAngle45(dx, dy);
    dx = snapped.x;
    dy = snapped.y;
  }
  return setSegmentTangent(startNet, segIdx, end, { x: round2(dx), y: round2(dy) }, modifiers.altKey);
}
