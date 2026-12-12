import type {
  HandleMirroring,
  VectorNetwork,
  VectorRegion,
  VectorSegment,
  VectorVertex,
  VertexStrokeCap,
  VertexStrokeJoin
} from "../dsl/types";
import { pathDataToNetwork, round2 } from "../geometry/vector-network";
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

function mapCap(raw: string | undefined): VertexStrokeCap | undefined {
  switch (raw) {
    case "NONE":
      return "butt";
    case "ROUND":
      return "round";
    case "SQUARE":
      return "square";
    case "ARROW_LINES":
    case "LINE_ARROW":
      return "arrow-lines";
    case "ARROW_EQUILATERAL":
    case "TRIANGLE_ARROW":
      return "arrow-triangle";
    default:
      return undefined;
  }
}

function mapJoin(raw: string | undefined): VertexStrokeJoin | undefined {
  switch (raw) {
    case "MITER":
      return "miter";
    case "BEVEL":
      return "bevel";
    case "ROUND":
      return "round";
    default:
      return undefined;
  }
}

function mapMirror(raw: string | undefined): HandleMirroring | undefined {
  switch (raw) {
    case "NONE":
      return "none";
    case "ANGLE":
      return "angle";
    case "ANGLE_AND_LENGTH":
      return "all";
    default:
      return undefined;
  }
}

export function figmaVectorNetworkToDsl(vn: FigmaVectorNetwork): VectorNetwork {
  const vertices: VectorVertex[] = vn.vertices.map((v) => {
    const out: VectorVertex = { x: round2(v.x), y: round2(v.y) };
    const cap = mapCap(v.strokeCap);
    const join = mapJoin(v.strokeJoin);
    const mirror = mapMirror(v.handleMirroring);
    if (cap) out.strokeCap = cap;
    if (join) out.strokeJoin = join;
    if (mirror) out.mirror = mirror;
    if (typeof v.cornerRadius === "number" && v.cornerRadius > 0) {
      out.cornerRadius = round2(v.cornerRadius);
    }
    return out;
  });

  const segments: VectorSegment[] = vn.segments.map((s) => {
    const out: VectorSegment = { start: s.start, end: s.end };
    if (s.tangentStart && (s.tangentStart.x !== 0 || s.tangentStart.y !== 0)) {
      out.tangentStart = { x: round2(s.tangentStart.x), y: round2(s.tangentStart.y) };
    }
    if (s.tangentEnd && (s.tangentEnd.x !== 0 || s.tangentEnd.y !== 0)) {
      out.tangentEnd = { x: round2(s.tangentEnd.x), y: round2(s.tangentEnd.y) };
    }
    return out;
  });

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
