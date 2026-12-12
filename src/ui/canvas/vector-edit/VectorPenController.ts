import type { VectorNetwork, VectorPt } from "../../../core/dsl/types";
import {
  addSegment,
  addVertex,
  deleteSegments,
  deleteVertices,
  nearestOnNetwork,
  round2,
  setSegmentTangent,
  splitSegmentAt
} from "../../../core/geometry/vector-network";
import { snapPointToVertices, type SnapGuide } from "./vector-snap";

export function resolvePenTargetPt(
  net: VectorNetwork,
  local: VectorPt,
  activeVertexId: number | null,
  shiftKey: boolean,
  snapThreshold = 0
): { point: VectorPt; guides: SnapGuide[] } {
  if (shiftKey && activeVertexId !== null && net.vertices[activeVertexId]) {
    const prev = net.vertices[activeVertexId];
    const snapped = snapAngle45(local.x - prev.x, local.y - prev.y);
    const constrained = { x: round2(prev.x + snapped.x), y: round2(prev.y + snapped.y) };
    if (Math.abs(snapped.y) < 1e-3) {
      return snapPointToVertices(net, constrained, [], snapThreshold, "x");
    }
    if (Math.abs(snapped.x) < 1e-3) {
      return snapPointToVertices(net, constrained, [], snapThreshold, "y");
    }
    return { point: constrained, guides: [] };
  }
  return snapPointToVertices(net, local, [], snapThreshold);
}

export function snapAngle45(dx: number, dy: number): VectorPt {
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return { x: 0, y: 0 };
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: Math.cos(angle) * len, y: Math.sin(angle) * len };
}

export interface PenHoverResult {
  snapVertexId: number | null;
  segHit: { segIdx: number; t: number; point: VectorPt } | null;
}

export function resolvePenHover(net: VectorNetwork, local: VectorPt, reach: number): PenHoverResult {
  const near = nearestOnNetwork(net, local);
  if (near.vertex && near.vertex.dist <= reach) {
    return { snapVertexId: near.vertex.idx, segHit: null };
  }
  if (near.segment && near.segment.dist <= reach && near.segment.t > 0.02 && near.segment.t < 0.98) {
    return {
      snapVertexId: null,
      segHit: { segIdx: near.segment.segIdx, t: near.segment.t, point: near.segment.point }
    };
  }
  return { snapVertexId: null, segHit: null };
}

export interface PenClickOutcome {
  network: VectorNetwork;
  nextActiveVertexId: number | null;
  nextActiveOutTangent: VectorPt | null;
  selectedVertexIds: Set<number>;
  dragTarget?: {
    kind: "new-vertex" | "close-handle" | "resume-handle";
    vertexIdx: number;
    segIdx?: number;
    anchorPt: VectorPt;
  };
}

export function handlePenPointerDown(
  net: VectorNetwork,
  local: VectorPt,
  reach: number,
  activeVertexId: number | null,
  activeOutTangent: VectorPt | null,
  modifiers: { altKey: boolean; shiftKey: boolean; snapThreshold?: number }
): PenClickOutcome {
  const hover = resolvePenHover(net, local, reach);

  if (modifiers.altKey) {
    if (hover.snapVertexId !== null) {
      const removedIdx = hover.snapVertexId;
      const next = deleteVertices(net, [removedIdx]);
      const nextActive =
        activeVertexId === null || activeVertexId === removedIdx
          ? null
          : activeVertexId > removedIdx
            ? activeVertexId - 1
            : activeVertexId;
      return {
        network: next,
        nextActiveVertexId: nextActive,
        nextActiveOutTangent: nextActive === activeVertexId ? activeOutTangent : null,
        selectedVertexIds: new Set()
      };
    }
    if (hover.segHit) {
      return {
        network: deleteSegments(net, [hover.segHit.segIdx], false),
        nextActiveVertexId: activeVertexId,
        nextActiveOutTangent: activeOutTangent,
        selectedVertexIds: new Set()
      };
    }
  }

  if (hover.snapVertexId !== null) {
    const vIdx = hover.snapVertexId;
    if (activeVertexId === vIdx) {
      return {
        network: net,
        nextActiveVertexId: vIdx,
        nextActiveOutTangent: null,
        selectedVertexIds: new Set([vIdx])
      };
    }
    if (activeVertexId !== null) {
      const added = addSegment(net, activeVertexId, vIdx, activeOutTangent ?? undefined, undefined);
      let nextNet = added.network;
      if (added.closedLoop && (!nextNet.regions || nextNet.regions.length === 0)) {
        nextNet = {
          ...nextNet,
          regions: [{ windingRule: "nonzero", loops: [added.closedLoop] }]
        };
      }
      return {
        network: nextNet,
        nextActiveVertexId: null,
        nextActiveOutTangent: null,
        selectedVertexIds: new Set([vIdx]),
        dragTarget: {
          kind: "close-handle",
          vertexIdx: vIdx,
          segIdx: added.segmentIndex,
          anchorPt: nextNet.vertices[vIdx]
        }
      };
    }
    return {
      network: net,
      nextActiveVertexId: vIdx,
      nextActiveOutTangent: null,
      selectedVertexIds: new Set([vIdx]),
      dragTarget: {
        kind: "resume-handle",
        vertexIdx: vIdx,
        anchorPt: net.vertices[vIdx]
      }
    };
  }

  if (hover.segHit) {
    const sp = splitSegmentAt(net, hover.segHit.segIdx, hover.segHit.t);
    return {
      network: sp.network,
      nextActiveVertexId: sp.vertexIndex,
      nextActiveOutTangent: null,
      selectedVertexIds: new Set([sp.vertexIndex])
    };
  }

  const targetPt = resolvePenTargetPt(
    net,
    local,
    activeVertexId,
    modifiers.shiftKey,
    modifiers.snapThreshold ?? 0
  ).point;

  const vAdded = addVertex(net, targetPt);
  let nextNet = vAdded.network;
  let segIdx: number | undefined;
  if (activeVertexId !== null) {
    const sAdded = addSegment(nextNet, activeVertexId, vAdded.index, activeOutTangent ?? undefined, undefined);
    nextNet = sAdded.network;
    segIdx = sAdded.segmentIndex;
  }

  return {
    network: nextNet,
    nextActiveVertexId: vAdded.index,
    nextActiveOutTangent: null,
    selectedVertexIds: new Set([vAdded.index]),
    dragTarget: {
      kind: "new-vertex",
      vertexIdx: vAdded.index,
      segIdx,
      anchorPt: nextNet.vertices[vAdded.index]
    }
  };
}

export function applyPenDrag(
  baseNet: VectorNetwork,
  drag: NonNullable<PenClickOutcome["dragTarget"]>,
  local: VectorPt,
  modifiers: { altKey: boolean; shiftKey: boolean; spaceDelta?: VectorPt }
): { network: VectorNetwork; outTangent: VectorPt | null } {
  let net = baseNet;
  let anchor = drag.anchorPt;
  if (modifiers.spaceDelta && (modifiers.spaceDelta.x !== 0 || modifiers.spaceDelta.y !== 0)) {
    anchor = {
      x: round2(anchor.x + modifiers.spaceDelta.x),
      y: round2(anchor.y + modifiers.spaceDelta.y)
    };
    net = {
      ...net,
      vertices: net.vertices.map((v, i) => (i === drag.vertexIdx ? { ...v, x: anchor.x, y: anchor.y } : v))
    };
  }

  let dx = local.x - anchor.x;
  let dy = local.y - anchor.y;
  if (modifiers.shiftKey) {
    const snapped = snapAngle45(dx, dy);
    dx = snapped.x;
    dy = snapped.y;
  }
  const vec = { x: round2(dx), y: round2(dy) };
  if (Math.hypot(vec.x, vec.y) < 1) {
    return { network: net, outTangent: null };
  }

  if (drag.kind === "resume-handle") {
    return { network: net, outTangent: vec };
  }

  if (drag.kind === "close-handle") {
    if (drag.segIdx !== undefined && drag.segIdx >= 0) {
      net = setSegmentTangent(net, drag.segIdx, "end", { x: -vec.x, y: -vec.y }, modifiers.altKey);
    }
    return { network: net, outTangent: null };
  }

  if (drag.segIdx !== undefined && drag.segIdx >= 0 && !modifiers.altKey) {
    net = setSegmentTangent(net, drag.segIdx, "end", { x: -vec.x, y: -vec.y }, false);
    net = {
      ...net,
      vertices: net.vertices.map((v, i) => (i === drag.vertexIdx ? { ...v, mirror: "all" } : v))
    };
  } else if (modifiers.altKey) {
    net = {
      ...net,
      vertices: net.vertices.map((v, i) => (i === drag.vertexIdx ? { ...v, mirror: "none" } : v))
    };
  }
  return { network: net, outTangent: vec };
}
