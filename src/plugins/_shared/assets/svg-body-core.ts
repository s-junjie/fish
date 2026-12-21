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

export interface IconPathOps {
  parsePathData: (d: string) => unknown;
  serializePathData: (net: never) => string;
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
const CAPS: readonly string[] = ["butt", "round", "square"];
const JOINS: readonly string[] = ["miter", "round", "bevel"];
const ATTR_RE = /([a-zA-Z][a-zA-Z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const PAINT_ATTRS: ReadonlyArray<readonly [keyof Paint, string]> = [
  ["fill", "fill"],
  ["stroke", "stroke"],
  ["fillRule", "fill-rule"],
  ["strokeWidth", "stroke-width"],
  ["strokeLinecap", "stroke-linecap"],
  ["strokeLinejoin", "stroke-linejoin"]
];
const FILLABLE = new Set(["", "none", "currentColor"]);
const STROKEABLE = new Set(["", "none", "currentColor"]);

const num = (v: string | undefined, fallback = 0): number => {
  const n = v === undefined ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

const f = (v: number) => String(Math.round(v * 10000) / 10000);

export function readSvgAttrs(source: string): Record<string, string> {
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

function effective(inherited: Paint[], own: Record<string, string>): Paint {
  const merged: Paint = { ...inherited[inherited.length - 1] };
  for (const [field, attr] of PAINT_ATTRS) {
    const v = own[attr];
    if (v !== undefined) merged[field] = v;
  }
  return merged;
}

export function parseIconBodyWith(body: string, ops: IconPathOps): IconGeometry | null {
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
      if ((tag === "g" || tag === "svg") && !selfClosing) stack.push(effective(stack, readSvgAttrs(raw)));
      continue;
    }
    if (!SHAPE_TAGS.has(tag)) {
      unsupported = true;
      continue;
    }

    const own = readSvgAttrs(raw);
    const paint = effective(stack, own);
    const shape = shapeToD(tag, own);
    if (!shape) {
      unsupported = true;
      continue;
    }
    const parsed = ops.parsePathData(shape);
    const d = parsed ? ops.serializePathData(parsed as never) : shape;
    if (!d) {
      unsupported = true;
      continue;
    }
    parts.push(d);
    styles.push(paint);
    if (!FILLABLE.has(paint.fill ?? "") || !STROKEABLE.has(paint.stroke ?? "")) unsupported = true;
  }

  if (unsupported || parts.length === 0) return null;
  const stroked = styles.some((s) => !!s.stroke && s.stroke !== "none");
  const width = styles.map((s) => s.strokeWidth).find((v) => v !== undefined);
  const cap = styles.map((s) => s.strokeLinecap).find((v) => v !== undefined);
  const join = styles.map((s) => s.strokeLinejoin).find((v) => v !== undefined);
  const rule = styles.map((s) => s.fillRule).find((v) => v === "evenodd" || v === "nonzero");

  return {
    d: parts.join(""),
    mode: stroked ? "stroke" : "fill",
    fillRule: rule,
    strokeWidth: stroked && width !== undefined ? num(width, 2) || 2 : undefined,
    cap: stroked && cap !== undefined && CAPS.includes(cap) ? (cap as IconLineCap) : undefined,
    join: stroked && join !== undefined && JOINS.includes(join) ? (join as IconLineJoin) : undefined
  };
}
