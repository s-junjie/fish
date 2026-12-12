import type { VectorNetwork, VectorPt, VectorRegion } from "../../dsl/types";
import { networkSegmentsToLoopPathData } from "./convert";
import { EPS, cubicApproxLength, evalCubic, evalCubicDeriv, evalCubicSecondDeriv, segmentCubic } from "./math";

export interface PlanarFace {
  loop: number[];
  loops: number[][];
  windingRule: "nonzero" | "evenodd";
  d: string;
  area: number;
}

interface HalfEdge {
  id: number;
  segIdx: number;
  from: number;
  to: number;
  ang: number;
  curv: number;
}

function sampleWalkPolygon(net: VectorNetwork, halfEdges: HalfEdge[], walk: number[]): VectorPt[] {
  const pts: VectorPt[] = [];
  for (const heId of walk) {
    const he = halfEdges[heId];
    const seg = net.segments[he.segIdx];
    if (!seg) break;
    const reversed = he.from === seg.end;
    const cub = segmentCubic(net, he.segIdx, reversed);
    if (!cub) break;
    const steps = cub.isLine ? 1 : 16;
    if (pts.length === 0) pts.push(cub.p0);
    for (let i = 1; i <= steps; i++) {
      pts.push(cub.isLine ? cub.p1 : evalCubic(cub.p0, cub.c1, cub.c2, cub.p1, i / steps));
    }
  }
  return pts;
}
function sampleLoopPolygon(net: VectorNetwork, loop: number[]): VectorPt[] {
  if (loop.length < 2) return [];
  const s0 = net.segments[loop[0]];
  const s1 = net.segments[loop[1]];
  if (!s0 || !s1) return [];
  const startFwd = s1.start === s0.end || s1.end === s0.end;
  let currV = startFwd ? s0.start : s0.end;
  const pts: VectorPt[] = [];

  for (const segIdx of loop) {
    const seg = net.segments[segIdx];
    if (!seg) break;
    const reversed = seg.end === currV;
    if (!reversed && seg.start !== currV) break;
    const cub = segmentCubic(net, segIdx, reversed);
    if (!cub) break;
    currV = reversed ? seg.start : seg.end;
    const steps = cub.isLine ? 1 : 16;
    if (pts.length === 0) pts.push(cub.p0);
    for (let i = 1; i <= steps; i++) {
      pts.push(cub.isLine ? (i === 1 ? cub.p1 : cub.p0) : evalCubic(cub.p0, cub.c1, cub.c2, cub.p1, i / steps));
    }
  }
  return pts;
}

function signedPolygonArea(pts: VectorPt[]): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function windingNumber(pt: VectorPt, poly: VectorPt[]): number {
  let wn = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (a.y <= pt.y) {
      if (b.y > pt.y && (b.x - a.x) * (pt.y - a.y) - (pt.x - a.x) * (b.y - a.y) > 0) wn++;
    } else if (b.y <= pt.y && (b.x - a.x) * (pt.y - a.y) - (pt.x - a.x) * (b.y - a.y) < 0) {
      wn--;
    }
  }
  return wn;
}

function rayCrossings(pt: VectorPt, poly: VectorPt[]): number {
  let count = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if ((a.y > pt.y) !== (b.y > pt.y)) {
      const xHit = ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x;
      if (pt.x < xHit) count++;
    }
  }
  return count;
}

export function pointInLoops(
  pt: VectorPt,
  loops: number[][],
  windingRule: "nonzero" | "evenodd",
  net: VectorNetwork
): boolean {
  if (windingRule === "evenodd") {
    let crossings = 0;
    for (const loop of loops) crossings += rayCrossings(pt, sampleLoopPolygon(net, loop));
    return crossings % 2 === 1;
  }
  let wn = 0;
  for (const loop of loops) wn += windingNumber(pt, sampleLoopPolygon(net, loop));
  return wn !== 0;
}

function interiorTestPoint(poly: VectorPt[]): VectorPt {
  if (poly.length < 3) return poly[0] ?? { x: 0, y: 0 };
  let minDist = Infinity;
  let mid = poly[0];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < EPS) continue;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const probe = { x: mx + nx * Math.min(1, len * 0.1), y: my + ny * Math.min(1, len * 0.1) };
    if (windingNumber(probe, poly) !== 0) return probe;
    if (len < minDist) {
      minDist = len;
      mid = { x: mx, y: my };
    }
  }
  return mid;
}

function stripSpikes(heIds: number[]): number[] {
  const stack: number[] = [];
  for (const id of heIds) {
    if (stack.length > 0 && stack[stack.length - 1] === (id ^ 1)) {
      stack.pop();
    } else {
      stack.push(id);
    }
  }
  while (stack.length >= 2 && stack[0] === (stack[stack.length - 1] ^ 1)) {
    stack.shift();
    stack.pop();
  }
  return stack;
}

export function extractPlanarFaces(net: VectorNetwork): PlanarFace[] {
  if (net.vertices.length < 2 || net.segments.length < 2) return [];

  const halfEdges: HalfEdge[] = [];
  const outgoing: HalfEdge[][] = net.vertices.map(() => []);

  for (let segIdx = 0; segIdx < net.segments.length; segIdx++) {
    const seg = net.segments[segIdx];
    if (!net.vertices[seg.start] || !net.vertices[seg.end] || seg.start === seg.end) continue;
    for (const reversed of [false, true]) {
      const from = reversed ? seg.end : seg.start;
      const to = reversed ? seg.start : seg.end;
      const cub = segmentCubic(net, segIdx, reversed)!;
      const d0 = evalCubicDeriv(cub.p0, cub.c1, cub.c2, cub.p1, 0);
      const speed0 = Math.hypot(d0.x, d0.y);
      const approxLen = cubicApproxLength(cub, 8);
      const tProbe = cub.isLine
        ? 0.5
        : Math.min(0.05, Math.max(1e-4, 0.25 / Math.max(1, speed0 > 1e-3 ? speed0 : approxLen)));
      const probePt = evalCubic(cub.p0, cub.c1, cub.c2, cub.p1, tProbe);
      const dx = probePt.x - cub.p0.x;
      const dy = probePt.y - cub.p0.y;
      const ang = Math.atan2(dy, dx);
      const d2 = evalCubicSecondDeriv(cub.p0, cub.c1, cub.c2, cub.p1, 0);
      const curv = speed0 > 1e-3 ? (d0.x * d2.y - d0.y * d2.x) / (speed0 * speed0 * speed0) : 0;
      const he: HalfEdge = { id: halfEdges.length, segIdx, from, to, ang, curv };
      halfEdges.push(he);
      outgoing[from].push(he);
    }
  }

  const posInOutgoing = new Map<number, number>();
  for (let v = 0; v < outgoing.length; v++) {
    outgoing[v].sort((a, b) => (Math.abs(a.ang - b.ang) > 1e-5 ? a.ang - b.ang : a.curv - b.curv));
    outgoing[v].forEach((he, idx) => posInOutgoing.set(he.id, idx));
  }

  const visited = new Uint8Array(halfEdges.length);
  const rawFaces: Array<{ loop: number[]; poly: VectorPt[]; area: number }> = [];
  const seenKeys = new Set<string>();

  for (let startId = 0; startId < halfEdges.length; startId++) {
    if (visited[startId]) continue;
    const walk: number[] = [];
    let cur = startId;
    let safety = 0;
    while (!visited[cur] && safety <= halfEdges.length) {
      visited[cur] = 1;
      walk.push(cur);
      safety++;
      const he = halfEdges[cur];
      const twinId = cur ^ 1;
      const list = outgoing[he.to];
      const pos = posInOutgoing.get(twinId);
      if (!list || list.length === 0 || pos === undefined) break;
      cur = list[(pos - 1 + list.length) % list.length].id;
    }
    if (cur !== startId || walk.length < 2) continue;
    const stripped = stripSpikes(walk);
    if (stripped.length < 2) continue;
    const loop = stripped.map((id) => halfEdges[id].segIdx);
    if (new Set(loop).size !== loop.length) continue;
    const key = [...loop].sort((a, b) => a - b).join(",");
    if (seenKeys.has(key)) continue;
    const poly = sampleWalkPolygon(net, halfEdges, stripped);
    const area = signedPolygonArea(poly);
    if (area <= 1e-2) continue;
    seenKeys.add(key);
    rawFaces.push({ loop, poly, area });
  }

  rawFaces.sort((a, b) => a.area - b.area);
  const parent = new Array<number>(rawFaces.length).fill(-1);
  const probes = rawFaces.map((f) => interiorTestPoint(f.poly));

  for (let i = 0; i < rawFaces.length; i++) {
    for (let j = i + 1; j < rawFaces.length; j++) {
      if (rawFaces[j].area <= rawFaces[i].area + 1e-2) continue;
      const sharesSeg = rawFaces[i].loop.some((s) => rawFaces[j].loop.includes(s));
      if (sharesSeg) continue;
      if (windingNumber(probes[i], rawFaces[j].poly) !== 0) {
        parent[i] = j;
        break;
      }
    }
  }

  return rawFaces.map((f, i) => {
    const holeLoops: number[][] = [];
    let holeArea = 0;
    for (let k = 0; k < rawFaces.length; k++) {
      if (parent[k] === i) {
        holeLoops.push(rawFaces[k].loop);
        holeArea += rawFaces[k].area;
      }
    }
    const loops = [f.loop, ...holeLoops];
    const windingRule: "nonzero" | "evenodd" = holeLoops.length > 0 ? "evenodd" : "nonzero";
    return {
      loop: f.loop,
      loops,
      windingRule,
      d: networkSegmentsToLoopPathData(net, loops),
      area: Math.max(0, f.area - holeArea)
    };
  });
}

const loopKey = (loop: number[]): string => [...loop].sort((a, b) => a - b).join(",");

export function toggleRegionAtPoint(net: VectorNetwork, pt: VectorPt): VectorNetwork {
  const existing = net.regions ?? [];
  const faces = extractPlanarFaces(net);
  let smallestFace: PlanarFace | null = null;
  for (const f of faces) {
    if (pointInLoops(pt, f.loops, f.windingRule, net)) {
      if (!smallestFace || f.area < smallestFace.area) smallestFace = f;
    }
  }

  for (let i = existing.length - 1; i >= 0; i--) {
    const r = existing[i];
    if (pointInLoops(pt, r.loops, r.windingRule ?? "nonzero", net)) {
      if (smallestFace) {
        const faceKey = loopKey(smallestFace.loop);
        const alreadyInRegion = r.loops.some((lp) => loopKey(lp) === faceKey);
        const sharesWithRegion = r.loops.some((lp) =>
          smallestFace!.loop.some((s) => lp.includes(s))
        );
        if (!alreadyInRegion && !sharesWithRegion) {
          const nextRegions = existing.map((reg, idx) =>
            idx === i
              ? { ...reg, windingRule: "evenodd" as const, loops: [...reg.loops, smallestFace!.loop] }
              : reg
          );
          return { ...net, regions: nextRegions };
        }
      }
      const remaining = existing.filter((_, idx) => idx !== i);
      return remaining.length > 0
        ? { ...net, regions: remaining }
        : { vertices: net.vertices, segments: net.segments };
    }
  }

  if (!smallestFace) return net;

  const added: VectorRegion = { windingRule: smallestFace.windingRule, loops: smallestFace.loops };
  return {
    ...net,
    regions: [...existing, added]
  };
}
