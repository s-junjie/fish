import type { VectorNetwork, VectorPt, VectorSegment } from "../../dsl/types";
import {
  EPS,
  addPt,
  cleanTangent,
  closestPointOnCubic,
  computeBoundsOfNetwork,
  evalCubic,
  incidentSegments,
  isNonZeroVec,
  ptDist,
  round2,
  scalePt,
  segmentCubic,
  segmentTangentAt,
  subPt
} from "./math";

function setSegTan(seg: VectorSegment, end: "start" | "end", vec: VectorPt | undefined): VectorSegment {
  const cleaned = cleanTangent(vec);
  const next: VectorSegment = { start: seg.start, end: seg.end };
  const ts = end === "start" ? cleaned : seg.tangentStart;
  const te = end === "end" ? cleaned : seg.tangentEnd;
  if (ts) next.tangentStart = ts;
  if (te) next.tangentEnd = te;
  return next;
}

export function bendSegment(
  net: VectorNetwork,
  segIdx: number,
  t: number,
  targetPt: VectorPt
): VectorNetwork {
  const seg = net.segments[segIdx];
  const cub = segmentCubic(net, segIdx, false);
  if (!seg || !cub) return net;
  const u = Math.min(0.95, Math.max(0.05, t));
  const curPt = evalCubic(cub.p0, cub.c1, cub.c2, cub.p1, u);
  const dx = targetPt.x - curPt.x;
  const dy = targetPt.y - curPt.y;
  const oneMinus = 1 - u;
  const w1 = 3 * oneMinus * oneMinus * u;
  const w2 = 3 * oneMinus * u * u;
  const denom = w1 * w1 + w2 * w2;
  if (denom < EPS) return net;
  const newC1 = { x: cub.c1.x + (w1 / denom) * dx, y: cub.c1.y + (w1 / denom) * dy };
  const newC2 = { x: cub.c2.x + (w2 / denom) * dx, y: cub.c2.y + (w2 / denom) * dy };
  const ts = cleanTangent(subPt(newC1, cub.p0));
  const te = cleanTangent(subPt(newC2, cub.p1));
  const segments = net.segments.map((s, i) =>
    i === segIdx
      ? {
          start: s.start,
          end: s.end,
          ...(ts ? { tangentStart: ts } : {}),
          ...(te ? { tangentEnd: te } : {})
        }
      : s
  );
  const vertices = net.vertices.map((v, i) =>
    (i === seg.start || i === seg.end) && v.mirror && v.mirror !== "none"
      ? { ...v, mirror: "none" as const }
      : v
  );
  return { ...net, vertices, segments };
}

export function toggleVertexSmooth(net: VectorNetwork, vIdx: number): VectorNetwork {
  const v = net.vertices[vIdx];
  if (!v) return net;
  const inc = incidentSegments(net, vIdx);
  if (inc.length === 0) return net;
  const hasAnyTangent = inc.some((e) => isNonZeroVec(segmentTangentAt(e.seg, e.end), 0.1));
  const segments = [...net.segments];
  const vertices = [...net.vertices];

  if (hasAnyTangent) {
    for (const e of inc) {
      segments[e.segIdx] = setSegTan(segments[e.segIdx], e.end, undefined);
    }
    vertices[vIdx] = { ...v, mirror: "none" };
    return { ...net, vertices, segments };
  }

  if (inc.length === 2) {
    const [e0, e1] = inc;
    const pPrev = net.vertices[e0.otherVertex];
    const pNext = net.vertices[e1.otherVertex];
    const chord = subPt(pNext, pPrev);
    const chordLen = Math.hypot(chord.x, chord.y);
    const dir =
      chordLen > EPS
        ? { x: chord.x / chordLen, y: chord.y / chordLen }
        : { x: 1, y: 0 };
    const handleLen = Math.min(ptDist(v, pPrev), ptDist(v, pNext)) / 3;
    segments[e0.segIdx] = setSegTan(segments[e0.segIdx], e0.end, scalePt(dir, -handleLen));
    segments[e1.segIdx] = setSegTan(segments[e1.segIdx], e1.end, scalePt(dir, handleLen));
    vertices[vIdx] = { ...v, mirror: "all" };
  }

  return { ...net, vertices, segments };
}

export function scaleVectorNetwork(net: VectorNetwork, sx: number, sy: number): VectorNetwork {
  if (sx === 1 && sy === 1) return net;
  const sk = Math.min(Math.abs(sx), Math.abs(sy));
  return {
    ...net,
    vertices: net.vertices.map((v) => ({
      ...v,
      x: round2(v.x * sx),
      y: round2(v.y * sy),
      ...(v.cornerRadius !== undefined ? { cornerRadius: round2(v.cornerRadius * sk) } : {})
    })),
    segments: net.segments.map((s) => {
      const ts = s.tangentStart ? cleanTangent({ x: s.tangentStart.x * sx, y: s.tangentStart.y * sy }) : undefined;
      const te = s.tangentEnd ? cleanTangent({ x: s.tangentEnd.x * sx, y: s.tangentEnd.y * sy }) : undefined;
      return {
        start: s.start,
        end: s.end,
        ...(ts ? { tangentStart: ts } : {}),
        ...(te ? { tangentEnd: te } : {})
      };
    })
  };
}

export function normalizeNetworkOrigin(net: VectorNetwork): {
  normalized: VectorNetwork;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
} {
  const bounds = computeBoundsOfNetwork(net);
  const offsetX = bounds.minX;
  const offsetY = bounds.minY;
  const width = Math.max(1, round2(bounds.maxX - bounds.minX));
  const height = Math.max(1, round2(bounds.maxY - bounds.minY));
  return {
    normalized: {
      ...net,
      vertices: net.vertices.map((v) => ({
        ...v,
        x: round2(v.x - offsetX),
        y: round2(v.y - offsetY)
      }))
    },
    offsetX,
    offsetY,
    width,
    height
  };
}

export function nearestOnNetwork(
  net: VectorNetwork,
  pt: VectorPt
): {
  vertex: { idx: number; dist: number } | null;
  segment: { segIdx: number; t: number; point: VectorPt; dist: number } | null;
} {
  let vertex: { idx: number; dist: number } | null = null;
  net.vertices.forEach((v, idx) => {
    const dist = ptDist(v, pt);
    if (!vertex || dist < vertex.dist) vertex = { idx, dist };
  });
  let segment: { segIdx: number; t: number; point: VectorPt; dist: number } | null = null;
  for (let segIdx = 0; segIdx < net.segments.length; segIdx++) {
    const cub = segmentCubic(net, segIdx, false);
    if (!cub) continue;
    const hit = closestPointOnCubic(cub, pt);
    if (!segment || hit.dist < segment.dist) {
      segment = { segIdx, ...hit };
    }
  }
  return { vertex, segment };
}

export function evaluateNetworkSegment(net: VectorNetwork, segIdx: number, t: number): VectorPt | null {
  const cub = segmentCubic(net, segIdx, false);
  return cub ? evalCubic(cub.p0, cub.c1, cub.c2, cub.p1, t) : null;
}

export function vertexIncidenceCount(net: VectorNetwork, vIdx: number): number {
  let count = 0;
  for (const s of net.segments) {
    if (s.start === vIdx || s.end === vIdx) count++;
  }
  return count;
}

export function mirrorTangentPoint(
  net: VectorNetwork,
  segIdx: number,
  end: "start" | "end"
): VectorPt | null {
  const seg = net.segments[segIdx];
  if (!seg) return null;
  const v = net.vertices[end === "start" ? seg.start : seg.end];
  const t = segmentTangentAt(seg, end);
  return v && t ? addPt(v, t) : null;
}
