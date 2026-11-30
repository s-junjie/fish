import { parsePathData, serializePathData } from "../../../core/geometry/path-data";


export type IconMode = "stroke" | "fill";

export type IconLineCap = "butt" | "round" | "square";
export type IconLineJoin = "miter" | "round" | "bevel";

export interface IconGeometry {
  d: string;
  mode: IconMode;
  fillRule?: "nonzero" | "evenodd";
  strokeWidth?: number;
  cap?: IconLineCap;
  join?: IconLineJoin;
}

interface Paint {
  fill?: string;
  stroke?: string;
  fillRule?: string;
  strokeWidth?: string;
  strokeLinecap?: string;
  strokeLinejoin?: string;
}

const STRUCTURAL = new Set(["g", "svg", "defs", "title", "desc", "metadata", "style"]);

const SHAPE_TAGS = new Set(["path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]);

const num = (v: string | undefined, fallback = 0): number => {
  const n = v === undefined ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

const f = (v: number) => String(Math.round(v * 10000) / 10000);

const CAPS: readonly string[] = ["butt", "round", "square"];
const JOINS: readonly string[] = ["miter", "round", "bevel"];

interface OpenTag {
  tag: string;
  attrs: Record<string, string>;
  selfClosing: boolean;
}

const ATTR_RE = /([a-zA-Z][a-zA-Z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function readAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(source))) attrs[m[1]] = m[2] ?? m[3] ?? "";
  return attrs;
}

function shapeToD(tag: string, a: Record<string, string>): string | null {
  switch (tag) {
    case "path":
      return a.d ?? null;
    case "line":
      return `M${f(num(a.x1))} ${f(num(a.y1))}L${f(num(a.x2))} ${f(num(a.y2))}`;
    case "circle":
    case "ellipse": {
      const rx = tag === "circle" ? num(a.r) : num(a.rx);
      const ry = tag === "circle" ? num(a.r) : num(a.ry);
      const cx = num(a.cx);
      const cy = num(a.cy);
      if (rx <= 0 || ry <= 0) return null;
      return `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 1 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 1 ${f(cx - rx)} ${f(cy)}`;
    }
    case "rect": {
      const x = num(a.x);
      const y = num(a.y);
      const w = num(a.width);
      const h = num(a.height);
      if (w <= 0 || h <= 0) return null;
      const r = Math.min(num(a.rx ?? a.ry), w / 2, h / 2);
      if (r <= 0) return `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`;
      return (
        `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)}` +
        `V${f(y + h - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)}` +
        `H${f(x + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)}` +
        `V${f(y + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}Z`
      );
    }
    case "polyline":
    case "polygon": {
      const coords = (a.points ?? "").trim().split(/[\s,]+/).map(Number);
      if (coords.length < 4 || coords.some((v) => !Number.isFinite(v))) return null;
      let d = `M${f(coords[0])} ${f(coords[1])}`;
      for (let k = 2; k + 1 < coords.length; k += 2) d += `L${f(coords[k])} ${f(coords[k + 1])}`;
      return tag === "polygon" ? `${d}Z` : d;
    }
    default:
      return null;
  }
}

const PAINT_ATTRS: ReadonlyArray<readonly [keyof Paint, string]> = [
  ["fill", "fill"],
  ["stroke", "stroke"],
  ["fillRule", "fill-rule"],
  ["strokeWidth", "stroke-width"],
  ["strokeLinecap", "stroke-linecap"],
  ["strokeLinejoin", "stroke-linejoin"]
];

function effective(inherited: Paint[], own: Record<string, string>): Paint {
  const merged: Paint = { ...inherited[inherited.length - 1] };
  for (const [field, attr] of PAINT_ATTRS) {
    const v = own[attr];
    if (v !== undefined) merged[field] = v;
  }
  return merged;
}

const FILLABLE = new Set(["", "none", "currentColor"]);
const STROKEABLE = new Set(["", "none", "currentColor"]);

export function parseIconBody(body: string): IconGeometry | null {
  if (!body || !body.includes("<")) return null;

  const stack: Paint[] = [{}];
  const parts: string[] = [];
  const styles: Paint[] = [];
  let unsupported = false;
  let i = 0;

  while (i < body.length) {
    const lt = body.indexOf("<", i);
    if (lt < 0) break;
    const gt = body.indexOf(">", lt);
    if (gt < 0) break;
    const raw = body.slice(lt + 1, gt);
    i = gt + 1;

    if (raw.startsWith("/")) {
      const close = raw.slice(1).trim().toLowerCase();
      if (STRUCTURAL.has(close) && stack.length > 1) stack.pop();
      continue;
    }
    if (raw.startsWith("!") || raw.startsWith("?")) continue;

    const selfClosing = raw.endsWith("/");
    const name = /^[a-zA-Z][a-zA-Z0-9]*/.exec(raw)?.[0] ?? "";
    if (!name) continue;
    const tag = name.toLowerCase();

    if (STRUCTURAL.has(tag)) {
      if ((tag === "g" || tag === "svg") && !selfClosing) {
        stack.push(effective(stack, readAttrs(raw)));
      }
      continue;
    }
    if (!SHAPE_TAGS.has(tag)) {
      unsupported = true;
      continue;
    }

    const own = readAttrs(raw);
    const paint = effective(stack, own);
    const shape = shapeToD(tag, own);
    if (!shape) {
      unsupported = true;
      continue;
    }
    const parsed = parsePathData(shape);
    const d = parsed ? serializePathData(parsed) : shape;
    if (!d) {
      unsupported = true;
      continue;
    }
    parts.push(d);
    styles.push(paint);

    if (!FILLABLE.has(paint.fill ?? "") || !STROKEABLE.has(paint.stroke ?? "")) unsupported = true;
  }

  if (unsupported || parts.length === 0) return null;

  const d = parts.join("");

  const stroked = styles.some((s) => !!s.stroke && s.stroke !== "none");
  const width = styles.map((s) => s.strokeWidth).find((v) => v !== undefined);
  const cap = styles.map((s) => s.strokeLinecap).find((v) => v !== undefined);
  const join = styles.map((s) => s.strokeLinejoin).find((v) => v !== undefined);
  const rule = styles.map((s) => s.fillRule).find((v) => v === "evenodd" || v === "nonzero");

  return {
    d,
    mode: stroked ? "stroke" : "fill",
    fillRule: rule,
    strokeWidth: stroked && width !== undefined ? num(width, 2) || 2 : undefined,
    cap: stroked && cap !== undefined && CAPS.includes(cap) ? (cap as IconLineCap) : undefined,
    join: stroked && join !== undefined && JOINS.includes(join) ? (join as IconLineJoin) : undefined
  };
}

export interface ParsedSvgIcon extends IconGeometry {
  width: number;
  height: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function scaleSvgPathData(
  d: string,
  from: { x: number; y: number; width: number; height: number },
  toWidth: number,
  toHeight: number
): string | null {
  const parsed = parsePathData(d);
  if (!parsed || !(from.width > 0) || !(from.height > 0)) return null;
  const sx = toWidth / from.width;
  const sy = toHeight / from.height;
  const map = (p: { x: number; y: number }) => ({
    x: round2((p.x - from.x) * sx),
    y: round2((p.y - from.y) * sy)
  });
  return serializePathData({
    closed: parsed.closed,
    anchors: parsed.anchors.map((a) => ({ ...map(a), ...(a.m ? { m: true as const } : {}) })),
    segments: parsed.segments.map((s) =>
      s.kind === "line" ? s : s.kind === "quad" ? { ...s, c: map(s.c) } : { ...s, ca: map(s.ca), cb: map(s.cb) }
    )
  });
}

export function parseSvgIconDocument(
  svgMarkup: string,
  opts: { size?: number; strokeWidth?: number } = {}
): ParsedSvgIcon | null {
  const geom = parseIconBody(svgMarkup);
  if (!geom) return null;

  const svgTagMatch = /<svg\b([^>]*)>/i.exec(svgMarkup);
  const svgAttrs = svgTagMatch ? readAttrs(svgTagMatch[1]) : {};
  const vbParts = (svgAttrs.viewBox ?? "").trim().split(/[\s,]+/).map(Number);
  const hasVb = vbParts.length === 4 && vbParts.every(Number.isFinite) && vbParts[2] > 0 && vbParts[3] > 0;
  const vb = hasVb
    ? { x: vbParts[0], y: vbParts[1], width: vbParts[2], height: vbParts[3] }
    : {
        x: 0,
        y: 0,
        width: num(svgAttrs.width, 24) || 24,
        height: num(svgAttrs.height, 24) || 24
      };

  const targetW = opts.size && opts.size > 0 ? round2(opts.size) : round2(vb.width);
  const targetH =
    opts.size && opts.size > 0 ? round2((opts.size * vb.height) / vb.width) : round2(vb.height);
  const needsBake = vb.x !== 0 || vb.y !== 0 || Math.abs(targetW - vb.width) > 1e-6 || Math.abs(targetH - vb.height) > 1e-6;
  const d = needsBake ? scaleSvgPathData(geom.d, vb, targetW, targetH) : geom.d;
  if (!d) return null;

  const baseStroke = geom.strokeWidth ?? 2;
  const scaledStroke =
    geom.mode === "stroke"
      ? opts.strokeWidth && opts.strokeWidth > 0
        ? round2(opts.strokeWidth)
        : round2(baseStroke * (targetW / vb.width))
      : undefined;

  return {
    ...geom,
    d,
    width: targetW,
    height: targetH,
    strokeWidth: scaledStroke
  };
}
