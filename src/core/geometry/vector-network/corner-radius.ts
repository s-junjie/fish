import type { VectorNetwork, VectorPt, VectorRegion, VectorSegment, VectorVertex } from "../../dsl/types";
import {
  EPS,
  cleanTangent,
  cubicApproxLength,
  incidentSegments,
  lerpPt,
  ptDist,
  round2,
  scalePt,
  segmentCubic,
  segmentDepartureVec,
  splitCubicAt,
  subPt,
  tAtArcLength
} from "./math";

interface CornerPlan {
  vIdx: number;
  segA: number;
  endA: "start" | "end";
  segB: number;
  endB: "start" | "end";
  d: number;
  h: number;
}

const normalizeVec = (v: VectorPt): VectorPt => {
  const len = Math.hypot(v.x, v.y);
  return len > EPS ? { x: v.x / len, y: v.y / len } : { x: 0, y: 0 };
};

export function applyVertexCornerRadii(network: VectorNetwork): VectorNetwork {
  if (!network.vertices.some((v) => (v.cornerRadius ?? 0) > 0)) {
    return network;
  }

  const plans = new Map<number, CornerPlan>();
  const trims = new Map<string, number>();

  for (let vIdx = 0; vIdx < network.vertices.length; vIdx++) {
    const r = network.vertices[vIdx].cornerRadius ?? 0;
    if (!(r > 0)) continue;
    const inc = incidentSegments(network, vIdx);
    if (inc.length !== 2) continue;

    const [eA, eB] = inc;
    const cubA = segmentCubic(network, eA.segIdx, eA.end === "end");
    const cubB = segmentCubic(network, eB.segIdx, eB.end === "end");
    if (!cubA || !cubB) continue;

    const uA = normalizeVec(segmentDepartureVec(network, eA.segIdx, vIdx));
    const uB = normalizeVec(segmentDepartureVec(network, eB.segIdx, vIdx));
    const dot = Math.min(1, Math.max(-1, uA.x * uB.x + uA.y * uB.y));
    const theta = Math.acos(dot);
    if (Math.sin(theta) < 1e-3) continue;

    const tanHalf = Math.tan(theta / 2);
    if (tanHalf < 1e-4) continue;

    const lenA = cubicApproxLength(cubA);
    const lenB = cubicApproxLength(cubB);
    const dIdeal = r / tanHalf;
    const d = Math.min(dIdeal, lenA * 0.5, lenB * 0.5);
    if (d < 1e-3) continue;

    const rEff = d * tanHalf;
    const alpha = Math.PI - theta;
    const kappa = (4 / 3) * Math.tan(alpha / 4);
    const h = rEff * kappa;

    plans.set(vIdx, {
      vIdx,
      segA: eA.segIdx,
      endA: eA.end,
      segB: eB.segIdx,
      endB: eB.end,
      d,
      h
    });
    trims.set(`${eA.segIdx}:${eA.end}`, d);
    trims.set(`${eB.segIdx}:${eB.end}`, d);
  }

  if (plans.size === 0) return network;

  const outVertices: VectorVertex[] = [];
  const staticVertexMap = new Map<number, number>();
  for (let vIdx = 0; vIdx < network.vertices.length; vIdx++) {
    if (!plans.has(vIdx)) {
      staticVertexMap.set(vIdx, outVertices.length);
      const { cornerRadius: _cr, ...rest } = network.vertices[vIdx];
      outVertices.push(rest);
    }
  }

  const endpointVertex = new Map<string, number>();
  const endpointInwardDir = new Map<string, VectorPt>();
  const outSegments: VectorSegment[] = [];

  for (let segIdx = 0; segIdx < network.segments.length; segIdx++) {
    const seg = network.segments[segIdx];
    const dStart = trims.get(`${segIdx}:start`) ?? 0;
    const dEnd = trims.get(`${segIdx}:end`) ?? 0;
    const cub = segmentCubic(network, segIdx, false);
    if (!cub) continue;

    let t0 = 0;
    let t1 = 1;
    if (dStart > 0) {
      t0 = tAtArcLength(cub, dStart);
    }
    if (dEnd > 0) {
      const cubRev = segmentCubic(network, segIdx, true)!;
      t1 = 1 - tAtArcLength(cubRev, dEnd);
    }
    if (t1 < t0) {
      const mid = (t0 + t1) * 0.5;
      t0 = mid;
      t1 = mid;
    }

    let trimmed = { p0: cub.p0, c1: cub.c1, c2: cub.c2, p1: cub.p1 };
    let leftSplitDir = normalizeVec(subPt(cub.p0, cub.p1));
    let rightSplitDir = normalizeVec(subPt(cub.p1, cub.p0));

    if (cub.isLine) {
      const pStart = t0 > 1e-6 ? lerpPt(cub.p0, cub.p1, t0) : cub.p0;
      const pEnd = t1 < 1 - 1e-6 ? lerpPt(cub.p0, cub.p1, t1) : cub.p1;
      trimmed = { p0: pStart, c1: pStart, c2: pEnd, p1: pEnd };
    } else {
      if (t0 > 1e-6) {
        const sp0 = splitCubicAt(trimmed.p0, trimmed.c1, trimmed.c2, trimmed.p1, t0);
        trimmed = sp0.right;
        const tangentAway = subPt(sp0.left.c2, sp0.mid);
        leftSplitDir = Math.hypot(tangentAway.x, tangentAway.y) > 1e-4
          ? normalizeVec(tangentAway)
          : normalizeVec(subPt(cub.p0, sp0.mid));
        t1 = 1 - t0 > 1e-6 ? (t1 - t0) / (1 - t0) : 1;
      }
      if (t1 < 1 - 1e-6) {
        const sp1 = splitCubicAt(trimmed.p0, trimmed.c1, trimmed.c2, trimmed.p1, t1);
        trimmed = sp1.left;
        const tangentAway = subPt(sp1.right.c1, sp1.mid);
        rightSplitDir = Math.hypot(tangentAway.x, tangentAway.y) > 1e-4
          ? normalizeVec(tangentAway)
          : normalizeVec(subPt(cub.p1, sp1.mid));
      }
    }

    let startV: number;
    if (dStart > 0) {
      startV = outVertices.length;
      outVertices.push({ x: round2(trimmed.p0.x), y: round2(trimmed.p0.y) });
      endpointVertex.set(`${segIdx}:start`, startV);
      endpointInwardDir.set(`${segIdx}:start`, leftSplitDir);
    } else {
      startV = staticVertexMap.get(seg.start)!;
    }

    let endV: number;
    if (dEnd > 0) {
      endV = outVertices.length;
      outVertices.push({ x: round2(trimmed.p1.x), y: round2(trimmed.p1.y) });
      endpointVertex.set(`${segIdx}:end`, endV);
      endpointInwardDir.set(`${segIdx}:end`, rightSplitDir);
    } else {
      endV = staticVertexMap.get(seg.end)!;
    }

    const ts = cub.isLine ? undefined : cleanTangent(subPt(trimmed.c1, trimmed.p0));
    const te = cub.isLine ? undefined : cleanTangent(subPt(trimmed.c2, trimmed.p1));
    outSegments.push({
      start: startV,
      end: endV,
      ...(ts ? { tangentStart: ts } : {}),
      ...(te ? { tangentEnd: te } : {})
    });
  }

  const cornerArcSeg = new Map<number, number>();
  for (const plan of plans.values()) {
    const vA = endpointVertex.get(`${plan.segA}:${plan.endA}`);
    const vB = endpointVertex.get(`${plan.segB}:${plan.endB}`);
    const dirA = endpointInwardDir.get(`${plan.segA}:${plan.endA}`);
    const dirB = endpointInwardDir.get(`${plan.segB}:${plan.endB}`);
    if (vA === undefined || vB === undefined || !dirA || !dirB) continue;
    const arcIdx = outSegments.length;
    const ts = cleanTangent(scalePt(dirA, plan.h));
    const te = cleanTangent(scalePt(dirB, plan.h));
    outSegments.push({
      start: vA,
      end: vB,
      ...(ts ? { tangentStart: ts } : {}),
      ...(te ? { tangentEnd: te } : {})
    });
    cornerArcSeg.set(plan.vIdx, arcIdx);
  }

  let outRegions: VectorRegion[] | undefined;
  if (network.regions && network.regions.length > 0) {
    outRegions = network.regions.map((region) => ({
      ...region,
      loops: region.loops.map((loop) => {
        if (loop.length < 2) return loop;
        const s0 = network.segments[loop[0]];
        const s1 = network.segments[loop[1]];
        if (!s0 || !s1) return loop;
        const startFwd = s1.start === s0.end || s1.end === s0.end;
        let currV = startFwd ? s0.start : s0.end;
        const expanded: number[] = [];
        for (let i = 0; i < loop.length; i++) {
          const curIdx = loop[i];
          const curSeg = network.segments[curIdx];
          if (!curSeg) continue;
          const nextV = curSeg.start === currV ? curSeg.end : curSeg.start;
          expanded.push(curIdx);
          const arcIdx = cornerArcSeg.get(nextV);
          if (arcIdx !== undefined) expanded.push(arcIdx);
          currV = nextV;
        }
        return expanded;
      })
    }));
  }

  return {
    vertices: outVertices,
    segments: outSegments,
    ...(outRegions ? { regions: outRegions } : {})
  };
}
