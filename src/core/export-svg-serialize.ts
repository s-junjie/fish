import type {
  DesignDocument,
  DesignElement,
  DropShadowEffect,
  ImagePaint,
  InnerShadowEffect,
  LayerBlurEffect,
  Paint,
  PathElement,
  TextElement
} from "./dsl/types";
import { getActivePage } from "./dsl/document-ops";
import { staticExportUrlOf } from "./dsl/interactions";
import { effectiveDecoration } from "./dsl/text-decoration";
import { resolveDynamicLineHeight, resolveLetterSpacing } from "./compile";
import { resolveStack } from "./font-stack";
import {
  calcLinearGradientCoords,
  calcRadialGradientCoords,
  getGradientStops,
  isGradientPaint
} from "./geometry/gradient-utils";
import { assetNaturalSize, croppedPlacement } from "./geometry/image-crop";
import { focalAnchor } from "./geometry/image-fit";
import type { Matrix2D } from "./geometry/matrix";
import { onPathRunSpans, onPathRunText } from "./geometry/on-path";
import { resolvePageExportBounds } from "./geometry/page-bounds";
import { resolveSolidPaintBlend } from "./geometry/paint-blend";
import { strokeDashAttrs } from "./geometry/stroke-utils";
import { compileVectorNetwork } from "./geometry/vector-network";
import { layoutTextRun, type HAlign, type VAlign } from "./text-layout";
import { compileRenderScene, type RenderNode, type RenderScene } from "./engine/scene-graph";
import { selectExportIndices } from "./engine/canvas2d-export";
import { shaderFallbackColor } from "./shader/fallback";
import type { ExportBounds, ExportOptions } from "./export";

type LinearGradientPaint = Extract<Paint, { type: "linear-gradient" }>;
type RadialGradientPaint = Extract<Paint, { type: "radial-gradient" }>;

export interface SvgSerializeExtras {
  bakedBackdrops?: ReadonlyMap<string, string>;
  bakedHtmlEmbeds?: ReadonlyMap<string, string>;
  bakedShaders?: ReadonlyMap<string, string>;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function num(v: number): string {
  if (!Number.isFinite(v)) return "0";
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
}

function matrixAttr(m: Matrix2D): string {
  if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0) return "";
  return ` transform="matrix(${num(m.a)} ${num(m.b)} ${num(m.c)} ${num(m.d)} ${num(m.e)} ${num(m.f)})"`;
}

function buildLinearGradientDef(id: string, p: LinearGradientPaint, box: { width: number; height: number }): string {
  const coords = calcLinearGradientCoords(p, box);
  const stops = getGradientStops(p);
  const stopXml = stops
    .map((s) => `<stop offset="${num(s.offset * 100)}%" stop-color="${esc(s.color)}"/>`)
    .join("");
  return `<linearGradient id="${esc(id)}" x1="${esc(coords.x1)}" y1="${esc(coords.y1)}" x2="${esc(coords.x2)}" y2="${esc(coords.y2)}">${stopXml}</linearGradient>`;
}

function buildRadialGradientDef(id: string, p: RadialGradientPaint): string {
  const coords = calcRadialGradientCoords(p);
  const stops = getGradientStops(p);
  const stopXml = stops
    .map((s) => `<stop offset="${num(s.offset * 100)}%" stop-color="${esc(s.color)}"/>`)
    .join("");
  const gtAttr = coords.gradientTransform ? ` gradientTransform="${esc(coords.gradientTransform)}"` : "";
  return `<radialGradient id="${esc(id)}" cx="${esc(coords.cx)}" cy="${esc(coords.cy)}" r="${esc(coords.r)}"${gtAttr}>${stopXml}</radialGradient>`;
}

function buildPatternGradientDef(id: string, p: Paint): string {
  const stops = getGradientStops(p);
  const baseColor = stops[stops.length - 1]?.color || ("to" in p && typeof p.to === "string" ? p.to : "#000000");
  const innerColor = stops[0]?.color || ("from" in p && typeof p.from === "string" ? p.from : "#ffffff");
  return `<pattern id="${esc(id)}" patternUnits="objectBoundingBox" width="1" height="1" viewBox="0 0 1 1"><rect width="1" height="1" fill="${esc(baseColor)}"/><polygon points="0.5,0 1,0.5 0.5,1 0,0.5" fill="${esc(innerColor)}"/></pattern>`;
}

function buildEffectFilterDef(id: string, node: RenderNode): string | null {
  const drops = node.effects.filter((e): e is DropShadowEffect => e.type === "drop-shadow" && e.enabled !== false);
  const inners = node.effects.filter((e): e is InnerShadowEffect => e.type === "inner-shadow" && e.enabled !== false);
  const blur = node.effects.find((e): e is LayerBlurEffect => e.type === "layer-blur" && e.enabled !== false);
  if (drops.length === 0 && inners.length === 0 && !blur) return null;

  const parts: string[] = [];
  let cur = "SourceGraphic";

  if (blur && blur.blur > 0) {
    parts.push(`<feGaussianBlur in="${cur}" stdDeviation="${num(blur.blur / 2)}" result="b0"/>`);
    cur = "b0";
  }

  drops.forEach((sh, i) => {
    const ox = Number(sh.offset?.x) || 0;
    const oy = Number(sh.offset?.y) || 0;
    const std = Math.max(0, (Number(sh.blur) || 0) / 2);
    const col = esc(sh.color || "rgba(0,0,0,0.25)");
    parts.push(
      `<feDropShadow in="${cur}" dx="${num(ox)}" dy="${num(oy)}" stdDeviation="${num(std)}" flood-color="${col}" result="ds${i}"/>`
    );
    cur = `ds${i}`;
  });

  inners.forEach((sh, i) => {
    const ox = Number(sh.offset?.x) || 0;
    const oy = Number(sh.offset?.y) || 0;
    const std = Math.max(0, (Number(sh.blur) || 0) / 2);
    const col = esc(sh.color || "rgba(0,0,0,0.25)");
    parts.push(
      `<feOffset in="${cur}" dx="${num(ox)}" dy="${num(oy)}" result="io${i}"/>` +
        `<feGaussianBlur in="io${i}" stdDeviation="${num(std)}" result="ib${i}"/>` +
        `<feComposite in="ib${i}" in2="${cur}" operator="arithmetic" k2="-1" k3="1" result="is${i}"/>` +
        `<feFlood flood-color="${col}" result="ic${i}"/>` +
        `<feComposite in="ic${i}" in2="is${i}" operator="in" result="im${i}"/>` +
        `<feComposite in="im${i}" in2="${cur}" operator="over" result="ir${i}"/>`
    );
    cur = `ir${i}`;
  });

  return `<filter id="${esc(id)}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">${parts.join("")}</filter>`;
}

interface SerializeState {
  defs: string[];
  defIds: Set<string>;
  scene: RenderScene;
  doc: DesignDocument;
  extras?: SvgSerializeExtras;
  nextId: number;
}

function addDef(st: SerializeState, id: string, xml: string): string {
  if (!st.defIds.has(id)) {
    st.defIds.add(id);
    st.defs.push(xml);
  }
  return id;
}

function resolvePaintAttr(
  st: SerializeState,
  paint: Paint,
  node: RenderNode,
  kind: "fill" | "stroke",
  index: number
): string | null {
  if (paint.type === "solid") return paint.color;
  const baseId = `grad_${kind}_${node.id}${index > 0 ? `_${index}` : ""}`;
  if (paint.type === "linear-gradient") {
    addDef(st, baseId, buildLinearGradientDef(baseId, paint, { width: node.width, height: node.height }));
    return `url(#${baseId})`;
  }
  if (paint.type === "radial-gradient") {
    addDef(st, baseId, buildRadialGradientDef(baseId, paint));
    return `url(#${baseId})`;
  }
  if (isGradientPaint(paint)) {
    addDef(st, baseId, buildPatternGradientDef(baseId, paint));
    return `url(#${baseId})`;
  }
  if (paint.type === "pattern") {
    return paint.foreground || "#000000";
  }
  if (paint.type === "shader") {
    return shaderFallbackColor(paint, st.doc.shaders);
  }
  return null;
}

function serializeImageFill(
  st: SerializeState,
  node: RenderNode,
  fill: ImagePaint,
  pathD: string,
  fillRule: CanvasFillRule,
  opacity: number
): string {
  const uri = st.scene.assetUriById.get(fill.assetId);
  if (!uri) return "";
  const clipId = `ic_${st.nextId++}`;
  addDef(
    st,
    clipId,
    `<clipPath id="${clipId}"><path d="${esc(pathD)}"${fillRule === "evenodd" ? ' clip-rule="evenodd"' : ""}/></clipPath>`
  );
  const w = Math.max(1, node.width);
  const h = Math.max(1, node.height);
  const opAttr = opacity < 1 ? ` opacity="${num(opacity)}"` : "";
  const fit = fill.fit || "cover";

  if (fit === "crop") {
    const asset = (st.doc.assets || []).find((a) => a.id === fill.assetId);
    const natural = assetNaturalSize(asset);
    const placement = croppedPlacement(fill, { width: w, height: h }, natural);
    if (placement && natural) {
      return `<g clip-path="url(#${clipId})"${opAttr}><image href="${esc(uri)}" x="0" y="0" width="${num(natural.width)}" height="${num(natural.height)}" preserveAspectRatio="none" transform="${esc(placement.transform)}"/></g>`;
    }
  }

  const anchor = focalAnchor(fill.focalPoint);
  const xAlign = anchor.x < 0.33 ? "xMin" : anchor.x > 0.67 ? "xMax" : "xMid";
  const yAlign = anchor.y < 0.33 ? "YMin" : anchor.y > 0.67 ? "YMax" : "YMid";
  const par =
    fit === "fill" ? "none" : fit === "contain" ? `${xAlign}${yAlign} meet` : `${xAlign}${yAlign} slice`;
  return `<g clip-path="url(#${clipId})"${opAttr}><image href="${esc(uri)}" x="0" y="0" width="${num(w)}" height="${num(h)}" preserveAspectRatio="${par}"/></g>`;
}

function serializeFills(
  st: SerializeState,
  node: RenderNode,
  pathD: string,
  fillRule: CanvasFillRule,
  fills: readonly Paint[]
): string {
  const out: string[] = [];
  const ruleAttr = fillRule === "evenodd" ? ' fill-rule="evenodd"' : "";
  for (let i = 0; i < fills.length; i++) {
    const fill = fills[i];
    if (!fill || fill.enabled === false) continue;
    const resolved = resolveSolidPaintBlend(fill, fills, false, false);
    if (resolved.opacity <= 0.001) continue;
    if (fill.type === "image") {
      out.push(serializeImageFill(st, node, fill, pathD, fillRule, resolved.opacity));
      continue;
    }
    if (fill.type === "shader") {
      const baked = st.extras?.bakedShaders?.get(`${node.id}:${i}`);
      if (baked) {
        const clipId = `sh_${st.nextId++}`;
        addDef(
          st,
          clipId,
          `<clipPath id="${clipId}"><path d="${esc(pathD)}"${fillRule === "evenodd" ? ' clip-rule="evenodd"' : ""}/></clipPath>`
        );
        const opAttr = resolved.opacity < 1 ? ` opacity="${num(resolved.opacity)}"` : "";
        const bmAttr =
          resolved.blendMode && resolved.blendMode !== "normal"
            ? ` style="mix-blend-mode:${esc(resolved.blendMode)}"`
            : "";
        out.push(
          `<g clip-path="url(#${clipId})"${opAttr}${bmAttr}><image href="${esc(baked)}" x="0" y="0" width="${num(Math.max(1, node.width))}" height="${num(Math.max(1, node.height))}" preserveAspectRatio="none"/></g>`
        );
        continue;
      }
    }
    const val =
      fill.type === "solid"
        ? resolved.fillVal ?? fill.color
        : resolvePaintAttr(st, fill, node, "fill", i);
    if (!val) continue;
    const opAttr = resolved.opacity < 1 ? ` fill-opacity="${num(resolved.opacity)}"` : "";
    const bmAttr =
      resolved.blendMode && resolved.blendMode !== "normal"
        ? ` style="mix-blend-mode:${esc(resolved.blendMode)}"`
        : "";
    out.push(`<path d="${esc(pathD)}" fill="${esc(val)}"${ruleAttr}${opAttr}${bmAttr}/>`);
  }
  return out.join("");
}

function serializeStrokes(
  st: SerializeState,
  node: RenderNode,
  pathD: string,
  fillRule: CanvasFillRule
): string {
  const out: string[] = [];
  for (let i = 0; i < node.strokes.length; i++) {
    const s = node.strokes[i];
    if (!s || s.enabled === false) continue;
    const sw = Number(s.width) || 0;
    if (sw <= 0) continue;
    const baseOp = typeof s.opacity === "number" ? s.opacity : 1;
    const resolvedPaint = s.paint ? resolveSolidPaintBlend(s.paint, [s.paint], false, false) : null;
    const op = resolvedPaint ? baseOp * resolvedPaint.opacity : baseOp;
    if (op <= 0.001) continue;

    const strokeVal = s.paint
      ? s.paint.type === "solid"
        ? resolvedPaint?.fillVal ?? s.paint.color
        : resolvePaintAttr(st, s.paint, node, "stroke", i) ?? s.color ?? "#000000"
      : s.color || "#000000";

    const dash = strokeDashAttrs(s);
    const attrs: string[] = [
      `fill="none"`,
      `stroke="${esc(strokeVal)}"`,
      `stroke-width="${num(s.align === "inside" || s.align === "outside" ? sw * 2 : sw)}"`
    ];
    if (op < 1) attrs.push(`stroke-opacity="${num(op)}"`);
    if (dash.strokeDasharray) attrs.push(`stroke-dasharray="${esc(dash.strokeDasharray)}"`);
    if (dash.strokeDashoffset) attrs.push(`stroke-dashoffset="${esc(String(dash.strokeDashoffset))}"`);
    if (dash.strokeLinecap) attrs.push(`stroke-linecap="${esc(dash.strokeLinecap)}"`);
    if (dash.strokeLinejoin) attrs.push(`stroke-linejoin="${esc(dash.strokeLinejoin)}"`);
    if (dash.strokeMiterlimit !== undefined) attrs.push(`stroke-miterlimit="${num(dash.strokeMiterlimit)}"`);

    if (s.align === "inside") {
      const clipId = `si_${st.nextId++}`;
      addDef(
        st,
        clipId,
        `<clipPath id="${clipId}"><path d="${esc(pathD)}"${fillRule === "evenodd" ? ' clip-rule="evenodd"' : ""}/></clipPath>`
      );
      out.push(`<g clip-path="url(#${clipId})"><path d="${esc(pathD)}" ${attrs.join(" ")}/></g>`);
    } else if (s.align === "outside") {
      const maskId = `so_${st.nextId++}`;
      const pad = sw * 2 + 16;
      addDef(
        st,
        maskId,
        `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${num(-pad)}" y="${num(-pad)}" width="${num(node.width + pad * 2)}" height="${num(node.height + pad * 2)}"><rect x="${num(-pad)}" y="${num(-pad)}" width="${num(node.width + pad * 2)}" height="${num(node.height + pad * 2)}" fill="#ffffff"/><path d="${esc(pathD)}" fill="#000000"${fillRule === "evenodd" ? ' fill-rule="evenodd"' : ""}/></mask>`
      );
      out.push(`<g mask="url(#${maskId})"><path d="${esc(pathD)}" ${attrs.join(" ")}/></g>`);
    } else {
      out.push(`<path d="${esc(pathD)}" ${attrs.join(" ")}/>`);
    }
  }
  return out.join("");
}

function serializeSpanSegmentsForLine(
  el: TextElement,
  lineText: string,
  range: { start: number; end: number },
  sources: number[] | undefined,
  baseSize: number
): string {
  const spans = el.spans ?? [];
  const baseDec = el.style?.textDecoration;
  const parts: string[] = [];

  const emitSeg = (slice: string, ss: (typeof spans)[number]["style"]) => {
    if (!slice) return;
    const attrs: string[] = [];
    if (ss?.color) attrs.push(`fill="${esc(ss.color)}"`);
    const sz = ss?.fontSize ?? baseSize;
    if (ss?.fontSize) attrs.push(`font-size="${num(ss.fontSize)}"`);
    if (ss?.fontWeight !== undefined) attrs.push(`font-weight="${esc(String(ss.fontWeight))}"`);
    if (ss?.fontStyle) attrs.push(`font-style="${esc(ss.fontStyle)}"`);
    if (ss?.fontFamily) attrs.push(`font-family="${esc(resolveStack(ss.fontFamily))}"`);
    if (ss?.letterSpacing !== undefined) {
      const ls = resolveLetterSpacing(sz, ss.letterSpacing);
      attrs.push(`letter-spacing="${num(ls)}px"`);
    }
    const dec = effectiveDecoration(ss?.textDecoration, baseDec);
    if (dec && dec.length > 0) {
      attrs.push(`text-decoration="${esc(dec.join(" "))}"`);
    }
    parts.push(`<tspan${attrs.length ? " " + attrs.join(" ") : ""}>${esc(slice)}</tspan>`);
  };

  if (sources && sources.length > 0) {
    const spanRanges: Array<{ start: number; end: number; style: (typeof spans)[number]["style"] }> = [];
    let cur = 0;
    for (const sp of spans) {
      spanRanges.push({ start: cur, end: cur + sp.text.length, style: sp.style });
      cur += sp.text.length;
    }
    const spanIndexAt = (srcPos: number): number => {
      for (let k = 0; k < spanRanges.length; k++) {
        if (srcPos >= spanRanges[k].start && srcPos < spanRanges[k].end) return k;
      }
      return spanRanges.length > 0 ? spanRanges.length - 1 : -1;
    };
    let i = 0;
    while (i < lineText.length) {
      const spIdx = spanIndexAt(sources[Math.min(i, sources.length - 1)]);
      let j = i + 1;
      while (j < lineText.length && spanIndexAt(sources[Math.min(j, sources.length - 1)]) === spIdx) j++;
      emitSeg(lineText.slice(i, j), spIdx >= 0 ? spanRanges[spIdx].style : undefined);
      i = j;
    }
  } else {
    let cursor = 0;
    for (const sp of spans) {
      const spStart = cursor;
      const spEnd = cursor + sp.text.length;
      cursor = spEnd;
      const ovStart = Math.max(range.start, spStart);
      const ovEnd = Math.min(range.end, spEnd);
      if (ovEnd <= ovStart) continue;
      emitSeg(lineText.slice(ovStart - range.start, ovEnd - range.start), sp.style);
    }
  }

  return parts.length > 0 ? parts.join("") : esc(lineText);
}

function serializeTextNode(st: SerializeState, node: RenderNode): string {
  const el = node.el as TextElement;
  let fillVal = el.style?.color || "#000000";
  let fillOpacity = 1;
  for (let i = node.fills.length - 1; i >= 0; i--) {
    const f = node.fills[i];
    if (!f || f.enabled === false) continue;
    const resolved = resolveSolidPaintBlend(f, node.fills, false, false);
    const val = f.type === "solid" ? resolved.fillVal ?? f.color : resolvePaintAttr(st, f, node, "fill", i);
    if (val) {
      fillVal = val;
      fillOpacity = resolved.opacity;
      break;
    }
  }

  const fontSize = el.style?.fontSize || 24;
  let maxFontSize = fontSize;
  if (el.spans?.length) {
    for (const sp of el.spans) {
      if (sp.style?.fontSize && sp.style.fontSize > maxFontSize) maxFontSize = sp.style.fontSize;
    }
  }
  const fontFamily = resolveStack(el.style?.fontFamily);
  const fontWeight = el.style?.fontWeight || 400;
  const fontStyle = el.style?.fontStyle === "italic" ? ' font-style="italic"' : "";
  const letterSpacing = resolveLetterSpacing(fontSize, el.style?.letterSpacing);
  const lsAttr = letterSpacing !== 0 ? ` letter-spacing="${num(letterSpacing)}px"` : "";
  const opAttr = fillOpacity < 1 ? ` fill-opacity="${num(fillOpacity)}"` : "";
  const decAttr =
    el.style?.textDecoration && el.style.textDecoration.length > 0
      ? ` text-decoration="${esc(el.style.textDecoration.join(" "))}"`
      : "";
  const fvnAttr =
    el.style?.fontVariantNumeric && el.style.fontVariantNumeric !== "normal"
      ? ` font-variant-numeric="${esc(el.style.fontVariantNumeric)}"`
      : "";

  const guide = st.scene.onPathGuides.get(node.id);
  if (guide && el.onPath?.pathId) {
    const guideId = `gp_${st.nextId++}`;
    const dx = guide.targetX - (el.x || 0);
    const dy = guide.targetY - (el.y || 0);
    addDef(st, guideId, `<path id="${guideId}" d="${esc(guide.d)}" transform="translate(${num(dx)} ${num(dy)})"/>`);
    const runs = onPathRunSpans(el, guide);
    const body = runs
      ? runs
          .map((sp) => {
            const s = sp.style ?? {};
            const attrs: string[] = [];
            if (s.color) attrs.push(`fill="${esc(s.color)}"`);
            if (s.fontSize) attrs.push(`font-size="${num(s.fontSize)}"`);
            if (s.fontWeight) attrs.push(`font-weight="${esc(String(s.fontWeight))}"`);
            if (s.fontStyle === "italic") attrs.push(`font-style="italic"`);
            if (s.fontFamily) attrs.push(`font-family="${esc(resolveStack(s.fontFamily))}"`);
            return `<tspan${attrs.length ? " " + attrs.join(" ") : ""}>${esc(sp.text)}</tspan>`;
          })
          .join("")
      : esc(onPathRunText(el, guide));
    const offset = el.onPath.startOffset ?? 0;
    const anchor = offset === 100 ? "end" : "start";
    return `<text fill="${esc(fillVal)}"${opAttr} font-family="${esc(fontFamily)}" font-size="${num(fontSize)}" font-weight="${esc(String(fontWeight))}"${fontStyle}${lsAttr}><textPath href="#${guideId}" startOffset="${num(offset)}%" text-anchor="${anchor}">${body}</textPath></text>`;
  }

  if (!el.content) return "";
  const lineHeight = resolveDynamicLineHeight(maxFontSize, el.style?.lineHeight);
  const layout = layoutTextRun({
    content: el.content,
    x: 0,
    y: 0,
    width: Math.max(1, el.width),
    height: Math.max(1, el.height),
    fontSize,
    fontFamily,
    fontWeight,
    fontStyle: el.style?.fontStyle,
    lineHeight,
    letterSpacing,
    align: (el.style?.align || "left") as HAlign,
    verticalAlign: (el.style?.verticalAlign || "top") as VAlign,
    textTransform: el.style?.textTransform,
    maxLines: el.style?.maxLines,
    textOverflow: el.style?.textOverflow,
    spanMetrics: el.spans?.map((s) => ({
      text: s.text,
      style: s.style
        ? {
            fontFamily: s.style.fontFamily ? resolveStack(s.style.fontFamily) : undefined,
            fontSize: s.style.fontSize,
            fontWeight:
              typeof s.style.fontWeight === "string"
                ? parseInt(s.style.fontWeight, 10) || 400
                : s.style.fontWeight,
            fontStyle: s.style.fontStyle === "italic" ? "italic" : undefined,
            letterSpacing:
              s.style.letterSpacing !== undefined
                ? resolveLetterSpacing(s.style.fontSize ?? fontSize, s.style.letterSpacing)
                : undefined
          }
        : undefined
    })),
    noSoftWrap: el.noSoftWrap === true || el.sizing?.width === "max-content"
  });

  const anchorAttr = layout.textAnchor !== "start" ? ` text-anchor="${layout.textAnchor}"` : "";
  const hasSpans = Boolean(el.spans && el.spans.length > 0);
  const baseY = layout.startY + layout.baselineOffset;

  const linesXml = layout.lines
    .map((line, i) => {
      const p = layout.placement(i);
      const tAttrs: string[] = [`x="${num(p.x)}"`, `dy="${esc(p.dy)}"`];
      if (p.textLength !== undefined) tAttrs.push(`textLength="${num(p.textLength)}"`);
      if (p.lengthAdjust) tAttrs.push(`lengthAdjust="${esc(p.lengthAdjust)}"`);
      if (line === "") return `<tspan ${tAttrs.join(" ")}>\u00A0</tspan>`;
      const inner = hasSpans
        ? serializeSpanSegmentsForLine(el, line, layout.lineRanges[i], layout.lineSources?.[i], fontSize)
        : esc(line);
      return `<tspan ${tAttrs.join(" ")}>${inner}</tspan>`;
    })
    .join("");

  return `<text x="${num(layout.startX)}" y="${num(baseY)}" fill="${esc(fillVal)}"${opAttr} font-family="${esc(fontFamily)}" font-size="${num(fontSize)}" font-weight="${esc(String(fontWeight))}"${fontStyle}${fvnAttr}${lsAttr}${decAttr}${anchorAttr}>${linesXml}</text>`;
}

function serializeLineOrArrow(st: SerializeState, node: RenderNode): string {
  const dx = (node.el as { dx?: number }).dx ?? node.width;
  const dy = (node.el as { dy?: number }).dy ?? node.height;
  const strokes = node.strokes.length > 0 ? node.strokes : [{ color: "#FFFFFF", width: 2 }];
  const out: string[] = [];
  if (node.type === "arrow") {
    addDef(
      st,
      "arrowhead",
      `<marker id="arrowhead" markerWidth="10" markerHeight="7" refX="10" refY="3.5" orient="auto-start-reverse"><polygon points="0 0, 10 3.5, 0 7" fill="context-stroke"/></marker>`
    );
  }
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (!s || s.enabled === false) continue;
    const sw = Number(s.width) || 2;
    const col = s.paint?.type === "solid" ? s.paint.color : s.color || "#000000";
    const opAttr = typeof s.opacity === "number" && s.opacity < 1 ? ` stroke-opacity="${num(s.opacity)}"` : "";
    const marker = node.type === "arrow" && i === strokes.length - 1 ? ` marker-end="url(#arrowhead)"` : "";
    out.push(
      `<line x1="0" y1="0" x2="${num(dx)}" y2="${num(dy)}" stroke="${esc(col)}" stroke-width="${num(sw)}" stroke-linecap="${esc(s.cap || "round")}"${opAttr}${marker}/>`
    );
  }
  return out.join("");
}

function serializeNode(st: SerializeState, node: RenderNode): string {
  if (node.isMask || node.effectiveOpacity <= 0.001) return "";

  let body = "";
  const bakedBackdrop = st.extras?.bakedBackdrops?.get(node.id);
  if (bakedBackdrop && node.shapePathD) {
    const bdClipId = `bd_clip_${node.id}`;
    addDef(
      st,
      bdClipId,
      `<clipPath id="${esc(bdClipId)}"><path d="${esc(node.shapePathD)}"${node.fillRule === "evenodd" ? ' clip-rule="evenodd"' : ""}/></clipPath>`
    );
    body += `<g clip-path="url(#${esc(bdClipId)})"><image href="${esc(bakedBackdrop)}" x="0" y="0" width="${num(Math.max(1, node.width))}" height="${num(Math.max(1, node.height))}" preserveAspectRatio="none"/></g>`;
  }

  const bakedHtml = node.type === "html" ? st.extras?.bakedHtmlEmbeds?.get(node.id) : undefined;
  if (bakedHtml) {
    const clipId = `clip_html_${node.id}`;
    if (node.shapePathD) {
      addDef(st, clipId, `<clipPath id="${esc(clipId)}"><path d="${esc(node.shapePathD)}"/></clipPath>`);
    }
    const clipAttr = node.shapePathD ? ` clip-path="url(#${esc(clipId)})"` : "";
    body += `<image href="${esc(bakedHtml)}" x="0" y="0" width="${num(Math.max(1, node.width))}" height="${num(Math.max(1, node.height))}" preserveAspectRatio="none"${clipAttr}/>`;
    if (node.shapePathD) body += serializeStrokes(st, node, node.shapePathD, node.fillRule);
  } else if (node.type === "text") {
    body += serializeTextNode(st, node);
  } else if (node.type === "line" || node.type === "arrow") {
    body += serializeLineOrArrow(st, node);
  } else if (node.type === "path" && (node.el as PathElement).network) {
    const compiled = compileVectorNetwork((node.el as PathElement).network!);
    const parts: string[] = [];
    for (const region of compiled.fillRegions) {
      const fills =
        region.fills !== undefined
          ? region.fills.filter((f) => f && f.enabled !== false)
          : node.fills;
      parts.push(serializeFills(st, node, region.d, region.fillRule, fills));
    }
    if (compiled.strokeD) {
      parts.push(serializeStrokes(st, node, compiled.strokeD, "nonzero"));
    }
    body += parts.join("");
  } else if (node.shapePathD) {
    body +=
      serializeFills(st, node, node.shapePathD, node.fillRule, node.fills) +
      serializeStrokes(st, node, node.shapePathD, node.fillRule);
  }

  if (!body) return "";

  let filterAttr = "";
  const filterId = `ef_${st.nextId++}`;
  const filterDef = buildEffectFilterDef(filterId, node);
  if (filterDef) {
    addDef(st, filterId, filterDef);
    filterAttr = ` filter="url(#${filterId})"`;
  }

  const opAttr = node.effectiveOpacity < 1 ? ` opacity="${num(node.effectiveOpacity)}"` : "";
  const bmAttr =
    node.blendMode && node.blendMode !== "normal" && node.blendMode !== "pass-through"
      ? ` style="mix-blend-mode:${esc(node.blendMode)}"`
      : "";

  let wrapped = `<g data-element-id="${esc(node.id)}"${matrixAttr(node.worldMatrix)}${opAttr}${filterAttr}${bmAttr}>${body}</g>`;

  for (let i = node.clips.length - 1; i >= 0; i--) {
    const c = node.clips[i];
    if (!c.pathD) continue;
    const clipId = `cp_${st.nextId++}`;
    addDef(st, clipId, `<clipPath id="${clipId}"><path d="${esc(c.pathD)}"${matrixAttr(c.worldMatrix)}/></clipPath>`);
    wrapped = `<g clip-path="url(#${clipId})">${wrapped}</g>`;
  }

  for (let i = node.masks.length - 1; i >= 0; i--) {
    const m = node.masks[i];
    if (!m.maskPathD) continue;
    const clipId = `mp_${st.nextId++}`;
    addDef(
      st,
      clipId,
      `<clipPath id="${clipId}"><path d="${esc(m.maskPathD)}"${m.fillRule === "evenodd" ? ' clip-rule="evenodd"' : ""}${matrixAttr(m.worldMatrix)}/></clipPath>`
    );
    wrapped = `<g clip-path="url(#${clipId})">${wrapped}</g>`;
  }

  const href = staticExportUrlOf(node.el.interactions);
  if (href) {
    wrapped = `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${wrapped}</a>`;
  }

  return wrapped;
}

function serializeFontFaces(doc: DesignDocument): string {
  const fonts = doc.fonts ?? [];
  if (fonts.length === 0) return "";
  const rules: string[] = [];
  for (const f of fonts) {
    if (!f.family || !f.src) continue;
    const weight = f.weight !== undefined ? `font-weight:${f.weight};` : "";
    const style = f.style ? `font-style:${f.style};` : "";
    rules.push(`@font-face{font-family:"${f.family.replace(/"/g, '\\"')}";src:url("${f.src}");${weight}${style}}`);
  }
  return rules.length > 0 ? `<style>${rules.join("")}</style>` : "";
}

export function serializeDocumentToSvgString(
  doc: DesignDocument,
  options?: ExportOptions,
  extras?: SvgSerializeExtras
): string {
  const scale = options?.scale || 1;
  const activePage = getActivePage(doc);
  const bounds: ExportBounds =
    options?.bounds || resolvePageExportBounds(doc, activePage, { includeEffects: true });
  const scene = compileRenderScene(doc, activePage.children);
  const indices = selectExportIndices(scene, options?.allowedElementIds);

  const st: SerializeState = { defs: [], defIds: new Set(), scene, doc, extras, nextId: 1 };
  const bodyParts: string[] = [];
  for (let i = 0; i < indices.length; i++) {
    const node = scene.nodes[indices[i]];
    if (!node) continue;
    const chunk = serializeNode(st, node);
    if (chunk) bodyParts.push(chunk);
  }

  const fontStyle = serializeFontFaces(doc);
  const defsXml = st.defs.length > 0 || fontStyle ? `<defs>${fontStyle}${st.defs.join("")}</defs>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(bounds.width * scale)}" height="${num(bounds.height * scale)}" viewBox="${num(bounds.x)} ${num(bounds.y)} ${num(bounds.width)} ${num(bounds.height)}">${defsXml}${bodyParts.join("")}</svg>`;
}

export function serializeElementToSvgString(
  doc: DesignDocument,
  el: DesignElement
): { svg: string; width: number; height: number } {
  const bw = Math.max(1, el.width || 1);
  const bh = Math.max(1, el.height || 1);
  const x = el.x || 0;
  const y = el.y || 0;
  const scene = compileRenderScene(doc, [el]);
  const st: SerializeState = { defs: [], defIds: new Set(), scene, doc, nextId: 1 };
  const bodyParts: string[] = [];
  for (let i = 0; i < scene.nodes.length; i++) {
    const chunk = serializeNode(st, scene.nodes[i]);
    if (chunk) bodyParts.push(chunk);
  }
  const fontStyle = serializeFontFaces(doc);
  const defsXml = st.defs.length > 0 || fontStyle ? `<defs>${fontStyle}${st.defs.join("")}</defs>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(bw)} ${num(bh)}" style="width:100%;height:100%;max-width:100vw;max-height:100vh;display:block" preserveAspectRatio="xMidYMid meet">${defsXml}<g transform="translate(${num(-x)} ${num(-y)})">${bodyParts.join("")}</g></svg>`;
  return { svg, width: bw, height: bh };
}
