import type {
  HandleMirroring,
  VectorNetwork,
  VectorRegion,
  VectorSegment,
  VectorVertex,
  VertexStrokeCap,
  VertexStrokeJoin
} from "../dsl/types";
import { cleanTangent, makeSegment, pathDataToNetwork, round2 } from "../geometry/vector-network";
import type { FigmaVectorNetwork, FigmaVectorPath } from "./figma-types";

export interface FigmaGeometry {
  d: string;
  fillRule?: "evenodd";
  mixedWinding: boolean;
}

export function figmaGeometry(paths: FigmaVectorPath[] | undefined): FigmaGeometry | undefined {
  const regions = (paths ?? []).filter((p) => p && typeof p.path === "string" && p.path);
  if (regions.length === 0) return undefined;
  const evenodd = regions.filter((p) => p.windingRule === "EVENODD").length;
  return {
    d: regions.map((p) => p.path).join(" "),
    ...(evenodd > 0 ? { fillRule: "evenodd" as const } : {}),
    mixedWinding: evenodd > 0 && evenodd < regions.length
  };
}

export function figmaMixedRegionsToNetwork(paths: FigmaVectorPath[]): VectorNetwork | undefined {
  const valid = paths.filter((p) => p && typeof p.path === "string" && p.path.trim().length > 0);
  if (valid.length === 0) return undefined;

  const vertices: VectorVertex[] = [];
  const segments: VectorSegment[] = [];
  const regions: VectorRegion[] = [];

  for (const entry of valid) {
    const sub = pathDataToNetwork(entry.path);
    if (sub.vertices.length === 0 || sub.segments.length === 0) continue;
    const vOff = vertices.length;
    const sOff = segments.length;
    for (const v of sub.vertices) vertices.push(v);
    for (const s of sub.segments) {
      segments.push({ ...s, start: s.start + vOff, end: s.end + vOff });
    }
    const rule: "evenodd" | "nonzero" = entry.windingRule === "EVENODD" ? "evenodd" : "nonzero";
    const loops: number[][] =
      sub.regions && sub.regions.length > 0
        ? sub.regions.flatMap((r) => r.loops.map((lp) => lp.map((si) => si + sOff)))
        : [Array.from({ length: sub.segments.length }, (_, k) => sOff + k)];
    regions.push({ windingRule: rule, loops });
  }

  if (vertices.length === 0 || segments.length === 0 || regions.length === 0) return undefined;
  return { vertices, segments, regions };
}

const CAP_MAP: Record<string, VertexStrokeCap> = {
  NONE: "butt",
  ROUND: "round",
  SQUARE: "square",
  ARROW_LINES: "arrow-lines",
  LINE_ARROW: "arrow-lines",
  ARROW_EQUILATERAL: "arrow-triangle",
  TRIANGLE_ARROW: "arrow-triangle"
};

const JOIN_MAP: Record<string, VertexStrokeJoin> = {
  MITER: "miter",
  BEVEL: "bevel",
  ROUND: "round"
};

const MIRROR_MAP: Record<string, HandleMirroring> = {
  NONE: "none",
  ANGLE: "angle",
  ANGLE_AND_LENGTH: "all"
};

export function figmaVectorNetworkToDsl(vn: FigmaVectorNetwork): VectorNetwork {
  const vertices: VectorVertex[] = vn.vertices.map((v) => {
    const out: VectorVertex = { x: round2(v.x), y: round2(v.y) };
    const cap = v.strokeCap ? CAP_MAP[v.strokeCap] : undefined;
    const join = v.strokeJoin ? JOIN_MAP[v.strokeJoin] : undefined;
    const mirror = v.handleMirroring ? MIRROR_MAP[v.handleMirroring] : undefined;
    if (cap) out.strokeCap = cap;
    if (join) out.strokeJoin = join;
    if (mirror) out.mirror = mirror;
    if (typeof v.cornerRadius === "number" && v.cornerRadius > 0) {
      out.cornerRadius = round2(v.cornerRadius);
    }
    return out;
  });

  const segments: VectorSegment[] = vn.segments.map((s) =>
    makeSegment(s.start, s.end, cleanTangent(s.tangentStart), cleanTangent(s.tangentEnd))
  );

  const regions: VectorRegion[] | undefined =
    vn.regions && vn.regions.length > 0
      ? vn.regions
          .filter((r) => Array.isArray(r.loops) && r.loops.length > 0)
          .map((r) => ({
            windingRule: (r.windingRule === "EVENODD" ? "evenodd" : "nonzero") as "evenodd" | "nonzero",
            loops: r.loops!
          }))
      : undefined;

  return {
    vertices,
    segments,
    ...(regions && regions.length > 0 ? { regions } : {})
  };
}
