import type {
  DesignElement,
  FrameElement,
  GradientStop,
  Paint,
  PaintStack,
  Stroke,
  TextStyle
} from "../../../core/dsl/types";
import type { EditablePath, Pt } from "../../../core/geometry/path-data";
import {
  createId,
  normalizePathOrigin,
  parsePathData,
  serializePathData
} from "../../_host";
import { readSvgAttrs } from "../assets/svg-body-core";
import { parseCssColor } from "./css-values";
import { assembleSvgChildren } from "./html-svg";
import { formatHexAlpha } from "./svg-paint";

interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

interface ParsedStyle {
  fill?: string;
  fillOpacity?: number;
  fillRule?: "nonzero" | "evenodd";
  stroke?: string;
  strokeWidth?: number;
  strokeOpacity?: number;
  strokeLinecap?: "butt" | "round" | "square";
  strokeLinejoin?: "miter" | "round" | "bevel";
  strokeDasharray?: number[];
  opacity: number;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  textAnchor?: "start" | "middle" | "end";
  hidden?: boolean;
  groupName?: string;
}

interface SvgGradientDef {
  kind: "linear" | "radial";
  angle?: number;
  stops: GradientStop[];
}

interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const IDENTITY: Matrix2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const SHAPE_TAGS = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const SKIP_SUBTREE_TAGS = new Set([
  "defs",
  "clippath",
  "mask",
  "symbol",
  "style",
  "title",
  "desc",
  "metadata",
  "filter",
  "pattern"
]);

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

function mulMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f
  };
}

function matrixScale(m: Matrix2D): number {
  const det = Math.abs(m.a * m.d - m.b * m.c);
  return det > 1e-9 ? Math.sqrt(det) : 1;
}

function parseTransformAttr(raw: string | undefined): Matrix2D {
  if (!raw || !raw.trim()) return IDENTITY;
  let current = IDENTITY;
  const re = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw))) {
    const fn = match[1].toLowerCase();
    const nums = match[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
      .filter((n) => Number.isFinite(n));
    let next: Matrix2D | null = null;
    if (fn === "translate" && nums.length >= 1) {
      next = { a: 1, b: 0, c: 0, d: 1, e: nums[0], f: nums[1] ?? 0 };
    } else if (fn === "scale" && nums.length >= 1) {
      next = { a: nums[0], b: 0, c: 0, d: nums[1] ?? nums[0], e: 0, f: 0 };
    } else if (fn === "rotate" && nums.length >= 1) {
      const rad = (nums[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rot: Matrix2D = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
      if (nums.length >= 3) {
        const cx = nums[1];
        const cy = nums[2];
        next = mulMatrix(
          mulMatrix({ a: 1, b: 0, c: 0, d: 1, e: cx, f: cy }, rot),
          { a: 1, b: 0, c: 0, d: 1, e: -cx, f: -cy }
        );
      } else {
        next = rot;
      }
    } else if (fn === "skewx" && nums.length >= 1) {
      next = { a: 1, b: 0, c: Math.tan((nums[0] * Math.PI) / 180), d: 1, e: 0, f: 0 };
    } else if (fn === "skewy" && nums.length >= 1) {
      next = { a: 1, b: Math.tan((nums[0] * Math.PI) / 180), c: 0, d: 1, e: 0, f: 0 };
    } else if (fn === "matrix" && nums.length >= 6) {
      next = { a: nums[0], b: nums[1], c: nums[2], d: nums[3], e: nums[4], f: nums[5] };
    }
    if (next) current = mulMatrix(current, next);
  }
  return current;
}

function parseLengthAttr(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith("%")) return undefined;
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function parseViewBox(raw: string | undefined): ViewBox | undefined {
  if (!raw) return undefined;
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return undefined;
  if (parts[2] <= 0 || parts[3] <= 0) return undefined;
  return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
}

export function isStandaloneSvgMarkup(raw: string): boolean {
  const cleaned = raw
    .replace(/^\uFEFF/, "")
    .replace(/^\s*(?:<\?xml[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<!--[\s\S]*?-->)\s*/gi, "")
    .trim();
  return /^<svg[\s>]/i.test(cleaned) && /<\/svg>\s*$/i.test(cleaned);
}

function extractSvgSnippet(raw: string): string | null {
  const start = raw.search(/<svg[\s>]/i);
  if (start < 0) return null;
  const end = raw.toLowerCase().lastIndexOf("</svg>");
  if (end < start) return null;
  return raw.slice(start, end + 6);
}

function parseInlineStyle(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const decl of raw.split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const key = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (key && val) out[key] = val;
  }
  return out;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function resolveSvgDimensions(
  rootAttrs: Record<string, string>,
  reqWidth: number | undefined,
  reqHeight: number | undefined
): { width: number; height: number; viewBox: ViewBox } {
  const vb = parseViewBox(rootAttrs.viewBox ?? rootAttrs.viewbox);
  const attrW = parseLengthAttr(rootAttrs.width);
  const attrH = parseLengthAttr(rootAttrs.height);
  const naturalW = attrW ?? vb?.width ?? 100;
  const naturalH = attrH ?? vb?.height ?? 100;
  const ratio = naturalW > 0 && naturalH > 0 ? naturalW / naturalH : 1;

  let width = naturalW;
  let height = naturalH;
  if (reqWidth !== undefined && reqHeight !== undefined) {
    width = reqWidth;
    height = reqHeight;
  } else if (reqWidth !== undefined) {
    width = reqWidth;
    height = Math.max(1, r2(reqWidth / ratio));
  } else if (reqHeight !== undefined) {
    height = reqHeight;
    width = Math.max(1, r2(reqHeight * ratio));
  }

  return {
    width: Math.max(1, r2(width)),
    height: Math.max(1, r2(height)),
    viewBox: vb ?? { x: 0, y: 0, width: naturalW, height: naturalH }
  };
}

function parseGradients(svg: string): Map<string, SvgGradientDef> {
  const map = new Map<string, SvgGradientDef>();
  const re = /<(linearGradient|radialGradient)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(svg))) {
    const kind = match[1].toLowerCase() === "radialgradient" ? "radial" : "linear";
    const attrs = readSvgAttrs(match[2]);
    const id = attrs.id?.trim();
    if (!id) continue;
    const stops: GradientStop[] = [];
    const stopRe = /<stop\b([^>]*)\/?>/gi;
    let stopMatch: RegExpExecArray | null;
    while ((stopMatch = stopRe.exec(match[3]))) {
      const sa = readSvgAttrs(stopMatch[1]);
      const inline = parseInlineStyle(sa.style);
      const rawOffset = sa.offset ?? inline.offset ?? "0";
      const pos = rawOffset.endsWith("%")
        ? Number.parseFloat(rawOffset) / 100
        : Number.parseFloat(rawOffset);
      const rawColor = sa["stop-color"] ?? inline["stop-color"] ?? "#000000";
      const parsedColor = parseCssColor(rawColor);
      if (!parsedColor) continue;
      const rawOp = sa["stop-opacity"] ?? inline["stop-opacity"];
      const stopOp = rawOp !== undefined ? Number.parseFloat(rawOp) : undefined;
      const alpha =
        (parsedColor.opacity ?? 1) * (stopOp !== undefined && Number.isFinite(stopOp) ? Math.max(0, Math.min(1, stopOp)) : 1);
      stops.push({
        color: formatHexAlpha(parsedColor.color, alpha),
        offset: Math.max(0, Math.min(1, Number.isFinite(pos) ? pos : 0))
      });
    }
    if (stops.length < 2) continue;
    let angle = 90;
    if (kind === "linear") {
      const readPct = (v: string | undefined, def: number): number => {
        if (!v) return def;
        const n = Number.parseFloat(v);
        if (!Number.isFinite(n)) return def;
        return v.trim().endsWith("%") ? n / 100 : n;
      };
      const x1 = readPct(attrs.x1, 0);
      const y1 = readPct(attrs.y1, 0);
      const x2 = readPct(attrs.x2, 1);
      const y2 = readPct(attrs.y2, 0);
      const dx = x2 - x1;
      const dy = y2 - y1;
      if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) {
        angle = Math.round((((Math.atan2(dy, dx) * 180) / Math.PI + 90) % 360 + 360) % 360);
      }
    }
    map.set(id, { kind, angle, stops });
  }
  return map;
}

function resolvePurePaint(
  raw: string | undefined,
  extraOpacity: number | undefined,
  gradients: Map<string, SvgGradientDef>
): Paint | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "none" || trimmed === "transparent") return null;
  const urlMatch = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)$/i.exec(trimmed);
  if (urlMatch) {
    const grad = gradients.get(urlMatch[1]);
    if (!grad || grad.stops.length < 2) return null;
    const first = grad.stops[0];
    const last = grad.stops[grad.stops.length - 1];
    const op = extraOpacity !== undefined && extraOpacity < 1 ? r3(extraOpacity) : undefined;
    if (grad.kind === "radial") {
      return {
        type: "radial-gradient",
        from: first.color,
        to: last.color,
        stops: grad.stops,
        ...(op !== undefined ? { opacity: op } : {})
      };
    }
    return {
      type: "linear-gradient",
      from: first.color,
      to: last.color,
      angle: grad.angle ?? 90,
      stops: grad.stops,
      ...(op !== undefined ? { opacity: op } : {})
    };
  }
  const colorStr = trimmed.toLowerCase() === "currentcolor" ? "#000000" : trimmed;
  const parsed = parseCssColor(colorStr);
  if (!parsed) return null;
  const combined = (parsed.opacity ?? 1) * (extraOpacity ?? 1);
  return {
    type: "solid",
    color: parsed.color,
    ...(combined < 1 ? { opacity: r3(Math.max(0, combined)) } : {})
  };
}

function mergeStyle(parent: ParsedStyle, attrs: Record<string, string>): ParsedStyle {
  const inline = parseInlineStyle(attrs.style);
  const read = (key: string): string | undefined => inline[key] ?? attrs[key];
  const next: ParsedStyle = { ...parent };

  const display = read("display");
  const visibility = read("visibility");
  if (display === "none" || visibility === "hidden") next.hidden = true;

  const fill = read("fill");
  if (fill !== undefined) next.fill = fill;
  const fillOpacity = read("fill-opacity");
  if (fillOpacity !== undefined) {
    const n = Number.parseFloat(fillOpacity);
    if (Number.isFinite(n)) next.fillOpacity = Math.max(0, Math.min(1, n));
  }
  const fillRule = read("fill-rule");
  if (fillRule === "evenodd" || fillRule === "nonzero") next.fillRule = fillRule;

  const stroke = read("stroke");
  if (stroke !== undefined) next.stroke = stroke;
  const strokeWidth = read("stroke-width");
  if (strokeWidth !== undefined) {
    const n = Number.parseFloat(strokeWidth);
    if (Number.isFinite(n) && n >= 0) next.strokeWidth = n;
  }
  const strokeOpacity = read("stroke-opacity");
  if (strokeOpacity !== undefined) {
    const n = Number.parseFloat(strokeOpacity);
    if (Number.isFinite(n)) next.strokeOpacity = Math.max(0, Math.min(1, n));
  }
  const cap = read("stroke-linecap");
  if (cap === "butt" || cap === "round" || cap === "square") next.strokeLinecap = cap;
  const join = read("stroke-linejoin");
  if (join === "miter" || join === "round" || join === "bevel") next.strokeLinejoin = join;
  const dash = read("stroke-dasharray");
  if (dash !== undefined) {
    if (dash === "none") {
      next.strokeDasharray = undefined;
    } else {
      const nums = dash
        .split(/[\s,]+/)
        .map(Number.parseFloat)
        .filter((n) => Number.isFinite(n) && n >= 0);
      next.strokeDasharray = nums.length > 0 ? nums : undefined;
    }
  }

  const opacity = read("opacity");
  if (opacity !== undefined) {
    const n = Number.parseFloat(opacity);
    if (Number.isFinite(n)) next.opacity = r3(Math.max(0, Math.min(1, parent.opacity * n)));
  }

  const fontFamily = read("font-family");
  if (fontFamily) next.fontFamily = fontFamily.replace(/^['"]|['"]$/g, "");
  const fontSize = read("font-size");
  if (fontSize) {
    const n = Number.parseFloat(fontSize);
    if (Number.isFinite(n) && n > 0) next.fontSize = n;
  }
  const fontWeight = read("font-weight");
  if (fontWeight) {
    if (fontWeight === "bold") next.fontWeight = 700;
    else if (fontWeight === "normal") next.fontWeight = 400;
    else {
      const n = Number.parseInt(fontWeight, 10);
      if (Number.isFinite(n) && n > 0) next.fontWeight = n;
    }
  }
  const fontStyle = read("font-style");
  if (fontStyle === "italic" || fontStyle === "oblique") next.fontStyle = "italic";
  const anchor = read("text-anchor");
  if (anchor === "start" || anchor === "middle" || anchor === "end") next.textAnchor = anchor;

  if (attrs.id && attrs.id.trim()) next.groupName = attrs.id.trim();
  return next;
}

function pureShapeToD(tag: string, a: Record<string, string>): string | null {
  const num = (v: string | undefined, fallback = 0): number => {
    const n = v === undefined ? NaN : Number.parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  };
  switch (tag) {
    case "path":
      return a.d?.trim() || null;
    case "rect": {
      const x = num(a.x);
      const y = num(a.y);
      const w = num(a.width);
      const h = num(a.height);
      if (w <= 0 || h <= 0) return null;
      const rx = Math.min(num(a.rx ?? a.ry), w / 2);
      const ry = Math.min(num(a.ry ?? a.rx), h / 2);
      if (rx <= 0 || ry <= 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return (
        `M${x + rx} ${y}` +
        `H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}` +
        `V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}` +
        `H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}` +
        `V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
      );
    }
    case "circle": {
      const r = num(a.r);
      if (r <= 0) return null;
      const cx = num(a.cx);
      const cy = num(a.cy);
      return `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z`;
    }
    case "ellipse": {
      const rx = num(a.rx);
      const ry = num(a.ry);
      if (rx <= 0 || ry <= 0) return null;
      const cx = num(a.cx);
      const cy = num(a.cy);
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case "line": {
      const x1 = num(a.x1);
      const y1 = num(a.y1);
      const x2 = num(a.x2);
      const y2 = num(a.y2);
      if (Math.abs(x1 - x2) < 1e-9 && Math.abs(y1 - y2) < 1e-9) return null;
      return `M${x1} ${y1}L${x2} ${y2}`;
    }
    case "polyline":
    case "polygon": {
      const coords = (a.points ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (coords.length < 4 || coords.length % 2 !== 0 || coords.some((n) => !Number.isFinite(n))) return null;
      let d = `M${coords[0]} ${coords[1]}`;
      for (let i = 2; i + 1 < coords.length; i += 2) d += `L${coords[i]} ${coords[i + 1]}`;
      return tag === "polygon" ? `${d}Z` : d;
    }
    default:
      return null;
  }
}

function transformEditablePath(path: EditablePath, m: Matrix2D): EditablePath {
  const apply = (p: Pt & { m?: true }): Pt & { m?: true } => {
    const next: Pt & { m?: true } = { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
    if (p.m) next.m = true;
    return next;
  };
  return {
    closed: path.closed,
    anchors: path.anchors.map(apply),
    segments: path.segments.map((s) => {
      if (s.kind === "line") return s;
      if (s.kind === "quad") return { ...s, c: apply(s.c) };
      return { ...s, ca: apply(s.ca), cb: apply(s.cb) };
    })
  };
}

function parseSvgPureJs(
  snippet: string,
  width: number,
  height: number,
  viewBox: ViewBox,
  svgName: string,
  warnings: string[]
): DesignElement[] {
  const gradients = parseGradients(snippet);
  const sx = width / viewBox.width;
  const sy = height / viewBox.height;
  const rootMatrix: Matrix2D = { a: sx, b: 0, c: 0, d: sy, e: -viewBox.x * sx, f: -viewBox.y * sy };

  const styleStack: ParsedStyle[] = [{ fill: "#000000", opacity: 1 }];
  const matrixStack: Matrix2D[] = [rootMatrix];
  const tagStack: string[] = [];
  const children: DesignElement[] = [];

  let skipDepth = 0;
  let i = 0;

  while (i < snippet.length) {
    const lt = snippet.indexOf("<", i);
    if (lt < 0) break;
    if (snippet.startsWith("<!--", lt)) {
      const endComment = snippet.indexOf("-->", lt + 4);
      i = endComment < 0 ? snippet.length : endComment + 3;
      continue;
    }
    const gt = snippet.indexOf(">", lt);
    if (gt < 0) break;
    const raw = snippet.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!raw || raw.startsWith("!") || raw.startsWith("?")) continue;

    if (raw.startsWith("/")) {
      const closeTag = raw.slice(1).trim().toLowerCase();
      if (skipDepth > 0) {
        if (SKIP_SUBTREE_TAGS.has(closeTag)) skipDepth -= 1;
        continue;
      }
      if (tagStack.length > 0 && tagStack[tagStack.length - 1] === closeTag) {
        tagStack.pop();
        if (styleStack.length > 1) styleStack.pop();
        if (matrixStack.length > 1) matrixStack.pop();
      }
      continue;
    }

    const selfClosing = raw.endsWith("/");
    const tagMatch = /^([a-zA-Z][a-zA-Z0-9:_-]*)/.exec(raw);
    if (!tagMatch) continue;
    const tag = tagMatch[1].toLowerCase();

    if (skipDepth > 0) {
      if (!selfClosing && SKIP_SUBTREE_TAGS.has(tag)) skipDepth += 1;
      continue;
    }
    if (SKIP_SUBTREE_TAGS.has(tag)) {
      if (!selfClosing) skipDepth += 1;
      continue;
    }

    const attrs = readSvgAttrs(raw);
    const mergedStyle = mergeStyle(styleStack[styleStack.length - 1], attrs);
    const localTransform = parseTransformAttr(attrs.transform);
    const combinedMatrix = mulMatrix(matrixStack[matrixStack.length - 1], localTransform);

    if (tag === "svg" || tag === "g" || tag === "a") {
      if (!selfClosing) {
        tagStack.push(tag);
        styleStack.push(mergedStyle);
        matrixStack.push(combinedMatrix);
      }
      continue;
    }

    if (tag === "text") {
      const closeIdx = selfClosing ? gt : snippet.toLowerCase().indexOf("</text>", i);
      const inner = closeIdx > i ? snippet.slice(i, closeIdx) : "";
      if (closeIdx > i) i = closeIdx + 7;
      if (mergedStyle.hidden) continue;
      const content = decodeXmlEntities(inner.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
      if (!content) continue;
      const scale = matrixScale(combinedMatrix);
      const fontSize = r2(Math.max(1, (mergedStyle.fontSize ?? 16) * scale));
      const tx = Number.parseFloat(attrs.x ?? "0") || 0;
      const ty = Number.parseFloat(attrs.y ?? "0") || 0;
      const pxPos = combinedMatrix.a * tx + combinedMatrix.c * ty + combinedMatrix.e;
      const pyPos = combinedMatrix.b * tx + combinedMatrix.d * ty + combinedMatrix.f;
      const fillPaint = resolvePurePaint(mergedStyle.fill ?? "#000000", mergedStyle.fillOpacity, gradients);
      const color = fillPaint && fillPaint.type === "solid" ? fillPaint.color : "#000000";
      const align: TextStyle["align"] =
        mergedStyle.textAnchor === "middle" ? "center" : mergedStyle.textAnchor === "end" ? "right" : "left";
      const estWidth = Math.max(fontSize, r2(content.length * fontSize * 0.6));
      const estHeight = r2(fontSize * 1.25);
      const boxX = align === "center" ? r2(pxPos - estWidth / 2) : align === "right" ? r2(pxPos - estWidth) : r2(pxPos);
      const boxY = r2(pyPos - fontSize * 0.85);
      const layerName = attrs.id?.trim() || content.slice(0, 24) || `${svgName} / text`;
      children.push({
        id: createId("text"),
        type: "text",
        name: layerName,
        x: boxX,
        y: boxY,
        width: estWidth,
        height: estHeight,
        content,
        style: {
          fontFamily: mergedStyle.fontFamily ?? "Inter, sans-serif",
          fontSize,
          ...(mergedStyle.fontWeight && mergedStyle.fontWeight !== 400 ? { fontWeight: mergedStyle.fontWeight } : {}),
          ...(mergedStyle.fontStyle === "italic" ? { fontStyle: "italic" } : {}),
          align,
          verticalAlign: "top",
          color
        },
        fills: fillPaint ? [fillPaint] : [{ type: "solid", color }],
        ...(mergedStyle.opacity < 1 ? { opacity: mergedStyle.opacity } : {})
      } as DesignElement);
      continue;
    }

    if (!SHAPE_TAGS.has(tag)) {
      if (tag === "use" || tag === "image" || tag === "foreignobject") {
        warnings.push(`Skipped <${tag}> in headless SVG parser`);
      }
      if (!selfClosing) {
        tagStack.push(tag);
        styleStack.push(mergedStyle);
        matrixStack.push(combinedMatrix);
      }
      continue;
    }

    if (mergedStyle.hidden) continue;
    const rawD = pureShapeToD(tag, attrs);
    if (!rawD) continue;
    const parsed = parsePathData(rawD);
    if (!parsed) {
      warnings.push(`Unparsable <${tag}> path data`);
      continue;
    }
    const transformed = transformEditablePath(parsed, combinedMatrix);
    const { normalized, offsetX, offsetY, width: pw, height: ph } = normalizePathOrigin(transformed);
    const d = serializePathData(normalized);
    if (!d) continue;

    const fillPaint = resolvePurePaint(mergedStyle.fill, mergedStyle.fillOpacity, gradients);
    const fills: PaintStack | undefined = fillPaint ? [fillPaint] : undefined;
    const strokePaint = resolvePurePaint(mergedStyle.stroke, mergedStyle.strokeOpacity, gradients);
    const scale = matrixScale(combinedMatrix);
    const sw = (mergedStyle.strokeWidth ?? (strokePaint ? 1 : 0)) * scale;
    let stroke: Stroke | undefined;
    if (strokePaint && sw > 0) {
      const strokeColor =
        strokePaint.type === "solid"
          ? strokePaint.color
          : strokePaint.type === "linear-gradient" || strokePaint.type === "radial-gradient"
            ? strokePaint.from
            : "#000000";
      stroke = {
        color: strokeColor,
        width: r2(sw),
        align: "center",
        style: "solid",
        ...(strokePaint.type !== "solid" ? { paint: strokePaint } : {}),
        ...(mergedStyle.strokeLinecap && mergedStyle.strokeLinecap !== "butt" ? { cap: mergedStyle.strokeLinecap } : {}),
        ...(mergedStyle.strokeLinejoin && mergedStyle.strokeLinejoin !== "miter" ? { join: mergedStyle.strokeLinejoin } : {}),
        ...(mergedStyle.strokeDasharray && mergedStyle.strokeDasharray.length > 0
          ? { dashArray: mergedStyle.strokeDasharray.map((n) => r2(n * scale)) }
          : {}),
        ...(strokePaint.opacity !== undefined && strokePaint.opacity < 1 ? { opacity: strokePaint.opacity } : {})
      };
    }

    if (!fills && !stroke) continue;
    const layerName = attrs.id?.trim() || (mergedStyle.groupName ? `${mergedStyle.groupName} / ${tag}` : `${svgName} / ${tag}`);
    children.push({
      id: createId("path"),
      type: "path",
      name: layerName,
      x: r2(offsetX),
      y: r2(offsetY),
      width: r2(pw),
      height: r2(ph),
      d,
      ...(fills ? { fills } : {}),
      ...(stroke ? { strokes: [stroke] } : {}),
      ...(mergedStyle.fillRule === "evenodd" ? { fillRule: "evenodd" } : {}),
      ...(mergedStyle.opacity < 1 ? { opacity: mergedStyle.opacity } : {})
    } as DesignElement);
  }

  return children;
}

function tryParseSvgWithDom(
  snippet: string,
  width: number,
  height: number,
  viewBox: ViewBox,
  svgName: string,
  warnings: string[]
): DesignElement[] | null {
  if (typeof document === "undefined" || !document.body) return null;
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:-100000px;opacity:0;pointer-events:none;";
  host.innerHTML = snippet;
  const svgEl = host.querySelector("svg") as SVGSVGElement | null;
  if (!svgEl || typeof svgEl.getCTM !== "function") return null;
  svgEl.setAttribute("width", String(width));
  svgEl.setAttribute("height", String(height));
  if (!svgEl.getAttribute("viewBox")) {
    svgEl.setAttribute("viewBox", `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`);
  }
  document.body.appendChild(host);
  try {
    const probe = svgEl.getCTM();
    if (!probe) return null;
    const domWarnings: string[] = [];
    const report = (prop: string, val: string) => {
      if (domWarnings.length < 12) domWarnings.push(`${prop}: ${val}`);
    };
    const children = assembleSvgChildren(svgEl, svgName, { x: 0, y: 0 }, report);
    if (children.length === 0) return null;
    warnings.push(...domWarnings);
    return children;
  } catch {
    return null;
  } finally {
    host.remove();
  }
}

export function convertSvgToFrame(opts: {
  svg: string;
  id?: string;
  name?: string;
  width?: number;
  height?: number;
}):
  | { ok: true; frame: FrameElement; childCount: number; warnings: string[] }
  | { ok: false; error: string; hint: string } {
  const snippet = extractSvgSnippet(opts.svg);
  if (!snippet) {
    return {
      ok: false,
      error: "Invalid SVG markup: expected an <svg>...</svg> root element",
      hint: "Pass complete `<svg ...>...</svg>` markup in `svg` (or `filePath` via MCP)."
    };
  }
  const openEnd = snippet.indexOf(">");
  const rootAttrs = openEnd > 0 ? readSvgAttrs(snippet.slice(0, openEnd)) : {};
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(snippet);
  const titleText = titleMatch ? decodeXmlEntities(titleMatch[1]).trim() : "";
  const svgName = opts.name?.trim() || rootAttrs.id?.trim() || titleText || "SVG";
  const { width, height, viewBox } = resolveSvgDimensions(rootAttrs, opts.width, opts.height);

  const warnings: string[] = [];
  const children =
    tryParseSvgWithDom(snippet, width, height, viewBox, svgName, warnings) ??
    parseSvgPureJs(snippet, width, height, viewBox, svgName, warnings);

  if (children.length === 0) {
    return {
      ok: false,
      error: "SVG contains no visible vector shapes or text",
      hint: "Ensure the SVG includes visible `<path>`, `<rect>`, `<circle>`, `<ellipse>`, `<polygon>`, `<polyline>`, `<line>`, or `<text>` elements with a fill or stroke."
    };
  }

  const frame: FrameElement = {
    id: opts.id?.trim() || createId("svg"),
    type: "frame",
    name: svgName,
    x: 0,
    y: 0,
    width,
    height,
    children
  };
  return { ok: true, frame, childCount: children.length, warnings };
}
