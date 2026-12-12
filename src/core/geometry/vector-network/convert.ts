import type { HandleMirroring, VectorNetwork, VectorPt, VectorRegion, VectorSegment, VectorVertex } from "../../dsl/types";
import { parsePathData } from "../path-data";
import { cleanTangent, isNonZeroVec, ptDist, round2, segmentCubic, subPt } from "./math";

const MERGE_TOL = 1e-2;

export function pathDataToNetwork(d: string, fillRule?: "nonzero" | "evenodd"): VectorNetwork {
  const parsed = parsePathData(d);
  if (!parsed || parsed.anchors.length === 0) return { vertices: [], segments: [] };

  const vertices: VectorVertex[] = [];
  const anchorToVertex: number[] = [];

  for (const a of parsed.anchors) {
    const pt = { x: round2(a.x), y: round2(a.y) };
    let found = -1;
    for (let i = 0; i < vertices.length; i++) {
      if (Math.hypot(vertices[i].x - pt.x, vertices[i].y - pt.y) <= MERGE_TOL) {
        found = i;
        break;
      }
    }
    if (found === -1) {
      found = vertices.length;
      vertices.push(pt);
    }
    anchorToVertex.push(found);
  }

  const segments: VectorSegment[] = [];
  const closedLoops: number[][] = [];
  let curLoop: number[] = [];

  for (let i = 0; i < parsed.segments.length; i++) {
    const seg = parsed.segments[i];
    const start = anchorToVertex[seg.a];
    const end = anchorToVertex[seg.b];
    if (start === undefined || end === undefined) continue;
    if (i > 0 && parsed.anchors[seg.a]?.m) {
      curLoop = [];
    }

    const va = parsed.anchors[seg.a];
    const vb = parsed.anchors[seg.b];
    let tangentStart: VectorPt | undefined;
    let tangentEnd: VectorPt | undefined;
    if (seg.kind === "quad") {
      tangentStart = cleanTangent({ x: ((seg.c.x - va.x) * 2) / 3, y: ((seg.c.y - va.y) * 2) / 3 });
      tangentEnd = cleanTangent({ x: ((seg.c.x - vb.x) * 2) / 3, y: ((seg.c.y - vb.y) * 2) / 3 });
    } else if (seg.kind === "cubic") {
      tangentStart = cleanTangent({ x: seg.ca.x - va.x, y: seg.ca.y - va.y });
      tangentEnd = cleanTangent({ x: seg.cb.x - vb.x, y: seg.cb.y - vb.y });
    }

    if (start !== end) {
      const segIdx = segments.length;
      segments.push({
        start,
        end,
        ...(tangentStart ? { tangentStart } : {}),
        ...(tangentEnd ? { tangentEnd } : {})
      });
      curLoop.push(segIdx);
    }

    const closesSubpath =
      (seg.kind === "line" && seg.z === true) ||
      seg.zc === true;
    if (closesSubpath) {
      if (curLoop.length >= 2 && new Set(curLoop).size === curLoop.length) {
        const firstSeg = segments[curLoop[0]];
        const lastSeg = segments[curLoop[curLoop.length - 1]];
        if (firstSeg && lastSeg && (lastSeg.end === firstSeg.start || lastSeg.end === firstSeg.end || lastSeg.start === firstSeg.start)) {
          closedLoops.push(curLoop);
        }
      }
      curLoop = [];
    }
  }

  for (let vIdx = 0; vIdx < vertices.length; vIdx++) {
    const inc: Array<{ tangent: VectorPt | undefined }> = [];
    for (const seg of segments) {
      if (seg.start === vIdx) inc.push({ tangent: seg.tangentStart });
      else if (seg.end === vIdx) inc.push({ tangent: seg.tangentEnd });
    }
    if (inc.length !== 2) continue;
    const t0 = inc[0].tangent;
    const t1 = inc[1].tangent;
    if (!isNonZeroVec(t0, 0.1) || !isNonZeroVec(t1, 0.1)) continue;
    const l0 = Math.hypot(t0!.x, t0!.y);
    const l1 = Math.hypot(t1!.x, t1!.y);
    const dot = (t0!.x * t1!.x + t0!.y * t1!.y) / (l0 * l1);
    if (dot < -0.96) {
      vertices[vIdx].mirror = (Math.abs(l0 - l1) < 1.5 ? "all" : "angle") as HandleMirroring;
    }
  }

  const regions: VectorRegion[] | undefined =
    closedLoops.length > 0
      ? [{ windingRule: fillRule ?? "nonzero", loops: closedLoops }]
      : undefined;

  return {
    vertices,
    segments,
    ...(regions ? { regions } : {})
  };
}

export function networkToPathData(network: VectorNetwork): string {
  if (network.vertices.length === 0 || network.segments.length === 0) return "";
  const adj: Array<Array<{ segIdx: number; nextV: number; reversed: boolean }>> = network.vertices.map(() => []);
  for (let i = 0; i < network.segments.length; i++) {
    const s = network.segments[i];
    if (!network.vertices[s.start] || !network.vertices[s.end]) continue;
    adj[s.start].push({ segIdx: i, nextV: s.end, reversed: false });
    adj[s.end].push({ segIdx: i, nextV: s.start, reversed: true });
  }

  const visited = new Uint8Array(network.segments.length);
  const parts: string[] = [];

  const pickNext = (vIdx: number, inDir: VectorPt | null): { segIdx: number; nextV: number; reversed: boolean } | null => {
    const candidates = adj[vIdx].filter((e) => !visited[e.segIdx]);
    if (candidates.length === 0) return null;
    if (!inDir || candidates.length === 1) return candidates[0];
    let best = candidates[0];
    let bestDot = -Infinity;
    for (const c of candidates) {
      const cub = segmentCubic(network, c.segIdx, c.reversed);
      if (!cub) continue;
      const out = isNonZeroVec(subPt(cub.c1, cub.p0)) ? subPt(cub.c1, cub.p0) : subPt(cub.p1, cub.p0);
      const len = Math.hypot(out.x, out.y);
      if (len < 1e-6) continue;
      const dot = (inDir.x * out.x + inDir.y * out.y) / len;
      if (dot > bestDot) {
        bestDot = dot;
        best = c;
      }
    }
    return best;
  };

  const trace = (startV: number, first: { segIdx: number; nextV: number; reversed: boolean }) => {
    const startPt = network.vertices[startV];
    if (!startPt) return;
    parts.push(`M ${round2(startPt.x)} ${round2(startPt.y)}`);
    const trail: Array<{ segIdx: number; nextV: number; reversed: boolean }> = [];
    let currV = startV;
    let edge: { segIdx: number; nextV: number; reversed: boolean } | null = first;
    let inDir: VectorPt | null = null;

    while (edge) {
      visited[edge.segIdx] = 1;
      trail.push(edge);
      const cub = segmentCubic(network, edge.segIdx, edge.reversed);
      if (cub) {
        const tail = isNonZeroVec(subPt(cub.p1, cub.c2)) ? subPt(cub.p1, cub.c2) : subPt(cub.p1, cub.p0);
        const len = Math.hypot(tail.x, tail.y);
        inDir = len > 1e-6 ? { x: tail.x / len, y: tail.y / len } : null;
      }
      currV = edge.nextV;
      if (currV === startV && trail.length >= 2) break;
      edge = pickNext(currV, inDir);
    }

    const isClosed = currV === startV && trail.length >= 2;
    for (let i = 0; i < trail.length; i++) {
      const step = trail[i];
      const cub = segmentCubic(network, step.segIdx, step.reversed);
      if (!cub) continue;
      const isLastClosedLine = isClosed && i === trail.length - 1 && cub.isLine;
      if (isLastClosedLine) {
        parts.push("Z");
        continue;
      }
      if (cub.isLine) {
        parts.push(`L ${round2(cub.p1.x)} ${round2(cub.p1.y)}`);
      } else {
        parts.push(
          `C ${round2(cub.c1.x)} ${round2(cub.c1.y)} ${round2(cub.c2.x)} ${round2(cub.c2.y)} ${round2(cub.p1.x)} ${round2(cub.p1.y)}`
        );
      }
      if (isClosed && i === trail.length - 1) parts.push("Z");
    }
  };

  for (let v = 0; v < network.vertices.length; v++) {
    if (adj[v].length % 2 === 1) {
      for (const edge of adj[v]) {
        if (!visited[edge.segIdx]) trace(v, edge);
      }
    }
  }
  for (let v = 0; v < network.vertices.length; v++) {
    for (const edge of adj[v]) {
      if (!visited[edge.segIdx]) trace(v, edge);
    }
  }

  return parts.join(" ");
}

export function networkSegmentsToLoopPathData(network: VectorNetwork, loops: number[][]): string {
  const parts: string[] = [];
  for (const loop of loops) {
    if (loop.length < 2) continue;
    const s0 = network.segments[loop[0]];
    const s1 = network.segments[loop[1]];
    if (!s0 || !s1) continue;
    const startFwd = s1.start === s0.end || s1.end === s0.end;
    let currV = startFwd ? s0.start : s0.end;
    const startPt = network.vertices[currV];
    if (!startPt) continue;
    parts.push(`M ${round2(startPt.x)} ${round2(startPt.y)}`);

    for (let i = 0; i < loop.length; i++) {
      const segIdx = loop[i];
      const seg = network.segments[segIdx];
      if (!seg) break;
      const reversed = seg.end === currV;
      if (!reversed && seg.start !== currV) break;
      const cub = segmentCubic(network, segIdx, reversed);
      if (!cub) break;
      currV = reversed ? seg.start : seg.end;
      const isLastClosedLine = i === loop.length - 1 && cub.isLine && ptDist(cub.p1, startPt) <= 1e-2;
      if (isLastClosedLine) {
        parts.push("Z");
      } else if (cub.isLine) {
        parts.push(`L ${round2(cub.p1.x)} ${round2(cub.p1.y)}`);
        if (i === loop.length - 1) parts.push("Z");
      } else {
        parts.push(
          `C ${round2(cub.c1.x)} ${round2(cub.c1.y)} ${round2(cub.c2.x)} ${round2(cub.c2.y)} ${round2(cub.p1.x)} ${round2(cub.p1.y)}`
        );
        if (i === loop.length - 1) parts.push("Z");
      }
    }
  }
  return parts.join(" ");
}
