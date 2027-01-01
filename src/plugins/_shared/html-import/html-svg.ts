
import type { DesignElement, Effect, LineHeight, MaskMode, PaintStack, Stroke, TextSpan, TextStyle } from "../../../core/dsl/types";
import type { EditablePath, Pt } from "../../../core/geometry/path-data";
import { computePathBounds, createId, normalizePathOrigin, parsePathData, serializePathData } from "../../_host";
import type { FontSpec } from "../../../core/geometry/text-measure";
import { baselineOffsetOf, fontMetricsOf, measureText } from "../../_host";
import { scaleLetterSpacing } from "../../_host";
import { resolveDynamicLineHeight } from "../../_host";
import { textElement } from "./html-text";
import { parseCssColor, px } from "./css-values";
import { ancestorSvgGroup, findSvgClipPath, findSvgMask, resolveSvgFilter, svgClipPathRef, svgMaskMode, svgMaskRef } from "./svg-effects";
import { resolveSvgPaint, type SvgPaintContext } from "./svg-paint";
import { insideDefinitionHost, withExpandedSvgUses } from "./svg-use";

export interface SvgEffectGroup {
  key: Element;
  order: number;
  effects?: Effect[];
  maskShapes?: SvgShape[];
  maskMode?: MaskMode;
}

export interface SvgShape {
  tag: string;
  order: number;
  box: { x: number; y: number; width: number; height: number };
  d: string;
  fillRule?: "nonzero" | "evenodd";
  fills?: PaintStack;
  stroke?: Stroke;
  opacity?: number;
  effects?: Effect[];
  glowBlur?: number;
  group?: SvgEffectGroup;
}

export interface SvgText {
  tag: string;
  order: number;
  box: { x: number; y: number; width: number; height: number };
  content: string;
  spans?: TextSpan[];
  style: TextStyle;
  fills: PaintStack;
  strokes?: Stroke[];
  opacity?: number;
}

const SHAPE_SELECTOR = "path, rect, circle, ellipse, line, polyline, polygon";

function ancestorOpacity(shape: Element, svg: Element): number {
  let factor = 1;
  let current = shape.parentElement;
  while (current && factor > 0) {
    const own = Number.parseFloat(getComputedStyle(current).opacity);
    if (Number.isFinite(own)) factor *= own;
    if (current === svg) break;
    current = current.parentElement;
  }
  return factor;
}

export function svgShapes(
  svg: SVGSVGElement,
  origin: { x: number; y: number },
  report: (property: string, value: string) => void
): SvgShape[] {
  return withExpandedSvgUses(svg, () => {
    const out: SvgShape[] = [];

    for (const skipped of Array.from(svg.querySelectorAll("use, foreignObject, image"))) {
      if (insideDefinitionHost(skipped, svg)) continue;
      report("svg-element", skipped.tagName.toLowerCase());
    }
    for (const pattern of Array.from(svg.querySelectorAll("pattern"))) {
      report("svg-paint", pattern.tagName.toLowerCase());
    }

    const order = documentOrder(svg);
    const groups = new Map<Element, SvgEffectGroup>();
    const resolveGroup = (host: Element, fallbackMatrix: DOMMatrix, fallbackScale: number): SvgEffectGroup => {
      const cached = groups.get(host);
      if (cached) return cached;
      const hostMatrix = typeof (host as SVGGraphicsElement).getCTM === "function" ? (host as SVGGraphicsElement).getCTM() : null;
      const m = hostMatrix ?? fallbackMatrix;
      const gScale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || fallbackScale;
      const filter = resolveSvgFilter(svg, host, gScale);
      const maskId = svgMaskRef(host);
      const maskEl = maskId ? findSvgMask(svg, maskId) : null;
      const clipId = !maskEl ? svgClipPathRef(host) : null;
      const clipEl = clipId ? findSvgClipPath(svg, clipId) : null;
      const maskShapes = maskEl
        ? extractMaskShapes(svg, maskEl, m, origin, report)
        : clipEl
          ? extractClipShapes(clipEl, host, m, origin)
          : undefined;
      const maskMode: MaskMode | undefined = maskEl ? svgMaskMode(maskEl) : clipEl ? "alpha" : undefined;
      const entry: SvgEffectGroup = {
        key: host,
        order: order.get(host) ?? Number.MAX_SAFE_INTEGER,
        ...(filter ? { effects: [{ type: "layer-blur", blur: filter.blur, enabled: true }] } : {}),
        ...(maskShapes && maskShapes.length > 0 ? { maskShapes, maskMode } : {})
      };
      groups.set(host, entry);
      return entry;
    };

    for (const node of Array.from(svg.querySelectorAll(SHAPE_SELECTOR))) {
      const shape = node as SVGGraphicsElement;
      if (insideDefinitionHost(shape, svg)) continue;
      const cs = getComputedStyle(shape);
      if (cs.display === "none" || cs.visibility === "hidden") continue;

      const data = shapePathData(shape);
      if (!data) continue;
      const parsed = parsePathData(data);
      if (!parsed) {
        report("svg-shape", `${shape.tagName.toLowerCase()} (unparsable path data)`);
        continue;
      }
      const matrix = typeof shape.getCTM === "function" ? shape.getCTM() : null;
      if (!matrix) {
        report("svg-shape", `${shape.tagName.toLowerCase()} (no transform)`);
        continue;
      }

      const bounds = computePathBounds(parsed);
      const { normalized, offsetX, offsetY, width, height } = normalizePathOrigin(transformPath(parsed, matrix));
      const d = serializePathData(normalized);
      if (!d) continue;

      const paintCtx: SvgPaintContext = {
        matrix,
        preBox: {
          x: bounds.minX,
          y: bounds.minY,
          width: Math.max(0, bounds.maxX - bounds.minX),
          height: Math.max(0, bounds.maxY - bounds.minY)
        },
        postBox: { x: offsetX, y: offsetY, width, height }
      };
      const scale = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)) || 1;
      const style = shapeStyle(cs, scale, svg, report, ancestorOpacity(shape, svg), paintCtx);
      const ownFilter = resolveSvgFilter(svg, shape, scale);
      const ownMask = svgMaskRef(shape);
      const ownClip = svgClipPathRef(shape);
      const ancestor = ancestorSvgGroup(shape, svg);
      const group = ancestor
        ? resolveGroup(ancestor, matrix, scale)
        : ownMask || ownClip
          ? resolveGroup(shape, matrix, scale)
          : undefined;

      out.push({
        tag: shape.tagName.toLowerCase(),
        order: order.get(shape) ?? Number.MAX_SAFE_INTEGER,
        box: {
          x: origin.x + offsetX,
          y: origin.y + offsetY,
          width,
          height
        },
        d,
        ...style,
        ...(ownFilter && !ownFilter.glow ? { effects: [{ type: "layer-blur", blur: ownFilter.blur, enabled: true }] } : {}),
        ...(ownFilter?.glow ? { glowBlur: ownFilter.blur } : {}),
        ...(group && (group.effects || group.maskShapes) ? { group } : {})
      });
    }
    return out;
  });
}

function documentOrder(svg: Element): Map<Element, number> {
  const map = new Map<Element, number>();
  Array.from(svg.querySelectorAll("*")).forEach((el, i) => map.set(el, i));
  return map;
}

function transformPath(path: EditablePath, m: DOMMatrix): EditablePath {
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

function shapePathData(shape: SVGGraphicsElement): string | null {
  const num = (name: string, fallback = 0): number => {
    const raw = shape.getAttribute(name);
    const n = raw === null ? NaN : parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  };
  const tag = shape.tagName.toLowerCase();

  switch (tag) {
    case "path":
      return shape.getAttribute("d");

    case "rect": {
      const x = num("x");
      const y = num("y");
      const w = num("width");
      const h = num("height");
      if (w <= 0 || h <= 0) return null;
      const rx = Math.min(num("rx", num("ry")), w / 2);
      const ry = Math.min(num("ry", num("rx")), h / 2);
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
      const cx = num("cx");
      const cy = num("cy");
      const r = num("r");
      if (r <= 0) return null;
      return ellipseData(cx, cy, r, r);
    }

    case "ellipse": {
      const rx = num("rx");
      const ry = num("ry");
      if (rx <= 0 || ry <= 0) return null;
      return ellipseData(num("cx"), num("cy"), rx, ry);
    }

    case "line": {
      const x1 = num("x1");
      const y1 = num("y1");
      const x2 = num("x2");
      const y2 = num("y2");
      if (Math.abs(x1 - x2) < 1e-9 && Math.abs(y1 - y2) < 1e-9) return null;
      return `M${x1} ${y1}L${x2} ${y2}`;
    }

    case "polyline":
    case "polygon": {
      const coords = (shape.getAttribute("points") ?? "").trim().split(/[\s,]+/).map(Number);
      if (
        coords.length < 4 ||
        coords.length % 2 !== 0 ||
        coords.some((n) => !Number.isFinite(n))
      ) {
        return null;
      }
      let d = `M${coords[0]} ${coords[1]}`;
      for (let i = 2; i + 1 < coords.length; i += 2) d += `L${coords[i]} ${coords[i + 1]}`;
      return tag === "polygon" ? `${d}Z` : d;
    }

    default:
      return null;
  }
}

function ellipseData(cx: number, cy: number, rx: number, ry: number): string {
  return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
}


const LINE_ATTRS = ["x", "y", "dx", "dy"];

const NO_BORDER = { top: 0, right: 0, bottom: 0, left: 0, uniform: true, color: null };

const r2 = (n: number): number => Math.round(n * 100) / 100;

interface TextChunk {
  text: string;
  el: Element | null;
  style?: TextSpan["style"];
}

interface TextLine {
  chunks: TextChunk[];
  from: number;
  to: number;
}

export function textRunsOf(
  rows: readonly { text: string; chunks: readonly TextChunk[] }[],
  scale: number
): { content: string; spans?: TextSpan[] } {
  const content = rows.map((row) => row.text).join("\n");
  const spans: TextSpan[] = [];
  rows.forEach((row, i) => {
    if (i > 0 && spans.length > 0) spans[spans.length - 1].text += "\n";
    for (const chunk of row.chunks) {
      if (!chunk.text) continue;
      spans.push(chunk.style ? { text: chunk.text, style: scaleSpan(chunk.style, scale) } : { text: chunk.text });
    }
  });
  const styled = spans.some((span) => span.style);
  const spelled = spans.map((span) => span.text).join("");
  return styled && spelled === content ? { content, spans } : { content };
}

function textLinesOf(node: Element, base: CSSStyleDeclaration, report: (p: string, v: string) => void): TextLine[] {
  const lines: TextLine[] = [];
  const state: { current: TextLine | null } = { current: null };
  let cursor = 0;
  let pendingStart = 0;

  const open = (): TextLine => {
    const line: TextLine = { chunks: [], from: pendingStart, to: 0 };
    lines.push(line);
    state.current = line;
    return line;
  };
  const push = (text: string, el: Element | null, style?: TextSpan["style"]) => {
    const line = state.current ?? open();
    if (text) line.chunks.push({ text, el, style });
  };

  const absorb = (el: Element, baseEl: Element) => {
    for (const inner of Array.from(el.childNodes)) {
      if (inner.nodeType === 3) {
        push(inner.textContent ?? "", el, spanStyleBetween(el, baseEl));
        continue;
      }
      if (inner.nodeType !== 1) continue;
      const innerEl = inner as Element;
      if (innerEl.tagName.toLowerCase() !== "tspan") {
        report("svg-text-element", innerEl.tagName.toLowerCase());
        continue;
      }
      if (LINE_ATTRS.some((a) => innerEl.hasAttribute(a))) report("svg-text-tspan", "positioned inside a line");
      push(innerEl.textContent ?? "", innerEl, spanStyleBetween(innerEl, el));
    }
  };

  for (const child of Array.from(node.childNodes)) {
    cursor++;
    if (child.nodeType === 3) {
      const raw = child.textContent ?? "";
      if (!raw.trim()) continue;
      pendingStart = cursor - 1;
      push(raw, null);
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    if (el.tagName.toLowerCase() !== "tspan") {
      report("svg-text-element", el.tagName.toLowerCase());
      continue;
    }
    if (LINE_ATTRS.some((a) => el.hasAttribute(a)) || !state.current) {
      pendingStart = cursor - 1;
      open();
    }
    absorb(el, node);
    if (state.current) state.current.to = cursor;
  }

  for (let i = 0; i < lines.length; i++) lines[i].to = i + 1 < lines.length ? lines[i + 1].from : cursor;
  return lines;
}

function bboxOfSlice(node: Element, from: number, to: number): DOMRect | null {
  const clone = node.cloneNode(true) as Element;
  Array.from(clone.childNodes).forEach((child, i) => {
    if (i < from || i >= to) child.remove();
  });
  const parent = node.parentNode;
  if (!parent) return null;
  parent.insertBefore(clone, node);
  let box: DOMRect | null = null;
  try {
    box = (clone as SVGGraphicsElement).getBBox();
  } catch {
    box = null;
  }
  clone.remove();
  return box && (box.width || box.height) ? box : null;
}

function spanStyleBetween(el: Element, base: Element): TextSpan["style"] | undefined {
  const cs = getComputedStyle(el);
  const bcs = getComputedStyle(base);
  const out: NonNullable<TextSpan["style"]> = {};
  if (cs.fontFamily !== bcs.fontFamily) out.fontFamily = cs.fontFamily;
  const size = px(cs.fontSize);
  const baseSize = px(bcs.fontSize);
  if (size !== undefined && size !== baseSize) out.fontSize = size;
  if (cs.fontWeight !== bcs.fontWeight && /^\d+$/.test(cs.fontWeight)) out.fontWeight = parseInt(cs.fontWeight, 10);
  if (cs.fontStyle !== bcs.fontStyle && (cs.fontStyle === "italic" || cs.fontStyle === "oblique")) out.fontStyle = "italic";
  const spacing = px(cs.letterSpacing);
  const baseSpacing = px(bcs.letterSpacing);
  if (spacing !== undefined && spacing !== baseSpacing) out.letterSpacing = spacing;
  const colour = parseCssColor(cs.fill)?.color;
  const baseColour = parseCssColor(bcs.fill)?.color;
  if (colour && colour !== baseColour) out.color = colour;
  const decoration = decorationLines(cs);
  if (decoration.length > 0 && decoration.join() !== decorationLines(bcs).join()) out.textDecoration = decoration;
  return Object.keys(out).length > 0 ? out : undefined;
}

function decorationLines(cs: CSSStyleDeclaration): NonNullable<TextStyle["textDecoration"]> {
  const out: NonNullable<TextStyle["textDecoration"]> = [];
  for (const line of cs.textDecorationLine.split(/\s+/)) {
    if (line === "underline" || line === "line-through") out.push(line);
  }
  return out;
}

export function svgTexts(
  svg: SVGSVGElement,
  origin: { x: number; y: number },
  report: (property: string, value: string) => void
): SvgText[] {
  return withExpandedSvgUses(svg, () => {
    const out: SvgText[] = [];
    const order = documentOrder(svg);

    for (const node of Array.from(svg.querySelectorAll("text"))) {
      if (insideDefinitionHost(node, svg)) continue;
      if (!(node.textContent ?? "").trim()) continue;
      const cs = getComputedStyle(node);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      if (node.querySelector("textPath")) {
        report("svg-text", "textPath");
        continue;
      }
      if (/^vertical/.test(cs.writingMode ?? "")) {
        report("svg-text", `writing-mode: ${cs.writingMode}`);
        continue;
      }
      const matrix = typeof (node as SVGGraphicsElement).getCTM === "function" ? (node as SVGGraphicsElement).getCTM() : null;
      if (!matrix) {
        report("svg-text", "no transform");
        continue;
      }
      if (Math.abs(matrix.b) > 1e-6 || Math.abs(matrix.c) > 1e-6 || Math.abs(matrix.a - matrix.d) > 1e-6) {
        report("svg-text-transform", "rotated or skewed");
      }
      if (node.querySelector("[textLength], [lengthAdjust]")) report("svg-text-length", "textLength");

      const scale = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)) || 1;
      const toViewport = (x: number, y: number) => ({
        x: matrix.a * x + matrix.c * y + matrix.e,
        y: matrix.b * x + matrix.d * y + matrix.f
      });

      const baseSize = Math.max(1, px(cs.fontSize) ?? 16);
      const weightRaw = cs.fontWeight;
      const weight = /^\d+$/.test(weightRaw) ? parseInt(weightRaw, 10) : 400;
      const italic = cs.fontStyle === "italic" || cs.fontStyle === "oblique";
      const metricsSpec: FontSpec = {
        fontFamily: cs.fontFamily,
        fontSize: baseSize,
        fontWeight: weight,
        fontStyle: italic ? "italic" : undefined
      };

      const lines = textLinesOf(node, cs, report);
      const measured = lines.map((line) => {
        const box = bboxOfSlice(node, line.from, line.to);
        if (!box) return null;
        const text = line.chunks.map((c) => c.text).join("").replace(/^\u00A0$/, "");
        const topLeft = toViewport(box.x, box.y);
        const bottomRight = toViewport(box.x + box.width, box.y + box.height);
        const size = Math.max(baseSize, ...line.chunks.map((c) => c.style?.fontSize ?? 0));
        const ascent = fontMetricsOf({ ...metricsSpec, fontSize: size }).ascent * scale;
        return {
          text,
          chunks: line.chunks,
          x: Math.min(topLeft.x, bottomRight.x),
          y: Math.min(topLeft.y, bottomRight.y),
          width: Math.abs(bottomRight.x - topLeft.x),
          height: Math.abs(bottomRight.y - topLeft.y),
          size: size * scale,
          baseline: Math.min(topLeft.y, bottomRight.y) + ascent
        };
      });
      if (measured.some((m) => m === null)) {
        report("svg-text", "no box");
        continue;
      }
      const rows = measured as NonNullable<(typeof measured)[number]>[];

      const fontSize = r2(Math.max(...rows.map((r) => r.size)));
      const letterSpacing = px(cs.letterSpacing);
      const lineHeight =
        rows.length > 1
          ? r2(rows[1].baseline - rows[0].baseline)
          : resolveDynamicLineHeight(fontSize, undefined);
      if (rows.length > 2) {
        for (let i = 2; i < rows.length; i++) {
          if (Math.abs(rows[i].baseline - rows[i - 1].baseline - lineHeight) > 0.5) {
            report("svg-text-line-height", "uneven line spacing");
            break;
          }
        }
      }

      const paint = shapeStyle(cs, scale, svg, report, ancestorOpacity(node, svg), { matrix });
      const fills: PaintStack = paint.fills ?? [];
      const ink = fills.length > 0 && fills[0].type === "solid" ? fills[0].color : null;
      const transformRaw = cs.textTransform;
      const textTransform =
        transformRaw === "uppercase" || transformRaw === "lowercase" || transformRaw === "capitalize" ? transformRaw : undefined;

      const widths = rows.map((r) =>
        Math.max(
          r.width,
          measureText(r.text, {
            fontFamily: cs.fontFamily,
            fontSize,
            fontWeight: weight,
            fontStyle: italic ? "italic" : undefined,
            letterSpacing: letterSpacing !== undefined ? letterSpacing * scale : 0,
            lineHeight,
            textTransform
          }).width
        )
      );

      const anchorRaw = (cs as unknown as { textAnchor?: string }).textAnchor ?? node.getAttribute("text-anchor") ?? "start";
      const requested = anchorRaw === "middle" ? "center" : anchorRaw === "end" ? "right" : "left";
      const placed = placeLines(rows, widths, requested, report);

      const style: TextStyle = {
        fontFamily: cs.fontFamily,
        fontSize,
        ...(weight !== 400 ? { fontWeight: weight } : {}),
        ...(italic ? { fontStyle: "italic" as const } : {}),
        ...(letterSpacing !== undefined && letterSpacing !== 0 ? { letterSpacing: r2(letterSpacing * scale) } : {}),
        lineHeight: `${lineHeight}px` as LineHeight,
        align: placed.align,
        verticalAlign: "top",
        color: ink ?? "#000000",
        ...(decorationLines(cs).length > 0 ? { textDecoration: decorationLines(cs) } : {}),
        ...(textTransform ? { textTransform } : {})
      };

      const { content, spans } = textRunsOf(rows, scale);

      out.push({
        tag: "text",
        order: order.get(node) ?? Number.MAX_SAFE_INTEGER,
        box: {
          x: r2(origin.x + placed.x),
          y: r2(origin.y + rows[0].baseline - baselineOffsetOf({ ...metricsSpec, lineHeight })),
          width: r2(placed.width),
          height: r2(rows.length * lineHeight)
        },
        content,
        ...(spans ? { spans } : {}),
        style,
        fills,
        ...(paint.stroke ? { strokes: [paint.stroke] } : {}),
        ...(paint.opacity !== undefined ? { opacity: paint.opacity } : {})
      });
    }
    return out;
  });
}

function placeLines(
  rows: { x: number; width: number }[],
  widths: number[],
  requested: TextStyle["align"],
  report: (property: string, value: string) => void
): { x: number; width: number; align: TextStyle["align"] } {
  const left = (i: number) => rows[i].x;
  const right = (i: number) => rows[i].x + widths[i];
  const centre = (i: number) => rows[i].x + widths[i] / 2;

  const spread = (f: (i: number) => number): number => Math.max(...rows.map((_, i) => f(i))) - Math.min(...rows.map((_, i) => f(i)));
  const box =
    requested === "center"
      ? { width: Math.max(...widths), x: centre(0) - Math.max(...widths) / 2 }
      : requested === "right"
        ? { width: Math.max(...widths), x: Math.max(...rows.map((_, i) => right(i))) - Math.max(...widths) }
        : { width: Math.max(...rows.map((_, i) => right(i))) - Math.min(...rows.map((_, i) => left(i))), x: Math.min(...rows.map((_, i) => left(i))) };

  const agreement = rows.map((_, i) =>
    Math.abs((box.x + (requested === "center" ? box.width / 2 - widths[i] / 2 : requested === "right" ? box.width - widths[i] : 0)) - left(i))
  );
  if (Math.max(...agreement) <= 0.5) return { ...box, align: requested };

  report("text-anchor", `lines start at ${spread(left).toFixed(1)}px apart`);
  const start = Math.min(...rows.map((_, i) => left(i)));
  return { x: start, width: Math.max(...rows.map((_, i) => right(i))) - start, align: "left" };
}

function scaleSpan(style: TextSpan["style"], scale: number): TextSpan["style"] {
  if (!style) return style;
  return {
    ...style,
    ...(style.fontSize !== undefined ? { fontSize: r2(style.fontSize * scale) } : {}),
    ...(style.letterSpacing !== undefined ? { letterSpacing: scaleLetterSpacing(style.letterSpacing, scale) } : {})
  };
}

export function svgTextToElement(id: string, text: SvgText, local: { x: number; y: number }, name: string): DesignElement {
  return textElement(
    name,
    id,
    { ...local, width: text.box.width, height: text.box.height },
    null,
    { x: local.x, y: local.y, width: text.box.width, height: text.box.height },
    { border: NO_BORDER, ...(text.opacity !== undefined ? { opacity: text.opacity } : {}) },
    { style: text.style, fills: text.fills, ...(text.strokes ? { strokes: text.strokes } : {}) },
    { text: text.content, spans: text.spans ?? [], hasBlock: false },
    undefined
  );
}

function combineOpacity(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined && b === undefined) return undefined;
  const v = (a ?? 1) * (b ?? 1);
  return v < 1 ? Math.round(Math.max(0, v) * 1000) / 1000 : undefined;
}

function shapeStyle(
  cs: CSSStyleDeclaration,
  scale: number,
  svg: Element,
  report: (property: string, value: string) => void,
  inherited: number = 1,
  paintCtx?: SvgPaintContext
): Pick<SvgShape, "fillRule" | "fills" | "stroke" | "opacity"> {
  const out: Pick<SvgShape, "fillRule" | "fills" | "stroke" | "opacity"> = {};

  const fillRaw = cs.fill;
  const fill = parseCssColor(fillRaw);
  const fillAlphaRaw = Number.parseFloat(cs.fillOpacity);
  const fillAlpha = Number.isFinite(fillAlphaRaw) && fillAlphaRaw < 1 ? Math.max(0, fillAlphaRaw) : undefined;
  if (fillRaw && fillRaw !== "none") {
    if (fill) {
      const opacity = combineOpacity(fill.opacity, fillAlpha);
      out.fills = [{ type: "solid", color: fill.color, ...(opacity !== undefined ? { opacity } : {}) }];
    } else {
      const resolved = resolveSvgPaint(svg, fillRaw, paintCtx);
      if (resolved) {
        const opacity = combineOpacity(resolved.opacity, fillAlpha);
        out.fills = [opacity !== undefined ? { ...resolved, opacity } : resolved];
      } else {
        report("fill", fillRaw);
      }
    }
  }
  if (cs.fillRule === "evenodd") out.fillRule = "evenodd";

  const strokeRaw = cs.stroke;
  const strokeParsed = parseCssColor(strokeRaw);
  const strokeResolved =
    !strokeParsed && strokeRaw && strokeRaw !== "none" ? resolveSvgPaint(svg, strokeRaw, paintCtx) : null;
  if (strokeRaw && strokeRaw !== "none" && !strokeParsed && !strokeResolved) {
    report("stroke", strokeRaw);
  }
  const strokeColor = strokeParsed
    ? strokeParsed.color
    : strokeResolved
      ? strokeResolved.type === "solid"
        ? strokeResolved.color
        : strokeResolved.type === "linear-gradient" || strokeResolved.type === "radial-gradient"
          ? strokeResolved.from
          : null
      : null;
  const width = Number.parseFloat(cs.strokeWidth);
  if (strokeRaw && strokeRaw !== "none" && strokeColor && Number.isFinite(width) && width > 0) {
    const nonScaling = cs.vectorEffect === "non-scaling-stroke";
    const strokeAlphaRaw = Number.parseFloat(cs.strokeOpacity);
    const strokeAlpha = Number.isFinite(strokeAlphaRaw) && strokeAlphaRaw < 1 ? Math.max(0, strokeAlphaRaw) : undefined;
    const strokeOpacity = combineOpacity(strokeParsed?.opacity, strokeAlpha);
    const dash = cs.strokeDasharray
      .split(/[\s,]+/)
      .map(parseFloat)
      .filter((n) => Number.isFinite(n) && n >= 0);
    const dashOffset = px(cs.strokeDashoffset);
    out.stroke = {
      color: strokeColor,
      width: Math.round(width * (nonScaling ? 1 : scale) * 100) / 100,
      align: "center",
      style: "solid",
      ...(strokeResolved && strokeResolved.type !== "solid" ? { paint: strokeResolved } : {}),
      ...(cs.strokeLinecap === "round" || cs.strokeLinecap === "square" ? { cap: cs.strokeLinecap } : {}),
      ...(cs.strokeLinejoin === "round" || cs.strokeLinejoin === "bevel" ? { join: cs.strokeLinejoin } : {}),
      ...(Number.isFinite(Number.parseFloat(cs.strokeMiterlimit)) ? { miterLimit: Number.parseFloat(cs.strokeMiterlimit) } : {}),
      ...(dash.length > 0 ? { dashArray: dash.map((n) => Math.round(n * (nonScaling ? 1 : scale) * 100) / 100) } : {}),
      ...(dashOffset !== undefined && dashOffset !== 0 ? { dashOffset: Math.round(dashOffset * (nonScaling ? 1 : scale) * 100) / 100 } : {}),
      ...(strokeOpacity !== undefined ? { opacity: strokeOpacity } : {})
    };
  }

  const opacity = Number.parseFloat(cs.opacity) * inherited;
  if (Number.isFinite(opacity) && opacity < 1) out.opacity = Math.round(opacity * 1000) / 1000;
  return out;
}

function extractMaskShapes(
  svg: SVGSVGElement,
  maskEl: Element,
  matrix: DOMMatrix,
  origin: { x: number; y: number },
  report: (property: string, value: string) => void
): SvgShape[] {
  const out: SvgShape[] = [];
  const scale = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)) || 1;
  for (const node of Array.from(maskEl.querySelectorAll(SHAPE_SELECTOR))) {
    const shape = node as SVGGraphicsElement;
    const data = shapePathData(shape);
    if (!data) continue;
    const parsed = parsePathData(data);
    if (!parsed) continue;
    const bounds = computePathBounds(parsed);
    const { normalized, offsetX, offsetY, width, height } = normalizePathOrigin(transformPath(parsed, matrix));
    const d = serializePathData(normalized);
    if (!d) continue;
    const cs = getComputedStyle(shape);
    const paintCtx: SvgPaintContext = {
      matrix,
      preBox: {
        x: bounds.minX,
        y: bounds.minY,
        width: Math.max(0, bounds.maxX - bounds.minX),
        height: Math.max(0, bounds.maxY - bounds.minY)
      },
      postBox: { x: offsetX, y: offsetY, width, height }
    };
    const style = shapeStyle(cs, scale, svg, report, 1, paintCtx);
    out.push({
      tag: shape.tagName.toLowerCase(),
      order: 0,
      box: { x: origin.x + offsetX, y: origin.y + offsetY, width, height },
      d,
      ...style
    });
  }
  return out;
}

function svgElementMatrix(el: Element): DOMMatrix | null {
  const anim = (el as SVGGraphicsElement).transform;
  const consolidated = anim?.baseVal?.consolidate?.();
  if (!consolidated) return null;
  const m = consolidated.matrix;
  return new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f]);
}

function mergeEditablePaths(paths: readonly EditablePath[]): EditablePath {
  const anchors: Array<Pt & { m?: true }> = [];
  const segments: EditablePath["segments"] = [];
  for (const p of paths) {
    if (p.anchors.length === 0) continue;
    const base = anchors.length;
    for (let i = 0; i < p.anchors.length; i++) {
      const pt = p.anchors[i];
      if (i === 0 && base > 0) anchors.push({ x: pt.x, y: pt.y, m: true });
      else anchors.push(pt.m ? { x: pt.x, y: pt.y, m: true } : { x: pt.x, y: pt.y });
    }
    for (const s of p.segments) {
      segments.push({ ...s, a: s.a + base, b: s.b + base });
    }
    const lastSeg = p.segments[p.segments.length - 1];
    const closedInline = Boolean(lastSeg && (lastSeg.zc || (lastSeg.kind === "line" && lastSeg.z)));
    if (p.closed && !closedInline && p.anchors.length > 1) {
      segments.push({ kind: "line", a: base + p.anchors.length - 1, b: base, z: true });
    }
  }
  return { anchors, segments, closed: false };
}

function extractClipShapes(
  clipEl: Element,
  host: Element,
  matrix: DOMMatrix,
  origin: { x: number; y: number }
): SvgShape[] {
  let baseMatrix = new DOMMatrix([matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f]);
  if ((clipEl.getAttribute("clipPathUnits") ?? "").trim() === "objectBoundingBox") {
    try {
      const bbox = (host as SVGGraphicsElement).getBBox?.();
      if (bbox && bbox.width > 0 && bbox.height > 0) {
        baseMatrix = baseMatrix.multiply(new DOMMatrix([bbox.width, 0, 0, bbox.height, bbox.x, bbox.y]));
      }
    } catch {
    }
  }
  const clipMat = svgElementMatrix(clipEl);
  if (clipMat) baseMatrix = baseMatrix.multiply(clipMat);

  const transformedPaths: EditablePath[] = [];
  let fillRule: "nonzero" | "evenodd" | undefined;
  for (const node of Array.from(clipEl.querySelectorAll(SHAPE_SELECTOR))) {
    const shape = node as SVGGraphicsElement;
    const data = shapePathData(shape);
    if (!data) continue;
    const parsed = parsePathData(data);
    if (!parsed) continue;
    const shapeMat = svgElementMatrix(shape);
    const m = shapeMat ? baseMatrix.multiply(shapeMat) : baseMatrix;
    transformedPaths.push(transformPath(parsed, m));
    const rule = (shape.getAttribute("clip-rule") ?? (typeof getComputedStyle === "function" ? getComputedStyle(shape).clipRule : "")).trim().toLowerCase();
    if (rule === "evenodd") fillRule = "evenodd";
  }
  if (transformedPaths.length === 0) return [];

  const combined = transformedPaths.length === 1 ? transformedPaths[0] : mergeEditablePaths(transformedPaths);
  const { normalized, offsetX, offsetY, width, height } = normalizePathOrigin(combined);
  const d = serializePathData(normalized);
  if (!d) return [];
  return [
    {
      tag: "path",
      order: 0,
      box: { x: origin.x + offsetX, y: origin.y + offsetY, width, height },
      d,
      fills: [{ type: "solid", color: "#000000" }],
      ...(fillRule ? { fillRule } : {})
    }
  ];
}

export function shapeToElement(
  id: string,
  shape: SvgShape,
  local: { x: number; y: number },
  name: string
): DesignElement {
  return {
    id,
    type: "path",
    name,
    x: local.x,
    y: local.y,
    width: shape.box.width,
    height: shape.box.height,
    d: shape.d,
    ...(shape.fills ? { fills: shape.fills } : {}),
    ...(shape.stroke ? { strokes: [shape.stroke] } : {}),
    ...(shape.fillRule ? { fillRule: shape.fillRule } : {}),
    ...(shape.opacity !== undefined ? { opacity: shape.opacity } : {}),
    ...(shape.effects ? { effects: shape.effects } : {})
  } as DesignElement;
}

export function shapeToElements(
  id: string,
  shape: SvgShape,
  local: { x: number; y: number },
  name: string
): DesignElement[] {
  const base = shapeToElement(id, shape, local, name);
  if (!shape.glowBlur) return [base];
  const glow = {
    ...base,
    id: createId("path"),
    name: `${name} / glow`,
    effects: [{ type: "layer-blur" as const, blur: shape.glowBlur, enabled: true }]
  } as DesignElement;
  return [glow, base];
}

function buildSvgGroupFrame(
  svgName: string,
  group: SvgEffectGroup,
  members: readonly SvgShape[],
  origin: { x: number; y: number }
): DesignElement {
  const round2 = (n: number): number => Math.round(n * 100) / 100;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of members) {
    minX = Math.min(minX, s.box.x - origin.x);
    minY = Math.min(minY, s.box.y - origin.y);
    maxX = Math.max(maxX, s.box.x - origin.x + s.box.width);
    maxY = Math.max(maxY, s.box.y - origin.y + s.box.height);
  }
  const gx = round2(minX);
  const gy = round2(minY);
  const gw = round2(Math.max(1, maxX - minX));
  const gh = round2(Math.max(1, maxY - minY));
  const children: DesignElement[] = [];
  if (group.maskShapes) {
    for (const ms of group.maskShapes) {
      const maskEl = shapeToElement(
        createId("path"),
        ms,
        { x: round2(ms.box.x - origin.x - gx), y: round2(ms.box.y - origin.y - gy) },
        `${svgName} / mask`
      );
      children.push({
        ...maskEl,
        isMask: true,
        ...(group.maskMode ? { maskMode: group.maskMode } : {})
      } as DesignElement);
    }
  }
  for (const s of members) {
    children.push(
      ...shapeToElements(
        createId("path"),
        s,
        { x: round2(s.box.x - origin.x - gx), y: round2(s.box.y - origin.y - gy) },
        `${svgName} / ${s.tag}`
      )
    );
  }
  return {
    id: createId("frame"),
    type: "frame",
    name: `${svgName} / g`,
    x: gx,
    y: gy,
    width: gw,
    height: gh,
    ...(group.effects ? { effects: group.effects } : {}),
    children
  } as DesignElement;
}

export function assembleSvgChildren(
  svgEl: SVGSVGElement,
  svgName: string,
  origin: { x: number; y: number },
  report: (property: string, value: string) => void
): DesignElement[] {
  const round2 = (n: number): number => Math.round(n * 100) / 100;
  const shapes = svgShapes(svgEl, origin, report);
  const texts = svgTexts(svgEl, origin, report);
  if (shapes.length === 0 && texts.length === 0) return [];

  const grouped = new Map<Element, { group: SvgEffectGroup; members: SvgShape[] }>();
  const items: Array<{ order: number; build: () => DesignElement[] }> = [];
  for (const shape of shapes) {
    if (shape.group) {
      let bucket = grouped.get(shape.group.key);
      if (!bucket) {
        bucket = { group: shape.group, members: [] };
        grouped.set(shape.group.key, bucket);
        items.push({
          order: shape.order,
          build: () => [buildSvgGroupFrame(svgName, bucket!.group, bucket!.members, origin)]
        });
      }
      bucket.members.push(shape);
      continue;
    }
    items.push({
      order: shape.order,
      build: () =>
        shapeToElements(
          createId("path"),
          shape,
          { x: round2(shape.box.x - origin.x), y: round2(shape.box.y - origin.y) },
          `${svgName} / ${shape.tag}`
        )
    });
  }
  for (const text of texts) {
    items.push({
      order: text.order,
      build: () => [
        svgTextToElement(
          createId("text"),
          text,
          { x: round2(text.box.x - origin.x), y: round2(text.box.y - origin.y) },
          `${svgName} / text`
        )
      ]
    });
  }
  return items
    .sort((a, b) => a.order - b.order)
    .flatMap((item) => item.build());
}
