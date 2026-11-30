import { normalizeFillStack } from "../paint";
import { normalizeStrokes } from "../stroke";
import type { ElementBranch } from "./shared";
import { isPlainObject, pxLength } from "../shared";
import { parsePathData, serializePathData, type EditablePath, type Pt } from "../../../geometry/path-data";

const FILL_RULES: readonly string[] = ["nonzero", "evenodd"];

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

const round2 = (n: number): number => Math.round(n * 100) / 100;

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

export const normalizePath: ElementBranch = ({ el, base, path, repairs, authoredHooks }) => {
  const d =
    (typeof el.d === "string" && el.d.trim()) ||
    (typeof el.pathData === "string" && el.pathData.trim()) ||
    (typeof el.path === "string" && el.path.trim()) ||
    undefined;
  if (d) {
    base.d = d;
  } else {
    base.d = "";
    repairs.push({ kind: "element", path: `${path}/d`, severity: "info", message: 'path had no "d" data; renders nothing' });
  }

  if (typeof base.d === "string" && base.d && el.viewBox !== undefined) {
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
      const baked = bakeViewBox(base.d, box, width, height);
      if (baked) {
        base.d = baked;
        base.width = round2(width);
        base.height = round2(height);
        repairs.push({
          kind: "element",
          path: `${path}/viewBox`,
          severity: "info",
          message: `viewBox ${JSON.stringify(el.viewBox)} baked into "d" at ${round2(width)}×${round2(height)}`
        });
      }
    }
  }

  const fills = normalizeFillStack(el, path, repairs, authoredHooks);
  if (fills && fills.length > 0) base.fills = fills;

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
