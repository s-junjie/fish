import type {
  HandleMirroring,
  PaintStack,
  VectorNetwork,
  VectorPt,
  VectorRegion,
  VectorSegment,
  VectorVertex,
  VertexStrokeCap,
  VertexStrokeJoin
} from "../../types";
import { normalizeFillStack } from "../paint";
import { normalizeStrokes } from "../stroke";
import type { ElementBranch } from "./shared";
import { asNumber, isPlainObject, pxLength, type NormalizationRepair } from "../shared";
import type { AuthoredNormalizeHooks } from "../authored-hooks";
import {
  computePathBounds,
  normalizePathOrigin,
  parsePathData,
  serializePathData,
  type EditablePath,
  type Pt
} from "../../../geometry/path-data";
import { cleanTangent, makeSegment, round2, scaleVectorNetwork } from "../../../geometry/vector-network";

const FILL_RULES: readonly string[] = ["nonzero", "evenodd"];
const MIRROR_MODES: readonly HandleMirroring[] = ["none", "angle", "all"];
const STROKE_CAPS: readonly VertexStrokeCap[] = ["butt", "round", "square", "arrow-lines", "arrow-triangle"];
const STROKE_JOINS: readonly VertexStrokeJoin[] = ["miter", "round", "bevel"];

type ViewBox = { x: number; y: number; width: number; height: number };

function readViewBox(raw: unknown): ViewBox | undefined {
  const fromNumbers = (values: unknown): ViewBox | undefined => {
    if (!Array.isArray(values) || values.length !== 4) return undefined;
    const [x, y, width, height] = values.map(Number);
    return [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : undefined;
  };
  if (typeof raw === "string") {
    const parts = raw.trim().split(/[\s,]+/);
    return parts.length === 4 ? fromNumbers(parts) : undefined;
  }
  if (Array.isArray(raw)) return fromNumbers(raw);
  if (isPlainObject(raw)) {
    const o = raw as Record<string, unknown>;
    return fromNumbers([o.x, o.y, o.width ?? o.w, o.height ?? o.h]);
  }
  return undefined;
}

function bakeViewBox(d: string, box: ViewBox, width: number, height: number): string | undefined {
  const parsed = parsePathData(d);
  if (!parsed) return undefined;
  const sx = width / box.width;
  const sy = height / box.height;
  const map = (p: Pt): Pt => ({ x: round2((p.x - box.x) * sx), y: round2((p.y - box.y) * sy) });
  const baked: EditablePath = {
    closed: parsed.closed,
    anchors: parsed.anchors.map((a) => ({ ...map(a), ...(a.m ? { m: true as const } : {}) })),
    segments: parsed.segments.map((s) =>
      s.kind === "line" ? s : s.kind === "quad" ? { ...s, c: map(s.c) } : { ...s, ca: map(s.ca), cb: map(s.cb) }
    )
  };
  return serializePathData(baked);
}

function bakeViewBoxNetwork(net: VectorNetwork, box: ViewBox, width: number, height: number): VectorNetwork {
  const shifted: VectorNetwork =
    box.x === 0 && box.y === 0
      ? net
      : { ...net, vertices: net.vertices.map((v) => ({ ...v, x: round2(v.x - box.x), y: round2(v.y - box.y) })) };
  return scaleVectorNetwork(shifted, width / box.width, height / box.height);
}

function readTangent(raw: unknown, path: string, repairs: NormalizationRepair[]): VectorPt | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    repairs.push({ kind: "element", path, message: "segment tangent must be an object; ignored" });
    return undefined;
  }
  const tx = asNumber(raw.x);
  const ty = asNumber(raw.y);
  if (tx === undefined || ty === undefined) {
    repairs.push({ kind: "element", path, message: "segment tangent requires finite x and y; ignored" });
    return undefined;
  }
  return cleanTangent({ x: tx, y: ty });
}

function pickVertexEnum<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  vPath: string,
  field: string,
  repairs: NormalizationRepair[]
): T | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === "string" && (allowed as readonly string[]).includes(raw)) return raw as T;
  repairs.push({ kind: "element", path: `${vPath}/${field}`, message: `unknown vertex ${field} "${String(raw)}" dropped` });
  return undefined;
}

function isClosedSegmentLoop(loop: number[], segments: VectorSegment[]): boolean {
  if (loop.length < 2 || new Set(loop).size !== loop.length) return false;
  const first = segments[loop[0]];
  if (!first) return false;
  for (const initialStart of [first.start, first.end]) {
    let curr = initialStart === first.start ? first.end : first.start;
    let ok = true;
    for (let i = 1; i < loop.length; i++) {
      const seg = segments[loop[i]];
      if (!seg) {
        ok = false;
        break;
      }
      if (seg.start === curr) curr = seg.end;
      else if (seg.end === curr) curr = seg.start;
      else {
        ok = false;
        break;
      }
    }
    if (ok && curr === initialStart) return true;
  }
  return false;
}

export function normalizeVectorNetwork(
  raw: unknown,
  path: string,
  repairs: NormalizationRepair[],
  authoredHooks?: AuthoredNormalizeHooks
): VectorNetwork | undefined {
  if (!isPlainObject(raw)) {
    repairs.push({ kind: "element", path, message: "vector network must be an object; ignored" });
    return undefined;
  }
  if (!Array.isArray(raw.vertices)) {
    repairs.push({ kind: "element", path: `${path}/vertices`, message: "vector network requires a vertices array; ignored" });
    return undefined;
  }

  const vertices: VectorVertex[] = [];
  const vertexMap = new Map<number, number>();
  raw.vertices.forEach((rawV, idx) => {
    const vPath = `${path}/vertices/${idx}`;
    if (!isPlainObject(rawV)) {
      repairs.push({ kind: "element", path: vPath, message: "vertex must be an object; dropped" });
      return;
    }
    const x = asNumber(rawV.x);
    const y = asNumber(rawV.y);
    if (x === undefined || y === undefined) {
      repairs.push({ kind: "element", path: vPath, message: "vertex missing finite x/y; dropped" });
      return;
    }
    const vertex: VectorVertex = { x: round2(x), y: round2(y) };
    const mirror = pickVertexEnum(rawV.mirror, MIRROR_MODES, vPath, "mirror", repairs);
    if (mirror) vertex.mirror = mirror;
    if (rawV.cornerRadius !== undefined) {
      const cr = asNumber(rawV.cornerRadius);
      if (cr !== undefined && cr >= 0) vertex.cornerRadius = round2(cr);
      else repairs.push({ kind: "element", path: `${vPath}/cornerRadius`, message: "vertex cornerRadius must be >= 0; dropped" });
    }
    const strokeCap = pickVertexEnum(rawV.strokeCap, STROKE_CAPS, vPath, "strokeCap", repairs);
    if (strokeCap) vertex.strokeCap = strokeCap;
    const strokeJoin = pickVertexEnum(rawV.strokeJoin, STROKE_JOINS, vPath, "strokeJoin", repairs);
    if (strokeJoin) vertex.strokeJoin = strokeJoin;
    vertexMap.set(idx, vertices.length);
    vertices.push(vertex);
  });

  if (vertices.length === 0) {
    repairs.push({ kind: "element", path: `${path}/vertices`, message: "vector network has no valid vertices; ignored" });
    return undefined;
  }

  const segments: VectorSegment[] = [];
  const segMap = new Map<number, number>();
  if (raw.segments !== undefined && !Array.isArray(raw.segments)) {
    repairs.push({ kind: "element", path: `${path}/segments`, message: "vector network segments must be an array; ignored" });
  } else if (Array.isArray(raw.segments)) {
    raw.segments.forEach((rawS, idx) => {
      const sPath = `${path}/segments/${idx}`;
      if (!isPlainObject(rawS)) {
        repairs.push({ kind: "element", path: sPath, message: "segment must be an object; dropped" });
        return;
      }
      const start = typeof rawS.start === "number" && Number.isInteger(rawS.start) ? vertexMap.get(rawS.start) : undefined;
      const end = typeof rawS.end === "number" && Number.isInteger(rawS.end) ? vertexMap.get(rawS.end) : undefined;
      if (start === undefined || end === undefined) {
        repairs.push({ kind: "element", path: sPath, message: "segment references invalid or out-of-range vertex index; dropped" });
        return;
      }
      if (start === end) {
        repairs.push({ kind: "element", path: sPath, message: "self-loop segment (start === end) dropped" });
        return;
      }
      const tangentStart = readTangent(rawS.tangentStart, `${sPath}/tangentStart`, repairs);
      const tangentEnd = readTangent(rawS.tangentEnd, `${sPath}/tangentEnd`, repairs);
      const vs = vertices[start];
      const ve = vertices[end];
      if (vs.x === ve.x && vs.y === ve.y && !tangentStart && !tangentEnd) {
        repairs.push({ kind: "element", path: sPath, message: "zero-length segment dropped" });
        return;
      }
      segMap.set(idx, segments.length);
      segments.push(makeSegment(start, end, tangentStart, tangentEnd));
    });
  }

  const regions: VectorRegion[] = [];
  if (raw.regions !== undefined) {
    if (!Array.isArray(raw.regions)) {
      repairs.push({ kind: "element", path: `${path}/regions`, message: "vector network regions must be an array; ignored" });
    } else {
      raw.regions.forEach((rawR, rIdx) => {
        const rPath = `${path}/regions/${rIdx}`;
        if (!isPlainObject(rawR)) {
          repairs.push({ kind: "element", path: rPath, message: "region must be an object; dropped" });
          return;
        }
        let windingRule: "nonzero" | "evenodd" = "nonzero";
        const rawRule = rawR.windingRule;
        if (typeof rawRule === "string" && FILL_RULES.includes(rawRule)) {
          windingRule = rawRule as "nonzero" | "evenodd";
        } else if (rawRule !== undefined) {
          repairs.push({ kind: "element", path: `${rPath}/windingRule`, message: `unknown region windingRule "${String(rawRule)}"; defaulted to "nonzero"` });
        }

        const loops: number[][] = [];
        if (Array.isArray(rawR.loops)) {
          rawR.loops.forEach((rawLoop, lIdx) => {
            const lPath = `${rPath}/loops/${lIdx}`;
            if (!Array.isArray(rawLoop)) {
              repairs.push({ kind: "element", path: lPath, message: "region loop must be an array; dropped" });
              return;
            }
            const mapped: number[] = [];
            let hasInvalid = false;
            for (const rawSegIdx of rawLoop) {
              const mappedIdx = typeof rawSegIdx === "number" && Number.isInteger(rawSegIdx) ? segMap.get(rawSegIdx) : undefined;
              if (mappedIdx === undefined) {
                hasInvalid = true;
                break;
              }
              mapped.push(mappedIdx);
            }
            if (hasInvalid || !isClosedSegmentLoop(mapped, segments)) {
              repairs.push({ kind: "element", path: lPath, message: "region loop has invalid segment indices or does not form a closed cycle; dropped" });
              return;
            }
            loops.push(mapped);
          });
        }
        if (loops.length === 0) {
          repairs.push({ kind: "element", path: rPath, message: "region has no valid closed loops; dropped" });
          return;
        }

        let fills: PaintStack | undefined;
        if (rawR.fills !== undefined) {
          fills = normalizeFillStack({ fills: rawR.fills }, rPath, repairs, authoredHooks);
        }

        regions.push({
          windingRule,
          loops,
          ...(fills !== undefined ? { fills } : {})
        });
      });
    }
  }

  return {
    vertices,
    segments,
    ...(regions.length > 0 ? { regions } : {})
  };
}

export const normalizePath: ElementBranch = ({ el, base, path, repairs, box, authoredHooks }) => {
  const rawD =
    (typeof el.d === "string" && el.d.trim()) ||
    (typeof el.pathData === "string" && el.pathData.trim()) ||
    (typeof el.path === "string" && el.path.trim()) ||
    undefined;

  const network =
    el.network !== undefined
      ? normalizeVectorNetwork(el.network, `${path}/network`, repairs, authoredHooks)
      : undefined;

  if (network) {
    base.network = network;
    if (rawD) {
      repairs.push({
        kind: "element",
        path: `${path}/d`,
        severity: "info",
        message: 'path had both "network" and "d"; kept "network" and removed "d"'
      });
    }
  } else if (rawD) {
    base.d = rawD;
  } else {
    base.d = "";
    repairs.push({ kind: "element", path: `${path}/d`, severity: "info", message: 'path had no "d" data; renders nothing' });
  }

  if (el.viewBox !== undefined && (network || (typeof base.d === "string" && base.d))) {
    const box = readViewBox(el.viewBox);
    if (!box || !(box.width > 0) || !(box.height > 0)) {
      repairs.push({
        kind: "element",
        path: `${path}/viewBox`,
        message: `viewBox ${JSON.stringify(el.viewBox)} is not four numbers with a positive size; ignored`
      });
    } else {
      const width = pxLength(el.width) ?? box.width;
      const height = pxLength(el.height) ?? box.height;
      let bakedTarget: "network" | "d" | null = null;
      if (network) {
        base.network = bakeViewBoxNetwork(network, box, width, height);
        bakedTarget = "network";
      } else {
        const baked = bakeViewBox(base.d as string, box, width, height);
        if (baked) {
          base.d = baked;
          bakedTarget = "d";
        }
      }
      if (bakedTarget) {
        base.width = round2(width);
        base.height = round2(height);
        repairs.push({
          kind: "element",
          path: `${path}/viewBox`,
          severity: "info",
          message: `viewBox ${JSON.stringify(el.viewBox)} baked into "${bakedTarget}" at ${round2(width)}×${round2(height)}`
        });
      }
    }
  }

  if (
    !network &&
    el.viewBox === undefined &&
    typeof base.d === "string" &&
    base.d &&
    (base.width === undefined || base.width === 0) &&
    (base.height === undefined || base.height === 0)
  ) {
    const parsed = parsePathData(base.d);
    if (parsed && parsed.anchors.length > 0) {
      const bounds = computePathBounds(parsed);
      if (bounds.maxX > bounds.minX || bounds.maxY > bounds.minY) {
        const { normalized, offsetX, offsetY, width, height } = normalizePathOrigin(parsed);
        base.d = serializePathData(normalized);
        base.x = round2((asNumber(base.x) ?? 0) + offsetX);
        base.y = round2((asNumber(base.y) ?? 0) + offsetY);
        base.width = width;
        base.height = height;
        repairs.push({
          kind: "element",
          path,
          severity: "info",
          message: `path bounds inferred from "d" as (${base.x}, ${base.y}, ${width}×${height})`
        });
      }
    }
  }

  const fills = normalizeFillStack(el, path, repairs, authoredHooks, box);
  if (fills !== undefined) base.fills = fills;

  const strokes = normalizeStrokes(el, path, repairs);
  if (strokes) base.strokes = strokes;

  const fillRuleRaw = el.fillRule ?? el["fill-rule"];
  if (typeof fillRuleRaw === "string" && FILL_RULES.includes(fillRuleRaw)) {
    base.fillRule = fillRuleRaw as "nonzero" | "evenodd";
  } else if (fillRuleRaw !== undefined && fillRuleRaw !== "nonzero") {
    repairs.push({
      kind: "element",
      path: `${path}/fill-rule`,
      message: `unknown fill rule "${fillRuleRaw}" dropped (expected one of: ${FILL_RULES.join(", ")})`
    });
  }
};
