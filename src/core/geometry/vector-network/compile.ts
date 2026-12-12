import type { PaintStack, VectorNetwork, VertexStrokeCap, VertexStrokeJoin } from "../../dsl/types";
import { applyVertexCornerRadii } from "./corner-radius";
import { networkSegmentsToLoopPathData, networkToPathData } from "./convert";
import { computeBoundsOfNetwork, round2, segmentCubic, splitCubicAt } from "./math";

export interface CompiledFillRegion {
  d: string;
  fillRule: "nonzero" | "evenodd";
  fills?: PaintStack;
  regionIndex: number;
}

export interface CompiledStrokePath {
  d: string;
  capStart?: VertexStrokeCap;
  cap?: VertexStrokeCap;
  join?: VertexStrokeJoin;
}

export interface CompiledVector {
  strokeD: string;
  strokePaths: CompiledStrokePath[];
  fillRegions: CompiledFillRegion[];
  outlineD: string;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  hasCustomRegionFills: boolean;
  hasCustomVertexCaps: boolean;
}

const compiledCache = new WeakMap<VectorNetwork, CompiledVector>();

const isArrowCap = (cap: VertexStrokeCap | undefined): boolean =>
  cap === "arrow-lines" || cap === "arrow-triangle";

function segmentToPathCmd(
  p0: { x: number; y: number },
  c1: { x: number; y: number },
  c2: { x: number; y: number },
  p1: { x: number; y: number },
  isLine: boolean
): string {
  const head = `M ${round2(p0.x)} ${round2(p0.y)}`;
  if (isLine) return `${head} L ${round2(p1.x)} ${round2(p1.y)}`;
  return `${head} C ${round2(c1.x)} ${round2(c1.y)} ${round2(c2.x)} ${round2(c2.y)} ${round2(p1.x)} ${round2(p1.y)}`;
}

function buildCustomStrokePaths(expanded: VectorNetwork): CompiledStrokePath[] {
  const deg = new Array<number>(expanded.vertices.length).fill(0);
  for (const s of expanded.segments) {
    if (s.start >= 0 && s.start < deg.length) deg[s.start]++;
    if (s.end >= 0 && s.end < deg.length) deg[s.end]++;
  }

  const out: CompiledStrokePath[] = [];
  const groupedSegs = new Map<string, { segIdxs: number[]; cap?: VertexStrokeCap; join?: VertexStrokeJoin }>();

  const pushGrouped = (segIdx: number, cap: VertexStrokeCap | undefined, join: VertexStrokeJoin | undefined) => {
    const key = `${cap ?? ""}|${join ?? ""}`;
    let bucket = groupedSegs.get(key);
    if (!bucket) {
      bucket = { segIdxs: [], ...(cap ? { cap } : {}), ...(join ? { join } : {}) };
      groupedSegs.set(key, bucket);
    }
    bucket.segIdxs.push(segIdx);
  };

  for (let i = 0; i < expanded.segments.length; i++) {
    const seg = expanded.segments[i];
    const vs = expanded.vertices[seg.start];
    const ve = expanded.vertices[seg.end];
    if (!vs || !ve) continue;
    const capStart = deg[seg.start] === 1 ? vs.strokeCap : undefined;
    const capEnd = deg[seg.end] === 1 ? ve.strokeCap : undefined;
    const join = vs.strokeJoin ?? ve.strokeJoin;

    const cub = segmentCubic(expanded, i, false);
    if (!cub) continue;

    if (isArrowCap(capStart) || isArrowCap(capEnd)) {
      const d = segmentToPathCmd(cub.p0, cub.c1, cub.c2, cub.p1, cub.isLine);
      out.push({
        d,
        ...(capStart ? { capStart } : {}),
        ...(capEnd ? { cap: capEnd } : {}),
        ...(join ? { join } : {})
      });
      continue;
    }

    if (capStart && capEnd && capStart !== capEnd) {
      const sp = splitCubicAt(cub.p0, cub.c1, cub.c2, cub.p1, 0.5);
      const dStart = segmentToPathCmd(sp.mid, sp.left.c2, sp.left.c1, cub.p0, cub.isLine);
      const dEnd = segmentToPathCmd(sp.mid, sp.right.c1, sp.right.c2, cub.p1, cub.isLine);
      out.push({ d: dStart, cap: capStart, ...(join ? { join } : {}) });
      out.push({ d: dEnd, cap: capEnd, ...(join ? { join } : {}) });
      continue;
    }

    pushGrouped(i, capEnd ?? capStart, join);
  }

  for (const bucket of groupedSegs.values()) {
    const subNet: VectorNetwork = {
      vertices: expanded.vertices,
      segments: bucket.segIdxs.map((idx) => expanded.segments[idx])
    };
    const d = networkToPathData(subNet);
    if (!d) continue;
    out.push({
      d,
      ...(bucket.cap ? { cap: bucket.cap } : {}),
      ...(bucket.join ? { join: bucket.join } : {})
    });
  }
  return out;
}

export function compileVectorNetwork(network: VectorNetwork): CompiledVector {
  const cached = compiledCache.get(network);
  if (cached) return cached;

  const expanded = applyVertexCornerRadii(network);
  const strokeD = networkToPathData(expanded);

  const fillRegions: CompiledFillRegion[] = [];
  if (expanded.regions && expanded.regions.length > 0) {
    expanded.regions.forEach((region, regionIndex) => {
      const d = networkSegmentsToLoopPathData(expanded, region.loops);
      if (!d) return;
      fillRegions.push({
        d,
        fillRule: region.windingRule ?? "nonzero",
        ...(region.fills !== undefined ? { fills: region.fills } : {}),
        regionIndex
      });
    });
  }

  const hasCustomVertexCaps = network.vertices.some(
    (v) => v.strokeCap !== undefined || v.strokeJoin !== undefined
  );
  const strokePaths: CompiledStrokePath[] = hasCustomVertexCaps
    ? buildCustomStrokePaths(expanded)
    : strokeD
      ? [{ d: strokeD }]
      : [];

  const outlineD = fillRegions.length > 0 ? fillRegions.map((r) => r.d).join(" ") : strokeD;
  const bounds = computeBoundsOfNetwork(expanded);
  const hasCustomRegionFills = fillRegions.some((r) => r.fills !== undefined);

  const compiled: CompiledVector = {
    strokeD,
    strokePaths,
    fillRegions,
    outlineD,
    bounds,
    hasCustomRegionFills,
    hasCustomVertexCaps
  };
  compiledCache.set(network, compiled);
  return compiled;
}
