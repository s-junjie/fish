import type { HandleMirroring, VectorNetwork, VectorPt, VectorSegment, VectorVertex } from "../../dsl/types";
import {
  cleanTangent,
  incidentSegments,
  isNonZeroVec,
  lerpPt,
  round2,
  segmentCubic,
  segmentTangentAt,
  splitCubicAt,
  subPt
} from "./math";
import { joinVerticesWithAdd } from "./ops-topology";

export { deleteSegments, deleteVertices, healDeleteVertex } from "./ops-topology";
export {
  bendSegment,
  evaluateNetworkSegment,
  mirrorTangentPoint,
  nearestOnNetwork,
  normalizeNetworkOrigin,
  scaleVectorNetwork,
  toggleVertexSmooth,
  vertexIncidenceCount
} from "./ops-transform";

function withSegmentTangent(
  seg: VectorSegment,
  end: "start" | "end",
  vec: VectorPt | undefined
): VectorSegment {
  const cleaned = cleanTangent(vec);
  const next: VectorSegment = { start: seg.start, end: seg.end };
  const ts = end === "start" ? cleaned : seg.tangentStart;
  const te = end === "end" ? cleaned : seg.tangentEnd;
  if (ts) next.tangentStart = ts;
  if (te) next.tangentEnd = te;
  return next;
}

function findShortestSegmentPath(
  net: VectorNetwork,
  fromV: number,
  toV: number
): number[] | null {
  const adj = new Map<number, Array<{ segIdx: number; next: number }>>();
  net.segments.forEach((s, segIdx) => {
    if (!adj.has(s.start)) adj.set(s.start, []);
    if (!adj.has(s.end)) adj.set(s.end, []);
    adj.get(s.start)!.push({ segIdx, next: s.end });
    adj.get(s.end)!.push({ segIdx, next: s.start });
  });
  const visited = new Set<number>([fromV]);
  const parent = new Map<number, { prev: number; segIdx: number }>();
  const queue: number[] = [fromV];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur === toV) {
      const path: number[] = [];
      let trace = toV;
      while (trace !== fromV) {
        const p = parent.get(trace)!;
        path.push(p.segIdx);
        trace = p.prev;
      }
      return path.reverse();
    }
    for (const edge of adj.get(cur) ?? []) {
      if (visited.has(edge.next)) continue;
      visited.add(edge.next);
      parent.set(edge.next, { prev: cur, segIdx: edge.segIdx });
      queue.push(edge.next);
    }
  }
  return null;
}

export function addVertex(net: VectorNetwork, pt: VectorPt): { network: VectorNetwork; index: number } {
  const vertices = [...net.vertices, { x: round2(pt.x), y: round2(pt.y) }];
  return {
    network: { ...net, vertices },
    index: vertices.length - 1
  };
}

export function addSegment(
  net: VectorNetwork,
  start: number,
  end: number,
  tangentStart?: VectorPt,
  tangentEnd?: VectorPt
): { network: VectorNetwork; segmentIndex: number; closedLoop?: number[] } {
  if (
    start === end ||
    start < 0 ||
    end < 0 ||
    start >= net.vertices.length ||
    end >= net.vertices.length
  ) {
    return { network: net, segmentIndex: -1 };
  }
  const ts = cleanTangent(tangentStart);
  const te = cleanTangent(tangentEnd);
  const sameVec = (a: VectorPt | undefined, b: VectorPt | undefined) =>
    Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0)) <= 1e-2;
  const dupIdx = net.segments.findIndex(
    (s) =>
      (s.start === start && s.end === end && sameVec(s.tangentStart, ts) && sameVec(s.tangentEnd, te)) ||
      (s.start === end && s.end === start && sameVec(s.tangentStart, te) && sameVec(s.tangentEnd, ts))
  );
  if (dupIdx !== -1) {
    return { network: net, segmentIndex: dupIdx };
  }

  const existingPath = findShortestSegmentPath(net, end, start);
  const seg: VectorSegment = {
    start,
    end,
    ...(ts ? { tangentStart: ts } : {}),
    ...(te ? { tangentEnd: te } : {})
  };
  const segments = [...net.segments, seg];
  const segmentIndex = segments.length - 1;
  const closedLoop = existingPath && existingPath.length >= 1 ? [...existingPath, segmentIndex] : undefined;
  return {
    network: { ...net, segments },
    segmentIndex,
    ...(closedLoop ? { closedLoop } : {})
  };
}

export function moveVertices(
  net: VectorNetwork,
  idxs: Iterable<number>,
  dx: number,
  dy: number
): VectorNetwork {
  const set = new Set(idxs);
  if (set.size === 0 || (dx === 0 && dy === 0)) return net;
  return {
    ...net,
    vertices: net.vertices.map((v, i) =>
      set.has(i) ? { ...v, x: round2(v.x + dx), y: round2(v.y + dy) } : v
    )
  };
}

export function setSegmentTangent(
  net: VectorNetwork,
  segIdx: number,
  end: "start" | "end",
  vec: VectorPt | undefined,
  breakMirror: boolean
): VectorNetwork {
  const seg = net.segments[segIdx];
  if (!seg) return net;
  const vIdx = end === "start" ? seg.start : seg.end;
  const v = net.vertices[vIdx];
  if (!v) return net;

  const segments = net.segments.map((s, i) => (i === segIdx ? withSegmentTangent(s, end, vec) : s));
  let vertices = net.vertices;

  if (breakMirror) {
    vertices = vertices.map((vt, i) => (i === vIdx ? { ...vt, mirror: "none" } : vt));
  } else {
    const mirror = v.mirror ?? "none";
    const inc = incidentSegments(net, vIdx);
    if (inc.length === 2 && (mirror === "angle" || mirror === "all") && isNonZeroVec(vec, 1e-4)) {
      const other = inc.find((e) => e.segIdx !== segIdx || e.end !== end);
      if (other) {
        const len = Math.hypot(vec!.x, vec!.y);
        const ux = -vec!.x / len;
        const uy = -vec!.y / len;
        const otherTan = segmentTangentAt(other.seg, other.end);
        const otherLen = isNonZeroVec(otherTan, 1e-4) ? Math.hypot(otherTan!.x, otherTan!.y) : 0;
        if (mirror === "all") {
          segments[other.segIdx] = withSegmentTangent(segments[other.segIdx], other.end, {
            x: ux * len,
            y: uy * len
          });
        } else if (otherLen > 1e-4) {
          segments[other.segIdx] = withSegmentTangent(segments[other.segIdx], other.end, {
            x: ux * otherLen,
            y: uy * otherLen
          });
        }
      }
    }
  }

  return { ...net, vertices, segments };
}

export function setVertexMirror(
  net: VectorNetwork,
  vIdx: number,
  mode: HandleMirroring
): VectorNetwork {
  const v = net.vertices[vIdx];
  if (!v) return net;
  const inc = incidentSegments(net, vIdx);
  const vertices = net.vertices.map((vt, i) => (i === vIdx ? { ...vt, mirror: mode } : vt));
  if (inc.length !== 2 || mode === "none") {
    return { ...net, vertices };
  }

  const [e0, e1] = inc;
  const t0 = segmentTangentAt(e0.seg, e0.end);
  const t1 = segmentTangentAt(e1.seg, e1.end);
  const l0 = t0 ? Math.hypot(t0.x, t0.y) : 0;
  const l1 = t1 ? Math.hypot(t1.x, t1.y) : 0;
  const segments = [...net.segments];

  if (l0 > 1e-4 && l1 > 1e-4) {
    const ux = t0!.x / l0;
    const uy = t0!.y / l0;
    const targetLen = mode === "all" ? l0 : l1;
    if (mode === "all") {
      segments[e0.segIdx] = withSegmentTangent(segments[e0.segIdx], e0.end, { x: ux * l0, y: uy * l0 });
    }
    segments[e1.segIdx] = withSegmentTangent(segments[e1.segIdx], e1.end, {
      x: -ux * targetLen,
      y: -uy * targetLen
    });
  } else if (mode === "all" && (l0 > 1e-4 || l1 > 1e-4)) {
    const ref = l0 > 1e-4 ? { e: e1, t: t0! } : { e: e0, t: t1! };
    segments[ref.e.segIdx] = withSegmentTangent(segments[ref.e.segIdx], ref.e.end, {
      x: -ref.t.x,
      y: -ref.t.y
    });
  }

  return { ...net, vertices, segments };
}

export function splitSegmentAt(
  net: VectorNetwork,
  segIdx: number,
  t: number
): { network: VectorNetwork; vertexIndex: number; segmentIndices: [number, number] } {
  const seg = net.segments[segIdx];
  const cub = segmentCubic(net, segIdx, false);
  if (!seg || !cub) {
    return { network: net, vertexIndex: -1, segmentIndices: [segIdx, segIdx] };
  }
  const u = Math.min(0.99, Math.max(0.01, t));
  const sp = splitCubicAt(cub.p0, cub.c1, cub.c2, cub.p1, u);
  const midPt = cub.isLine ? lerpPt(cub.p0, cub.p1, u) : sp.mid;
  const newVIdx = net.vertices.length;
  const leftEndTan = cub.isLine ? undefined : cleanTangent(subPt(sp.left.c2, sp.left.p1));
  const rightStartTan = cub.isLine ? undefined : cleanTangent(subPt(sp.right.c1, sp.right.p0));
  let splitMirror: HandleMirroring | undefined;
  if (!cub.isLine && leftEndTan && rightStartTan) {
    const lenL = Math.hypot(leftEndTan.x, leftEndTan.y);
    const lenR = Math.hypot(rightStartTan.x, rightStartTan.y);
    splitMirror = Math.abs(lenL - lenR) < 1.5 ? "all" : "angle";
  }
  const newVertex: VectorVertex = {
    x: round2(midPt.x),
    y: round2(midPt.y),
    ...(splitMirror ? { mirror: splitMirror } : {})
  };
  const leftStartTan = cub.isLine ? undefined : cleanTangent(subPt(sp.left.c1, sp.left.p0));
  const rightEndTan = cub.isLine ? undefined : cleanTangent(subPt(sp.right.c2, sp.right.p1));
  const segA: VectorSegment = {
    start: seg.start,
    end: newVIdx,
    ...(leftStartTan ? { tangentStart: leftStartTan } : {}),
    ...(leftEndTan ? { tangentEnd: leftEndTan } : {})
  };
  const segB: VectorSegment = {
    start: newVIdx,
    end: seg.end,
    ...(rightStartTan ? { tangentStart: rightStartTan } : {}),
    ...(rightEndTan ? { tangentEnd: rightEndTan } : {})
  };

  const segBIdx = net.segments.length;
  const segments = net.segments.map((s, i) => (i === segIdx ? segA : s));
  segments.push(segB);

  const regions = net.regions?.map((region) => ({
    ...region,
    loops: region.loops.map((loop) => {
      if (!loop.includes(segIdx) || loop.length < 2) return loop;
      const s0 = net.segments[loop[0]];
      const s1 = net.segments[loop[1]];
      if (!s0 || !s1) return loop;
      const startFwd = s1.start === s0.end || s1.end === s0.end;
      let currV = startFwd ? s0.start : s0.end;
      const nextLoop: number[] = [];
      for (const sIdx of loop) {
        const orig = net.segments[sIdx];
        if (!orig) continue;
        const forward = orig.start === currV;
        currV = forward ? orig.end : orig.start;
        if (sIdx === segIdx) {
          nextLoop.push(...(forward ? [segIdx, segBIdx] : [segBIdx, segIdx]));
        } else {
          nextLoop.push(sIdx);
        }
      }
      return nextLoop;
    })
  }));

  return {
    network: {
      vertices: [...net.vertices, newVertex],
      segments,
      ...(regions ? { regions } : {})
    },
    vertexIndex: newVIdx,
    segmentIndices: [segIdx, segBIdx]
  };
}

export function joinVertices(
  net: VectorNetwork,
  vIdxs: number[],
  mergeThreshold = 2
): VectorNetwork {
  return joinVerticesWithAdd(net, vIdxs, (n, a, b) => addSegment(n, a, b).network, mergeThreshold);
}
