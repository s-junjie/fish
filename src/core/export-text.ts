

import { DesignDocument, HtmlEmbedElement, TextElement } from "./dsl/types";
import { getActivePage } from "./dsl/document-ops";
import { emitEmbedPlaceholder } from "./export-embed-placeholder";
import { textDecorationCss, normalizeTextDecoration } from "./dsl/text-decoration";
import { findElementById } from "./geometry/tree-ops";
import type { TextMeasureSpan } from "./geometry/text-measure";
import { resolveDynamicLineHeight, resolveLetterSpacing } from "./compile";
import { maxFontSizeOf } from "./layout/text-sizing";
import { cssPaintOrder, paintLayerIndex, topPaint } from "./dsl/paint-stack";
import { parseFloodColor } from "./geometry/color-utils";
import { isGradientPaint } from "./geometry/gradient-utils";
import { resolveStack } from "./font-stack";
import {
  applyTextTransform,
  layoutTextRun,
  HAlign,
  VAlign,
  TextLayoutInput
} from "./text-layout";

const SVG_NS = "http://www.w3.org/2000/svg";

export { applyTextTransform };

interface TextShadowSpec {
  x: number;
  y: number;
  blur: number;
  color: string;
}

interface TextRun extends TextLayoutInput {
  fontStyle?: string;
  fontVariantNumeric?: string;
  fill: string;
  fillOpacity?: number;
  strokeColor?: string;
  strokeWidth?: number;
  textShadow?: string;
  textShadows?: TextShadowSpec[];
  textDecoration?: string;
  spans?: TextElement["spans"];
}

function parseCssTextShadows(raw: string | undefined): TextShadowSpec[] {
  if (!raw || raw === "none") return [];
  const out: TextShadowSpec[] = [];
  for (const part of raw.split(/,(?![^(]*\))/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const nums = trimmed.match(/-?\d+(?:\.\d+)?(?=px)/g);
    const colorMatch = trimmed.match(/rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}|[a-zA-Z]+$/);
    if (nums && nums.length >= 2) {
      out.push({
        x: parseFloat(nums[0]) || 0,
        y: parseFloat(nums[1]) || 0,
        blur: nums[2] ? parseFloat(nums[2]) || 0 : 0,
        color: colorMatch ? colorMatch[0] : "#000000"
      });
    }
  }
  return out;
}

function attachTextShadowFilter(
  clone: SVGSVGElement,
  textNode: SVGTextElement,
  run: TextRun,
  idIndex: number
): void {
  const shadows = run.textShadows;
  if (!shadows || shadows.length === 0) return;
  const doc = clone.ownerDocument ?? document;
  let defs = clone.querySelector("defs");
  if (!defs) {
    defs = doc.createElementNS(SVG_NS, "defs");
    clone.insertBefore(defs, clone.firstChild);
  }
  const filterId = `ts_filter_${idIndex}`;
  let maxReach = 0;
  for (const sh of shadows) {
    const reach = Math.max(Math.abs(sh.x), Math.abs(sh.y)) + Math.max(0, sh.blur) * 3;
    if (reach > maxReach) maxReach = reach;
  }
  const pad = Math.ceil(Math.max(maxReach, run.fontSize * 2, 64));
  const filter = doc.createElementNS(SVG_NS, "filter");
  filter.setAttribute("id", filterId);
  filter.setAttribute("filterUnits", "userSpaceOnUse");
  filter.setAttribute("x", String(run.x - pad));
  filter.setAttribute("y", String(run.y - pad));
  filter.setAttribute("width", String(Math.max(1, run.width) + pad * 2));
  filter.setAttribute("height", String(Math.max(1, run.height) + pad * 2));
  filter.setAttribute("color-interpolation-filters", "sRGB");

  const merge = doc.createElementNS(SVG_NS, "feMerge");
  for (let i = shadows.length - 1; i >= 0; i--) {
    const sh = shadows[i];
    const { floodColor, floodOpacity } = parseFloodColor(sh.color);
    const blurId = `ts_${i}_b`;
    const offId = `ts_${i}_o`;
    const floodId = `ts_${i}_f`;
    const colId = `ts_${i}_c`;

    const blurEl = doc.createElementNS(SVG_NS, "feGaussianBlur");
    blurEl.setAttribute("in", "SourceAlpha");
    blurEl.setAttribute("stdDeviation", String(Math.max(0, sh.blur) / 2));
    blurEl.setAttribute("result", blurId);
    filter.appendChild(blurEl);

    const offEl = doc.createElementNS(SVG_NS, "feOffset");
    offEl.setAttribute("in", blurId);
    offEl.setAttribute("dx", String(sh.x));
    offEl.setAttribute("dy", String(sh.y));
    offEl.setAttribute("result", offId);
    filter.appendChild(offEl);

    const floodEl = doc.createElementNS(SVG_NS, "feFlood");
    floodEl.setAttribute("flood-color", floodColor);
    floodEl.setAttribute("flood-opacity", String(floodOpacity));
    floodEl.setAttribute("result", floodId);
    filter.appendChild(floodEl);

    const compEl = doc.createElementNS(SVG_NS, "feComposite");
    compEl.setAttribute("in", floodId);
    compEl.setAttribute("in2", offId);
    compEl.setAttribute("operator", "in");
    compEl.setAttribute("result", colId);
    filter.appendChild(compEl);

    const node = doc.createElementNS(SVG_NS, "feMergeNode");
    node.setAttribute("in", colId);
    merge.appendChild(node);
  }
  const srcNode = doc.createElementNS(SVG_NS, "feMergeNode");
  srcNode.setAttribute("in", "SourceGraphic");
  merge.appendChild(srcNode);
  filter.appendChild(merge);
  defs.appendChild(filter);
  textNode.setAttribute("filter", `url(#${filterId})`);
}

export function convertForeignObjectsToSvg(clone: SVGSVGElement, doc: DesignDocument): void {
  const activePage = getActivePage(doc);
  const foreignObjects = Array.from(clone.querySelectorAll("foreignObject"));
  let textShadowSeq = 0;

  for (const fo of foreignObjects) {

    if (fo.getAttribute("data-tilt-fo") === "true") {
      const nested = fo.querySelector("div > svg");
      const elId = fo.closest("[data-element-id]")?.getAttribute("data-element-id") || "";
      if (nested) {
        const flat = fo.ownerDocument.createElementNS(SVG_NS, "g");
        flat.setAttribute("data-tilt-flat", elId);
        const divStyle = fo.querySelector("div")?.getAttribute("style") || "";
        if (divStyle) flat.setAttribute("data-tilt-style", divStyle);
        for (const attr of ["x", "y", "width", "height"] as const) {
          const v = fo.getAttribute(attr);
          if (v !== null) flat.setAttribute(`data-tilt-${attr}`, v);
        }
        while (nested.firstChild) flat.appendChild(nested.firstChild);
        fo.replaceWith(flat);
      } else {
        fo.remove();
      }
      continue;
    }

    const elId = fo.closest("[data-element-id]")?.getAttribute("data-element-id");
    const el = elId ? findElementById(activePage.children, elId) : null;

    if (el && el.type === "text") {
      const run = textRunFromElement(el as TextElement);
      alignTextPatternDef(clone, el as TextElement, run);
      fo.replaceWith(emitTextRun(run, clone, textShadowSeq++));
      continue;
    }

    if (el && el.type === "html") {
      fo.replaceWith(emitEmbedPlaceholder(el as HtmlEmbedElement));
      continue;
    }

    const nativeText = fo.querySelector("text");
    if (nativeText) {
      fo.replaceWith(nativeText);
      continue;
    }

    const run = textRunFromPaintedNode(fo);
    if (run) {
      fo.replaceWith(emitTextRun(run, clone, textShadowSeq++));
      continue;
    }

    fo.remove();
  }
}

function alignTextPatternDef(clone: SVGSVGElement, el: TextElement, run: TextRun): void {
  const id = /^url\(#([^)]+)\)$/.exec(run.fill)?.[1];
  if (!id || !id.startsWith("pat_")) return;
  const def = clone.querySelector(`[id="${id}"]`) as SVGElement | null;
  if (!def) return;
  if (def.tagName === "linearGradient") {
    for (const attr of ["x1", "y1", "x2", "y2"] as const) {
      const value = Number(def.getAttribute(attr) ?? 0);
      const shift = attr === "x1" || attr === "x2" ? el.x : el.y;
      def.setAttribute(attr, String(value + shift));
    }
    return;
  }
  def.setAttribute("x", String(Number(def.getAttribute("x") ?? 0) + el.x));
  def.setAttribute("y", String(Number(def.getAttribute("y") ?? 0) + el.y));
}

function textRunFromElement(textEl: TextElement): TextRun {
  const fontSize = textEl.style?.fontSize || 24;

  const topFill = topPaint(textEl.fills || []);
  const fillDisabled = textEl.fillEnabled === false;
  let fill = "none";
  if (topFill && !fillDisabled) {
    if (topFill.type === "solid") fill = topFill.color;
    else if (isGradientPaint(topFill)) {
      fill = `url(#grad_fill_${textEl.id}_${paintLayerIndex(textEl.fills, topFill, 0)})`;
    } else if (topFill.type === "pattern") {
      fill = `url(#pat_${textEl.id}_${paintLayerIndex(textEl.fills, topFill, 0)})`;
    }
  }

  const allStrokes = (textEl as any).strokes || [];
  const activeStroke = allStrokes.find((s: any) => s && s.enabled !== false && s.width > 0);

  const textShadowEffects = cssPaintOrder(
    (textEl.effects || []).filter(
      (ef) => ef.enabled !== false && ef.type === "drop-shadow"
    )
  );
  let textShadow = textEl.style?.textShadow;
  let textShadows: TextShadowSpec[] = [];
  if (textShadowEffects.length > 0) {
    textShadows = textShadowEffects.map((ef: any) => ({
      x: Number(ef.offset?.x) || 0,
      y: Number(ef.offset?.y) || 0,
      blur: Number(ef.blur) || 0,
      color: ef.color || "#000000"
    }));
    textShadow = textShadows
      .map((sh) => `${sh.x}px ${sh.y}px ${sh.blur}px ${sh.color}`)
      .join(", ");
  } else if (textShadow) {
    textShadows = parseCssTextShadows(textShadow);
  }

  return {
    content: textEl.content || "",
    x: textEl.x,
    y: textEl.y,
    width: textEl.width,
    height: textEl.height,
    fontSize,
    fontFamily: resolveStack(textEl.style?.fontFamily),
    fontWeight: String(textEl.style?.fontWeight || 400),
    lineHeight: resolveDynamicLineHeight(maxFontSizeOf(textEl.style, textEl.spans), textEl.style?.lineHeight),
    letterSpacing: resolveLetterSpacing(fontSize, textEl.style?.letterSpacing),
    textTransform: textEl.style?.textTransform && textEl.style.textTransform !== "none"
      ? textEl.style.textTransform
      : undefined,
    fontStyle: textEl.style?.fontStyle === "italic" ? "italic" : undefined,
    fontVariantNumeric:
      textEl.style?.fontVariantNumeric && textEl.style.fontVariantNumeric !== "normal"
        ? textEl.style.fontVariantNumeric
        : undefined,
    maxLines: textEl.style?.maxLines,
    textOverflow: textEl.style?.textOverflow,
    noSoftWrap: textEl.noSoftWrap === true || textEl.sizing?.width === "max-content",
    spanMetrics: measureSpansOf(textEl.spans, fontSize),
    align: (textEl.style?.align as HAlign) || "left",
    verticalAlign: (textEl.style?.verticalAlign as VAlign) || "top",
    fill,
    strokeColor: activeStroke
      ? activeStroke.paint?.type === "pattern"
        ? `url(#pat_stroke_${textEl.id}_${paintLayerIndex(allStrokes, activeStroke, 0)})`
        : isGradientPaint(activeStroke.paint)
          ? `url(#grad_stroke_${textEl.id}_${paintLayerIndex(allStrokes, activeStroke, 0)})`
          : activeStroke.color ||
            (activeStroke.paint?.type === "solid" ? activeStroke.paint.color : undefined) ||
            "#FFFFFF"
      : undefined,
    strokeWidth: activeStroke ? activeStroke.width || 1 : undefined,
    textShadow,
    ...(textShadows.length > 0 ? { textShadows } : {}),

    textDecoration:
      textEl.spans && textEl.spans.length > 0
        ? undefined
        : textDecorationCss(textEl.style?.textDecoration),
    spans: textEl.spans?.map((span) => {

      const own = span.style?.textDecoration;
      if (own || !textEl.style?.textDecoration) return span;
      return { ...span, style: { ...(span.style ?? {}), textDecoration: textEl.style.textDecoration } };
    })
  };
}

const PX_VALUE = /^-?[\d.]+px$/;

function measureSpansOf(spans: TextElement["spans"], baseSize: number): TextMeasureSpan[] | undefined {
  if (!spans || spans.length === 0) return undefined;
  return spans.map((span) => ({
    text: span.text,
    style: span.style
      ? {
          ...(span.style.fontFamily ? { fontFamily: span.style.fontFamily } : {}),
          ...(span.style.fontSize ? { fontSize: span.style.fontSize } : {}),
          ...(span.style.fontWeight !== undefined ? { fontWeight: span.style.fontWeight } : {}),
          ...(span.style.fontStyle ? { fontStyle: span.style.fontStyle } : {}),
          ...(span.style.letterSpacing !== undefined
            ? { letterSpacing: resolveLetterSpacing(span.style.fontSize ?? baseSize, span.style.letterSpacing) }
            : {})
        }
      : undefined
  }));
}

function spansFromPainted(root: Element): { content: string; spans?: TextElement["spans"] } {
  const spans: NonNullable<TextElement["spans"]> = [];
  const push = (text: string, style?: NonNullable<TextElement["spans"]>[number]["style"]) => {
    if (!text) return;
    const last = spans[spans.length - 1];
    if (last && sameRunStyle(last.style, style)) {
      last.text += text;
      return;
    }
    spans.push(style ? { text, style } : { text });
  };

  for (const node of Array.from(root.childNodes)) {
    if (node.nodeType === 3) {
      push(node.textContent ?? "");
      continue;
    }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const inline = parseInlineStyle(el);
    const style: NonNullable<TextElement["spans"]>[number]["style"] = {};
    const size = parseFloat(inline["font-size"]);
    if (Number.isFinite(size) && size > 0) style.fontSize = size;
    if (inline["font-family"]) style.fontFamily = inline["font-family"];
    const weight = inline["font-weight"];
    if (weight) {
      style.fontWeight = /^\d+$/.test(weight) ? parseInt(weight, 10) : weight === "bold" ? "bold" : "normal";
    }
    if (inline["font-style"] === "italic" || inline["font-style"] === "normal") {
      style.fontStyle = inline["font-style"];
    }
    const tracking = parseFloat(inline["letter-spacing"]);
    if (Number.isFinite(tracking)) style.letterSpacing = tracking;
    if (inline["color"]) style.color = inline["color"];
    const decoration = normalizeTextDecoration(inline["text-decoration"], { keepEmpty: true });
    if (decoration) style.textDecoration = decoration;
    push(el.textContent ?? "", Object.keys(style).length > 0 ? style : undefined);
  }

  const content = spans.map((span) => span.text).join("");

  return { content, spans: spans.some((span) => span.style) ? spans : undefined };
}

function sameRunStyle(a?: NonNullable<TextElement["spans"]>[number]["style"], b?: NonNullable<TextElement["spans"]>[number]["style"]): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    a.fontWeight === b.fontWeight &&
    a.fontStyle === b.fontStyle &&
    a.letterSpacing === b.letterSpacing &&
    a.color === b.color &&
    (a.textDecoration ?? []).join() === (b.textDecoration ?? []).join()
  );
}

function numAttr(el: Element, name: string): number {
  const n = parseFloat(el.getAttribute(name) || "");
  return Number.isFinite(n) ? n : 0;
}

function parseInlineStyle(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  const attr = el.getAttribute("style");
  if (!attr) return out;
  for (const decl of attr.split(";")) {
    const sep = decl.indexOf(":");
    if (sep <= 0) continue;
    out[decl.slice(0, sep).trim().toLowerCase()] = decl.slice(sep + 1).trim();
  }
  return out;
}

function textRunFromPaintedNode(fo: Element): TextRun | null {
  const painted = fo.firstElementChild;
  if (!painted) return null;

  const style = parseInlineStyle(painted);

  if (style["backdrop-filter"] || style["-webkit-backdrop-filter"]) return null;
  const fontSize = parseFloat(style["font-size"]) || 24;

  const declared = style["line-height"];
  const lineHeight = declared
    ? PX_VALUE.test(declared)
      ? parseFloat(declared)
      : parseFloat(declared) * fontSize
    : resolveDynamicLineHeight(fontSize, undefined);

  const innerNode = painted.firstElementChild;
  const innerStyle = innerNode ? parseInlineStyle(innerNode) : {};

  const paintedRuns = innerNode ? spansFromPainted(innerNode) : { content: painted.textContent || "" };

  const attr = (name: string): string | null => fo.getAttribute(name) ?? painted.getAttribute(name);
  const fill = attr("data-text-fill") || style["color"] || innerStyle["color"] || "none";
  const fillOpacity = parseFloat(attr("data-text-opacity") || "") || undefined;
  let strokeColor = attr("data-text-stroke") || undefined;
  let strokeWidth = parseFloat(attr("data-text-stroke-width") || "") || undefined;
  if (!strokeColor) {
    const webkitStroke = style["-webkit-text-stroke"];
    const m = webkitStroke ? /^([\d.]+)px\s+(.+)$/.exec(webkitStroke) : null;
    if (m) {
      strokeWidth = parseFloat(m[1]);
      strokeColor = m[2];
    }
  }

  const clampRaw = parseInt(innerStyle["-webkit-line-clamp"] || style["-webkit-line-clamp"] || "", 10);
  const singleLine =
    innerStyle["white-space"] === "nowrap" || style["white-space"] === "nowrap";
  const maxLines = Number.isFinite(clampRaw) && clampRaw > 0 ? clampRaw : singleLine ? 1 : undefined;

  const noSoftWrap =
    innerStyle["text-wrap"] === "nowrap" || style["text-wrap"] === "nowrap";
  const overflowRaw = innerStyle["text-overflow"] || style["text-overflow"];

  const justify = style["justify-content"];
  const textShadowRaw = style["text-shadow"] || attr("data-text-shadow") || undefined;
  const textShadows = parseCssTextShadows(textShadowRaw);
  return {
    content: paintedRuns.content,
    ...(paintedRuns.spans ? { spans: paintedRuns.spans, spanMetrics: measureSpansOf(paintedRuns.spans, fontSize) } : {}),
    x: numAttr(fo, "x"),
    y: numAttr(fo, "y"),
    width: numAttr(fo, "width"),
    height: numAttr(fo, "height"),
    fontSize,
    fontFamily: resolveStack(style["font-family"]),
    fontWeight: style["font-weight"] || "400",
    lineHeight,
    letterSpacing: parseFloat(style["letter-spacing"]) || 0,
    textTransform: style["text-transform"] && style["text-transform"] !== "none"
      ? style["text-transform"]
      : undefined,
    fontStyle: style["font-style"] === "italic" ? "italic" : undefined,
    fontVariantNumeric:
      style["font-variant-numeric"] && style["font-variant-numeric"] !== "normal"
        ? style["font-variant-numeric"]
        : undefined,
    maxLines,
    noSoftWrap: noSoftWrap || undefined,
    textOverflow: overflowRaw === "ellipsis" ? "ellipsis" : overflowRaw === "clip" ? "clip" : undefined,
    align: (style["text-align"] as HAlign) || "left",
    verticalAlign: justify === "center" ? "middle" : justify === "flex-end" ? "bottom" : "top",
    fill,
    fillOpacity,
    strokeColor,
    strokeWidth,
    textShadow: textShadowRaw,
    ...(textShadows.length > 0 ? { textShadows } : {}),

    textDecoration: paintedRuns.spans
      ? undefined
      : style["text-decoration"] && style["text-decoration"] !== "none"
        ? style["text-decoration"]
        : undefined
  };
}

function emitTextRun(run: TextRun, clone?: SVGSVGElement, shadowSeq = 0): SVGTextElement {

  const { lines, lineRanges, lineSources, startX, startY, baselineOffset, textAnchor, placement } = layoutTextRun(run);

  const placeLine = (node: SVGElement, idx: number) => {
    const p = placement(idx);
    node.setAttribute("x", String(p.x));
    node.setAttribute("dy", p.dy);
    if (p.textLength !== undefined) {
      node.setAttribute("textLength", String(p.textLength));
      node.setAttribute("lengthAdjust", p.lengthAdjust!);
    }
  };

  const textNode = document.createElementNS(SVG_NS, "text");
  textNode.setAttribute("xml:space", "preserve");

  textNode.setAttribute("x", String(startX));
  textNode.setAttribute("y", String(startY + baselineOffset));
  textNode.setAttribute("font-family", run.fontFamily);
  textNode.setAttribute("font-size", `${run.fontSize}px`);
  textNode.setAttribute("font-weight", String(run.fontWeight));
  if (run.fontStyle) textNode.setAttribute("font-style", run.fontStyle);
  if (run.fontVariantNumeric) textNode.setAttribute("font-variant-numeric", run.fontVariantNumeric);
  if (run.letterSpacing) textNode.setAttribute("letter-spacing", `${run.letterSpacing}px`);
  textNode.setAttribute("text-anchor", textAnchor);
  textNode.setAttribute("dominant-baseline", "alphabetic");
  textNode.setAttribute("fill", run.fill);
  if (run.fillOpacity !== undefined && run.fillOpacity < 1) {
    textNode.setAttribute("fill-opacity", String(run.fillOpacity));
  }
  if (run.strokeColor && run.strokeWidth) {
    textNode.setAttribute("stroke", run.strokeColor);
    textNode.setAttribute("stroke-width", String(run.strokeWidth));
  }
  if (clone && run.textShadows && run.textShadows.length > 0) {
    attachTextShadowFilter(clone, textNode, run, shadowSeq);
  } else if (run.textShadow) {
    textNode.setAttribute("style", `text-shadow: ${run.textShadow}`);
  }
  if (run.textDecoration && run.textDecoration !== "none") {
    textNode.setAttribute("text-decoration", run.textDecoration);
  }

  if (run.spans && run.spans.length > 0) {
    let charOffset = 0;
    const spanIntervals = run.spans.map((s) => {
      const start = charOffset;
      const end = charOffset + s.text.length;
      charOffset = end;
      return { span: s, start, end };
    });

    const spanIndexAt = (sourceIndex: number): number => {
      for (let i = 0; i < spanIntervals.length; i++) {
        const si = spanIntervals[i];
        if (sourceIndex >= si.start && sourceIndex < si.end) return i;
      }
      return -1;
    };

    lines.forEach((lineText, idx) => {
      const lineTspan = document.createElementNS(SVG_NS, "tspan");
      placeLine(lineTspan, idx);

      const { start: currentLineStart, end: currentLineEnd } = lineRanges[idx] ?? {
        start: 0,
        end: lineText.length
      };

      const sources = lineSources?.[idx];
      const sourceOf = (i: number) => (sources ? sources[i] ?? currentLineEnd : currentLineStart + i);

      const chunks: { text: string; spanIndex: number }[] = [];
      for (let i = 0; i < lineText.length; i++) {
        const at = spanIndexAt(sourceOf(i));
        const last = chunks[chunks.length - 1];
        if (last && last.spanIndex === at) last.text += lineText[i];
        else chunks.push({ text: lineText[i], spanIndex: at });
      }

      if (chunks.some((chunk) => chunk.spanIndex !== -1)) {
        for (const chunk of chunks) {
          const subTspan = document.createElementNS(SVG_NS, "tspan");
          subTspan.textContent = chunk.text;
          const s = chunk.spanIndex === -1 ? undefined : spanIntervals[chunk.spanIndex].span.style;
          if (!s) {
            lineTspan.appendChild(subTspan);
            continue;
          }
          if (s.fontFamily) subTspan.setAttribute("font-family", resolveStack(s.fontFamily));
          if (s.fontSize) subTspan.setAttribute("font-size", `${s.fontSize}px`);
          if (s.fontWeight) subTspan.setAttribute("font-weight", String(s.fontWeight));
          if (s.fontStyle) subTspan.setAttribute("font-style", s.fontStyle);
          if (s.letterSpacing !== undefined)
            subTspan.setAttribute("letter-spacing", `${resolveLetterSpacing(s.fontSize ?? run.fontSize, s.letterSpacing)}px`);
          if (s.color) subTspan.setAttribute("fill", s.color);
          const spanDecoration = textDecorationCss(s.textDecoration);
          if (spanDecoration) subTspan.setAttribute("text-decoration", spanDecoration);
          lineTspan.appendChild(subTspan);
        }
      } else {
        lineTspan.textContent = lineText || "\u00A0";
      }

      textNode.appendChild(lineTspan);
    });
  } else {
    lines.forEach((lineText, idx) => {
      const tspan = document.createElementNS(SVG_NS, "tspan");
      placeLine(tspan, idx);
      tspan.textContent = lineText || "\u00A0";
      textNode.appendChild(tspan);
    });
  }

  return textNode;
}
