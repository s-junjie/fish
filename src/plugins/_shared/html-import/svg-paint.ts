import type { GradientStop, Paint } from "../../../core/dsl/types";
import { isFullyTransparent, parseCssColor } from "./css-values";

export interface SvgBoxBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SvgPaintContext {
  matrix: { a: number; b: number; c: number; d: number; e: number; f: number };
  preBox?: SvgBoxBounds;
  postBox?: SvgBoxBounds;
}

interface Mat2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENTITY: Mat2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const MAX_GRADIENT_HOPS = 8;

const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

function applyMat(m: Mat2D, x: number, y: number): { x: number; y: number } {
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

function mulMat(p: Mat2D, q: Mat2D): Mat2D {
  return {
    a: p.a * q.a + p.c * q.b,
    b: p.b * q.a + p.d * q.b,
    c: p.a * q.c + p.c * q.d,
    d: p.b * q.c + p.d * q.d,
    e: p.a * q.e + p.c * q.f + p.e,
    f: p.b * q.e + p.d * q.f + p.f
  };
}

function isAxisAlignedPositive(m: Mat2D): boolean {
  return Math.abs(m.b) < 1e-6 && Math.abs(m.c) < 1e-6 && m.a > 0 && m.d > 0;
}

function isIdentityMat(m: Mat2D): boolean {
  return (
    Math.abs(m.a - 1) < 1e-6 &&
    Math.abs(m.b) < 1e-6 &&
    Math.abs(m.c) < 1e-6 &&
    Math.abs(m.d - 1) < 1e-6 &&
    Math.abs(m.e) < 1e-6 &&
    Math.abs(m.f) < 1e-6
  );
}

function definitionById(svg: Element, id: string): Element | null {
  for (const el of Array.from(svg.querySelectorAll("linearGradient, radialGradient, pattern"))) {
    if (el.getAttribute("id") === id) return el;
  }
  const doc = svg.ownerDocument;
  if (doc) {
    for (const el of Array.from(doc.querySelectorAll("linearGradient, radialGradient, pattern"))) {
      if (el.getAttribute("id") === id) return el;
    }
  }
  return null;
}

function gradientChain(svg: Element, root: Element): Element[] {
  const chain: Element[] = [];
  const seen = new Set<string>();
  let current: Element | null = root;
  for (let hop = 0; current && hop < MAX_GRADIENT_HOPS; hop++) {
    chain.push(current);
    const id = current.getAttribute("id");
    if (id) seen.add(id);
    const href = (current.getAttribute("href") ?? current.getAttribute("xlink:href") ?? "").trim();
    if (!href.startsWith("#")) break;
    const nextId = href.slice(1);
    if (!nextId || seen.has(nextId)) break;
    const next = definitionById(svg, nextId);
    if (!next) break;
    const tag = next.tagName.toLowerCase();
    if (tag !== "lineargradient" && tag !== "radialgradient") break;
    current = next;
  }
  return chain;
}

function chainAttr(chain: readonly Element[], name: string): string | null {
  for (const el of chain) {
    const val = el.getAttribute(name);
    if (val !== null) return val;
  }
  return null;
}

function parseSvgTransform(raw: string): Mat2D {
  let mat = IDENTITY;
  for (const match of raw.matchAll(/([a-z]+)\s*\(([^)]*)\)/gi)) {
    const fn = match[1].toLowerCase();
    const nums = match[2].trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    let step: Mat2D | null = null;
    if (fn === "matrix" && nums.length >= 6) {
      step = { a: nums[0], b: nums[1], c: nums[2], d: nums[3], e: nums[4], f: nums[5] };
    } else if (fn === "translate" && nums.length >= 1) {
      step = { a: 1, b: 0, c: 0, d: 1, e: nums[0], f: nums[1] ?? 0 };
    } else if (fn === "scale" && nums.length >= 1) {
      step = { a: nums[0], b: 0, c: 0, d: nums[1] ?? nums[0], e: 0, f: 0 };
    } else if (fn === "rotate" && nums.length >= 1) {
      const rad = (nums[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rot: Mat2D = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
      if (nums.length >= 3) {
        const cx = nums[1];
        const cy = nums[2];
        step = mulMat({ a: 1, b: 0, c: 0, d: 1, e: cx, f: cy }, mulMat(rot, { a: 1, b: 0, c: 0, d: 1, e: -cx, f: -cy }));
      } else {
        step = rot;
      }
    } else if (fn === "skewx" && nums.length >= 1) {
      step = { a: 1, b: 0, c: Math.tan((nums[0] * Math.PI) / 180), d: 1, e: 0, f: 0 };
    } else if (fn === "skewy" && nums.length >= 1) {
      step = { a: 1, b: Math.tan((nums[0] * Math.PI) / 180), c: 0, d: 1, e: 0, f: 0 };
    }
    if (step) mat = mulMat(mat, step);
  }
  return mat;
}

function gradientMatrix(chain: readonly Element[]): Mat2D {
  for (const el of chain) {
    if (!el.hasAttribute("gradientTransform")) continue;
    const list = (el as unknown as { gradientTransform?: { baseVal?: { consolidate?: () => { matrix: Mat2D } | null } } })
      .gradientTransform?.baseVal;
    const matrix = list?.consolidate?.()?.matrix;
    if (matrix) return { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, e: matrix.e, f: matrix.f };
    const attr = el.getAttribute("gradientTransform");
    if (attr) return parseSvgTransform(attr);
  }
  return IDENTITY;
}

function svgViewportSize(svg: Element): { width: number; height: number } {
  const vb = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { width: vb[2], height: vb[3] };
  const w = Number.parseFloat(svg.getAttribute("width") ?? "");
  const h = Number.parseFloat(svg.getAttribute("height") ?? "");
  return {
    width: Number.isFinite(w) && w > 0 ? w : 100,
    height: Number.isFinite(h) && h > 0 ? h : 100
  };
}

function parseGradCoord(raw: string | null, fallback: number, pctRef: number): number {
  if (raw === null) return fallback;
  const text = raw.trim();
  if (!text) return fallback;
  const n = Number.parseFloat(text);
  if (!Number.isFinite(n)) return fallback;
  return text.endsWith("%") ? (n / 100) * pctRef : n;
}

function parseStopOffset(raw: string | null): number {
  if (raw === null) return 0;
  const text = raw.trim();
  const n = Number.parseFloat(text);
  if (!Number.isFinite(n)) return 0;
  return clamp01(text.endsWith("%") ? n / 100 : n);
}

export function formatHexAlpha(hex6: string, alpha: number): string {
  const clean = hex6.toLowerCase();
  const clamped = clamp01(alpha);
  if (clamped >= 0.999) return clean;
  const byte = Math.round(clamped * 255);
  return `${clean}${byte.toString(16).padStart(2, "0")}`;
}

function readStops(chain: readonly Element[]): GradientStop[] {
  let stopElements: Element[] = [];
  for (const el of chain) {
    const found = Array.from(el.children).filter((c) => c.tagName.toLowerCase() === "stop");
    if (found.length > 0) {
      stopElements = found;
      break;
    }
  }
  if (stopElements.length === 0) return [];

  let floor = 0;
  return stopElements.map((stop) => {
    floor = Math.max(floor, parseStopOffset(stop.getAttribute("offset")));
    const cs = typeof getComputedStyle === "function" ? getComputedStyle(stop) : null;
    const rawColor = (cs?.stopColor || "").trim() || (stop.getAttribute("stop-color") ?? "").trim();
    const parsed = rawColor ? parseCssColor(rawColor) : null;
    const transparent = !parsed && rawColor !== "" && isFullyTransparent(rawColor);
    const hex6 = parsed?.color ?? "#000000";
    const colorOpacity = parsed ? (parsed.opacity ?? 1) : transparent ? 0 : 1;

    const attrOpacity = Number.parseFloat(stop.getAttribute("stop-opacity") ?? "");
    const cssOpacity = cs ? Number.parseFloat(cs.stopOpacity) : NaN;
    const stopOpacity = Number.isFinite(cssOpacity) ? cssOpacity : Number.isFinite(attrOpacity) ? attrOpacity : 1;

    return {
      color: formatHexAlpha(hex6, colorOpacity * clamp01(stopOpacity)),
      offset: r4(floor)
    };
  });
}

function toLocalFraction(
  pt: { x: number; y: number },
  box: SvgBoxBounds
): { x: number; y: number } {
  const w = box.width > 1e-6 ? box.width : 1;
  const h = box.height > 1e-6 ? box.height : 1;
  return { x: r4((pt.x - box.x) / w), y: r4((pt.y - box.y) / h) };
}

function resolveObjectSpacePoint(
  pt: { x: number; y: number },
  gradMat: Mat2D,
  ctx?: SvgPaintContext
): { x: number; y: number } {
  const local = applyMat(gradMat, pt.x, pt.y);
  if (!ctx || isAxisAlignedPositive(ctx.matrix) || !ctx.preBox || !ctx.postBox) {
    return { x: r4(local.x), y: r4(local.y) };
  }
  const { preBox, postBox, matrix } = ctx;
  const preW = preBox.width > 1e-6 ? preBox.width : 1;
  const preH = preBox.height > 1e-6 ? preBox.height : 1;
  const world = applyMat(matrix, preBox.x + local.x * preW, preBox.y + local.y * preH);
  return toLocalFraction(world, postBox);
}

function resolveUserSpacePoint(
  pt: { x: number; y: number },
  gradMat: Mat2D,
  ctx?: SvgPaintContext
): { x: number; y: number } {
  const afterGrad = applyMat(gradMat, pt.x, pt.y);
  if (!ctx?.postBox) return { x: r4(afterGrad.x), y: r4(afterGrad.y) };
  const world = applyMat(ctx.matrix, afterGrad.x, afterGrad.y);
  return toLocalFraction(world, ctx.postBox);
}

function buildLinearGradient(
  svg: Element,
  chain: readonly Element[],
  stops: GradientStop[],
  ctx?: SvgPaintContext
): Paint {
  const units = chainAttr(chain, "gradientUnits") ?? "objectBoundingBox";
  const gradMat = gradientMatrix(chain);
  const vp = svgViewportSize(svg);

  let start: { x: number; y: number };
  let end: { x: number; y: number };

  if (units === "userSpaceOnUse") {
    const x1 = parseGradCoord(chainAttr(chain, "x1"), 0, vp.width);
    const y1 = parseGradCoord(chainAttr(chain, "y1"), 0, vp.height);
    const x2 = parseGradCoord(chainAttr(chain, "x2"), vp.width, vp.width);
    const y2 = parseGradCoord(chainAttr(chain, "y2"), 0, vp.height);
    start = resolveUserSpacePoint({ x: x1, y: y1 }, gradMat, ctx);
    end = resolveUserSpacePoint({ x: x2, y: y2 }, gradMat, ctx);
  } else {
    const x1 = parseGradCoord(chainAttr(chain, "x1"), 0, 1);
    const y1 = parseGradCoord(chainAttr(chain, "y1"), 0, 1);
    const x2 = parseGradCoord(chainAttr(chain, "x2"), 1, 1);
    const y2 = parseGradCoord(chainAttr(chain, "y2"), 0, 1);
    start = resolveObjectSpacePoint({ x: x1, y: y1 }, gradMat, ctx);
    end = resolveObjectSpacePoint({ x: x2, y: y2 }, gradMat, ctx);
  }

  const deg = (Math.atan2(end.x - start.x, -(end.y - start.y)) * 180) / Math.PI;
  const angle = Math.round(((deg % 360) + 360) % 360) % 360;

  return {
    type: "linear-gradient",
    from: stops[0].color,
    to: stops[stops.length - 1].color,
    angle,
    start,
    end,
    stops
  };
}

function buildRadialGradient(
  svg: Element,
  chain: readonly Element[],
  stops: GradientStop[],
  ctx?: SvgPaintContext
): Paint {
  const units = chainAttr(chain, "gradientUnits") ?? "objectBoundingBox";
  const gradMat = gradientMatrix(chain);
  const vp = svgViewportSize(svg);

  let center: { x: number; y: number };
  let rx: number;
  let ry: number;

  if (units === "userSpaceOnUse") {
    const refDiag = Math.hypot(vp.width, vp.height) / Math.SQRT2;
    const cx = parseGradCoord(chainAttr(chain, "cx"), vp.width / 2, vp.width);
    const cy = parseGradCoord(chainAttr(chain, "cy"), vp.height / 2, vp.height);
    const r = Math.max(0, parseGradCoord(chainAttr(chain, "r"), refDiag / 2, refDiag));
    center = resolveUserSpacePoint({ x: cx, y: cy }, gradMat, ctx);
    const combined = ctx ? mulMat(ctx.matrix, gradMat) : gradMat;
    const scaleX = Math.hypot(combined.a, combined.b);
    const scaleY = Math.hypot(combined.c, combined.d);
    const w = ctx?.postBox && ctx.postBox.width > 1e-6 ? ctx.postBox.width : vp.width;
    const h = ctx?.postBox && ctx.postBox.height > 1e-6 ? ctx.postBox.height : vp.height;
    rx = r4((r * scaleX) / w);
    ry = r4((r * scaleY) / h);
  } else {
    const cx = parseGradCoord(chainAttr(chain, "cx"), 0.5, 1);
    const cy = parseGradCoord(chainAttr(chain, "cy"), 0.5, 1);
    const r = Math.max(0, parseGradCoord(chainAttr(chain, "r"), 0.5, 1));
    center = resolveObjectSpacePoint({ x: cx, y: cy }, gradMat, ctx);
    const scaleX = isIdentityMat(gradMat) ? 1 : Math.hypot(gradMat.a, gradMat.b);
    const scaleY = isIdentityMat(gradMat) ? 1 : Math.hypot(gradMat.c, gradMat.d);
    rx = r4(r * scaleX);
    ry = r4(r * scaleY);
  }

  const clampedX = clamp01(center.x);
  const clampedY = clamp01(center.y);
  const spread = (chainAttr(chain, "spreadMethod") ?? "pad").trim().toLowerCase();
  if (spread === "pad" && (clampedX !== center.x || clampedY !== center.y)) {
    const dx = (clampedX - center.x) / Math.max(rx, 1e-6);
    const dy = (clampedY - center.y) / Math.max(ry, 1e-6);
    if (dx * dx + dy * dy >= 1) {
      return { type: "solid", color: stops[stops.length - 1].color };
    }
  }

  return {
    type: "radial-gradient",
    from: stops[0].color,
    to: stops[stops.length - 1].color,
    center: { x: clampedX, y: clampedY },
    ...(Math.abs(rx - ry) < 1e-6 ? { radius: rx } : {}),
    rx,
    ry,
    stops
  };
}

export function resolveSvgPaint(svg: Element, raw: string, ctx?: SvgPaintContext): Paint | null {
  const ref = /url\(\s*['"]?[^'")\s#]*#([^'")\s]+)['"]?\s*\)/.exec(raw);
  if (!ref) return null;

  const server = definitionById(svg, ref[1]);
  if (!server) return null;
  const tag = server.tagName.toLowerCase();
  if (tag !== "lineargradient" && tag !== "radialgradient") return null;

  const chain = gradientChain(svg, server);
  const stops = readStops(chain);
  if (stops.length === 0) return null;

  if (stops.length === 1 || stops.every((s) => s.color === stops[0].color)) {
    return { type: "solid", color: stops[0].color };
  }

  return tag === "lineargradient"
    ? buildLinearGradient(svg, chain, stops, ctx)
    : buildRadialGradient(svg, chain, stops, ctx);
}
