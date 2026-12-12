import type { VectorNetwork, VectorPt, VectorRegion, VectorSegment, VectorVertex } from "../../dsl/types";
import {
  EPS,
  cleanTangent,
  evalCubic,
  incidentSegments,
  ptDist,
  round2,
  segmentCubic,
  subPt
} from "./math";

export function compactNetwork(
  vertices: VectorVertex[],
  keepVertex: (i: number) => boolean,
  segments: VectorSegment[],
  keepSeg: (i: number) => boolean,
  regions: VectorRegion[] | undefined,
  transformLoop?: (loop: number[]) => number[] | null
): VectorNetwork {
  const vMap = new Map<number, number>();
  const nextVertices: VectorVertex[] = [];
  vertices.forEach((v, i) => {
    if (!keepVertex(i)) return;
    vMap.set(i, nextVertices.length);
    nextVertices.push(v);
  });

  const sMap = new Map<number, number>();
  const nextSegments: VectorSegment[] = [];
  segments.forEach((s, i) => {
    if (!keepSeg(i)) return;
    const ns = vMap.get(s.start);
    const ne = vMap.get(s.end);
    if (ns === undefined || ne === undefined || ns === ne) return;
    sMap.set(i, nextSegments.length);
    nextSegments.push({
      start: ns,
      end: ne,
      ...(s.tangentStart ? { tangentStart: s.tangentStart } : {}),
      ...(s.tangentEnd ? { tangentEnd: s.tangentEnd } : {})
    });
  });

  const nextRegions: VectorRegion[] = [];
  for (const r of regions ?? []) {
    const loops: number[][] = [];
    for (const rawLoop of r.loops) {
      const transformed = transformLoop ? transformLoop(rawLoop) : rawLoop;
      if (!transformed || transformed.length < 2) continue;
      const mapped: number[] = [];
      let valid = true;
      for (const sIdx of transformed) {
        const ms = sMap.get(sIdx);
        if (ms === undefined) {
          valid = false;
          break;
        }
        mapped.push(ms);
      }
      if (valid && mapped.length >= 2) loops.push(mapped);
    }
    if (loops.length > 0) {
      nextRegions.push({ ...r, loops });
    }
  }

  return {
    vertices: nextVertices,
    segments: nextSegments,
    ...(nextRegions.length > 0 ? { regions: nextRegions } : {})
  };
}

export function deleteVertices(net: VectorNetwork, idxs: Iterable<number>): VectorNetwork {
  const dropV = new Set(idxs);
  if (dropV.size === 0) return net;
  return compactNetwork(
    net.vertices,
    (i) => !dropV.has(i),
    net.segments,
    (i) => !dropV.has(net.segments[i].start) && !dropV.has(net.segments[i].end),
    net.regions
  );
}

export function deleteSegments(
  net: VectorNetwork,
  segIdxs: Iterable<number>,
  pruneIsolatedVertices = false
): VectorNetwork {
  const dropS = new Set(segIdxs);
  if (dropS.size === 0) return net;
  const remainingSegs = net.segments.filter((_, i) => !dropS.has(i));
  const usedV = new Set<number>();
  if (pruneIsolatedVertices) {
    for (const s of remainingSegs) {
      usedV.add(s.start);
      usedV.add(s.end);
    }
  }
  return compactNetwork(
    net.vertices,
    (i) => (!pruneIsolatedVertices ? true : usedV.has(i)),
    net.segments,
    (i) => !dropS.has(i),
    net.regions
  );
}

function fitMergedCubic(
  p0: VectorPt,
  c1a: VectorPt,
  c2a: VectorPt,
  mid: VectorPt,
  c1b: VectorPt,
  c2b: VectorPt,
  p3: VectorPt
): { tangentStart?: VectorPt; tangentEnd?: VectorPt } {
  let a11 = 0;
  let a12 = 0;
  let a22 = 0;
  let b1x = 0;
  let b2x = 0;
  let b1y = 0;
  let b2y = 0;
  const samples = 14;
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const pt = t <= 0.5 ? evalCubic(p0, c1a, c2a, mid, t * 2) : evalCubic(mid, c1b, c2b, p3, (t - 0.5) * 2);
    const u = 1 - t;
    const w1 = 3 * u * u * t;
    const w2 = 3 * u * t * t;
    const rx = pt.x - u * u * u * p0.x - t * t * t * p3.x;
    const ry = pt.y - u * u * u * p0.y - t * t * t * p3.y;
    a11 += w1 * w1;
    a12 += w1 * w2;
    a22 += w2 * w2;
    b1x += w1 * rx;
    b2x += w2 * rx;
    b1y += w1 * ry;
    b2y += w2 * ry;
  }
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < EPS) return {};
  const c1 = { x: (a22 * b1x - a12 * b2x) / det, y: (a22 * b1y - a12 * b2y) / det };
  const c2 = { x: (a11 * b2x - a12 * b1x) / det, y: (a11 * b2y - a12 * b1y) / det };
  return {
    tangentStart: cleanTangent(subPt(c1, p0)),
    tangentEnd: cleanTangent(subPt(c2, p3))
  };
}

export function healDeleteVertex(net: VectorNetwork, vIdx: number): VectorNetwork {
  const inc = incidentSegments(net, vIdx);
  if (inc.length !== 2) return deleteVertices(net, [vIdx]);
  const [e1, e2] = inc;
  const u = e1.otherVertex;
  const w = e2.otherVertex;
  if (u === w) return deleteVertices(net, [vIdx]);

  const c1 = segmentCubic(net, e1.segIdx, e1.end === "start")!;
  const c2 = segmentCubic(net, e2.segIdx, e2.end === "end")!;
  const isLine = c1.isLine && c2.isLine;
  const fitted = isLine ? {} : fitMergedCubic(c1.p0, c1.c1, c1.c2, c1.p1, c2.c1, c2.c2, c2.p1);
  const mergedSeg: VectorSegment = {
    start: u,
    end: w,
    ...(fitted.tangentStart ? { tangentStart: fitted.tangentStart } : {}),
    ...(fitted.tangentEnd ? { tangentEnd: fitted.tangentEnd } : {})
  };

  const segments = net.segments.map((s, i) => (i === e1.segIdx ? mergedSeg : s));
  return compactNetwork(
    net.vertices,
    (i) => i !== vIdx,
    segments,
    (i) => i !== e2.segIdx,
    net.regions,
    (loop) => {
      if (!loop.includes(e1.segIdx) && !loop.includes(e2.segIdx)) return loop;
      const filtered = loop.filter((sIdx) => sIdx !== e2.segIdx);
      return filtered.length >= 2 ? filtered : null;
    }
  );
}

export function joinVerticesWithAdd(
  net: VectorNetwork,
  vIdxs: number[],
  addSegFn: (n: VectorNetwork, a: number, b: number) => VectorNetwork,
  mergeThreshold = 2
): VectorNetwork {
  const unique = [...new Set(vIdxs)].filter((i) => i >= 0 && i < net.vertices.length);
  if (unique.length < 2) return net;
  if (unique.length === 2) {
    const [a, b] = unique;
    const va = net.vertices[a];
    const vb = net.vertices[b];
    if (ptDist(va, vb) <= mergeThreshold) {
      const mid = { ...va, x: round2((va.x + vb.x) / 2), y: round2((va.y + vb.y) / 2) };
      const vertices = net.vertices.map((v, i) => (i === a ? mid : v));
      const segments = net.segments.map((s) => ({
        ...s,
        start: s.start === b ? a : s.start,
        end: s.end === b ? a : s.end
      }));
      return compactNetwork(
        vertices,
        (i) => i !== b,
        segments,
        (i) => segments[i].start !== segments[i].end,
        net.regions
      );
    }
    return addSegFn(net, a, b);
  }
  let cur = net;
  for (let i = 0; i < unique.length - 1; i++) {
    cur = addSegFn(cur, unique[i], unique[i + 1]);
  }
  return cur;
}
