
import { createId } from "../../_host";
import type { AutoLayout, DesignElement, FrameElement, Paint } from "../../../core/dsl/types";
import type { MissingPaint } from "./html-types";
import { imageSource } from "./html-assets";
import { cropFromPosition } from "../../_host";
import { px, parseCssColor, parseObjectPosition } from "./css-values";
import { pseudoOf } from "./html-pseudo";
import type { BorderWidths, UnmappedSink, VisualStyle } from "./html-style";
import type { TokenLookup } from "./html-tokens";
import { layoutPadding } from "./html-layout";
import { shapeToElement, svgShapes, svgTexts, svgTextToElement } from "./html-svg";
import { flattenLayout } from "../../_host";
import type { Rect, WalkState } from "./html-walk";

export const r2 = (n: number): number => Math.round(n * 100) / 100;

function styleAttrs(style: VisualStyle): Record<string, unknown> {
  return {
    ...(style.fills ? { fills: style.fills } : {}),
    ...(style.stroke ? { strokes: [style.stroke] } : {}),
    ...(style.borderRadius !== undefined ? { borderRadius: style.borderRadius } : {}),
    ...(style.effects ? { effects: style.effects } : {}),
    ...(style.adjust ? { adjust: style.adjust } : {}),
    ...(style.opacity !== undefined ? { opacity: style.opacity } : {}),
    ...(style.blendMode ? { blendMode: style.blendMode } : {}),
    ...(style.rotation !== undefined ? { rotation: style.rotation } : {}),
    ...(style.skewX !== undefined ? { skewX: style.skewX } : {}),
    ...(style.skewY !== undefined ? { skewY: style.skewY } : {}),
    ...(style.visible === false ? { visible: false } : {}),
    ...(style.overflow ? { overflow: style.overflow } : {}),
    ...(style.overflowX ? { overflowX: style.overflowX } : {}),
    ...(style.overflowY ? { overflowY: style.overflowY } : {}),
    ...(style.tokenBindings ? { tokenBindings: style.tokenBindings } : {})
  };
}

export function spacingBindingsOf(
  tokens: TokenLookup,
  layout: AutoLayout,
  cs: CSSStyleDeclaration,
  _border: BorderWidths
): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  const gap = typeof layout.gap === "number" ? layout.gap : layout.columnGap;
  if (typeof gap === "number" && gap > 0) {
    const id = tokens.number(["gap", "column-gap", "row-gap"], gap);
    if (id) out.gap = id;
  }
  const padding = layoutPadding(cs);
  if (typeof padding === "number" && padding > 0) {
    const id = tokens.number(["padding", "padding-top"], padding);
    if (id) out.padding = id;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function hasPaint(style: VisualStyle): boolean {
  return Boolean((style.fills && style.fills.length > 0) || style.stroke || (style.effects && style.effects.length > 0));
}

export function frameElement(
  el: Element,
  id: string,
  box: Rect,
  style: VisualStyle,
  children: DesignElement[],
  layout: AutoLayout | undefined,
  cs: CSSStyleDeclaration,
  link: string | undefined,
  rootName: string | null
): FrameElement {
  const frame: FrameElement = {
    id,
    type: "frame",
    name: rootName ?? nameOf(el),
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    ...styleAttrs(style),
    ...(link ? { link } : {}),
    children
  } as FrameElement;

  if (layout) {
    const padding = layoutPadding(cs);
    Object.assign(frame, flattenLayout(padding === 0 ? layout : { ...layout, padding }));
  }
  return frame;
}

export function rectElement(el: Element, id: string, box: Rect, style: VisualStyle, link: string | undefined): DesignElement {
  return {
    id,
    type: "rect",
    name: nameOf(el),
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    fills: style.fills ?? ([{ type: "solid", color: "transparent" }] as Paint[]),
    ...(style.stroke ? { strokes: [style.stroke] } : {}),
    ...(style.borderRadius !== undefined ? { borderRadius: style.borderRadius } : {}),
    ...(style.effects ? { effects: style.effects } : {}),
    ...(style.adjust ? { adjust: style.adjust } : {}),
    ...(style.opacity !== undefined ? { opacity: style.opacity } : {}),
    ...(style.blendMode ? { blendMode: style.blendMode } : {}),
    ...(style.rotation !== undefined ? { rotation: style.rotation } : {}),
    ...(style.skewX !== undefined ? { skewX: style.skewX } : {}),
    ...(style.skewY !== undefined ? { skewY: style.skewY } : {}),
    ...(style.visible === false ? { visible: false } : {}),
    ...(style.tokenBindings ? { tokenBindings: style.tokenBindings } : {}),
    ...(link ? { link } : {})
  } as DesignElement;
}

export function imageElement(
  el: Element,
  id: string,
  box: Rect,
  style: VisualStyle,
  state: WalkState,
  sink: UnmappedSink
): DesignElement {
  const img = el as HTMLImageElement;
  const src = imageSource(img);
  const paints: Paint[] = [];

  const existingAssetId = img.getAttribute("data-fish-asset-id")?.trim();
  if (existingAssetId) {
    const objectFit = getComputedStyle(el).objectFit;
    const fit = objectFit === "cover" || objectFit === "contain" ? objectFit : "cover";
    paints.push({ type: "image", assetId: existingAssetId, fit });
  } else if (src) {
    const natural = { width: img.naturalWidth, height: img.naturalHeight };
    const framing = imageFraming(el, box, natural, sink);
    const assetId = state.assets.idFor(src, {
      name: nameOf(el),
      width: natural.width > 0 ? natural.width : box.width,
      height: natural.height > 0 ? natural.height : box.height
    });
    if (assetId) {
      paints.push({ type: "image", assetId, ...framing.paint });
    } else {
      const why = state.assets.reason(src);
      sink("img", why ? `${src} — ${why}` : src);
      state.missing.push({ elementId: id, url: src, paint: framing.paint, position: framing.position });
    }
  }

  const fills = paints.length > 0 ? [...(style.fills ?? []), ...paints] : style.fills;
  return rectElement(el, id, box, { ...style, fills }, linkOf(el, sink));
}

function imageFraming(
  el: Element,
  box: Rect,
  natural: { width: number; height: number },
  sink: UnmappedSink
): { paint: MissingPaint; position?: { x: number; y: number } } {
  const objectFit = getComputedStyle(el).objectFit;
  const fit = objectFit === "cover" || objectFit === "contain" ? objectFit : "fill";
  if (fit !== objectFit) sink("object-fit", objectFit);
  if (fit === "fill") return { paint: { fit } };
  const frame = getComputedStyle(el).objectPosition;
  if (!frame || frame === "50% 50%") return { paint: { fit } };
  const position = parseObjectPosition(frame);
  if (!position) {
    sink("object-position", frame);
    return { paint: { fit } };
  }
  if (natural.width > 0 && natural.height > 0) {
    return { paint: { fit: "crop", crop: cropFromPosition({ box, natural, position, fit }) } };
  }
  return { paint: { fit }, position };
}

export function ruleElement(el: Element, id: string, box: Rect, style: VisualStyle, sink: UnmappedSink): DesignElement {
  const cs = getComputedStyle(el);
  const drawn = style.border.top > 0 ? parseCssColor(cs.borderTopColor)?.color : undefined;
  const colour = drawn ?? parseCssColor(cs.backgroundColor)?.color ?? style.stroke?.color ?? "#000000";
  const width = Math.max(1, px(cs.borderTopWidth) ?? 0, style.border.top, box.height);
  if (style.fills && style.fills.length > 0) sink("hr-background", "rendered as a line");
  for (const [property, given] of [
    ["border-radius", style.borderRadius !== undefined],
    ["box-shadow", Boolean(style.effects && style.effects.length > 0)],
    ["filter", Boolean(style.adjust)],
    ["opacity", style.opacity !== undefined],
    ["mix-blend-mode", Boolean(style.blendMode)],
    ["rotation", style.rotation !== undefined]
  ] as const) {
    if (given) sink(property, "a <hr> imports as a line");
  }
  return {
    id,
    type: "line",
    name: nameOf(el),
    x: box.x,
    y: box.y,
    width: box.width,
    height: 0,
    dx: box.width,
    dy: 0,
    strokes: [{ color: colour, width, style: "solid", align: "center" }]
  } as DesignElement;
}

export function svgElement(
  el: Element,
  id: string,
  box: Rect,
  rect: Rect,
  style: VisualStyle,
  sink: UnmappedSink,
  link: string | undefined
): { frame: DesignElement; children: DesignElement[] } {
  const shapes = svgShapes(el as SVGSVGElement, { x: rect.x, y: rect.y }, sink);
  const texts = svgTexts(el as SVGSVGElement, { x: rect.x, y: rect.y }, sink);
  const children: DesignElement[] = [
    ...shapes.map((shape) => ({ order: shape.order, build: () =>
      shapeToElement(
        createId("path"),
        shape,
        { x: r2(shape.box.x - rect.x), y: r2(shape.box.y - rect.y) },
        `${nameOf(el)} / ${shape.tag}`
      ) })),
    ...texts.map((text) => ({ order: text.order, build: () =>
      svgTextToElement(
        createId("text"),
        text,
        { x: r2(text.box.x - rect.x), y: r2(text.box.y - rect.y) },
        `${nameOf(el)} / text`
      ) }))
  ]
    .sort((a, b) => a.order - b.order)
    .map((item) => item.build());

  const frame = {
    id,
    type: "frame",
    name: nameOf(el),
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    ...styleAttrs(style),
    ...(link ? { link } : {}),
    children
  } as DesignElement;

  return { frame, children };
}

export function embedElement(el: Element, id: string, box: Rect, style: VisualStyle, sink: UnmappedSink): DesignElement {
  const srcdoc = el.getAttribute("srcdoc") ?? "";
  const src = (el.getAttribute("src") ?? "").trim();
  if (!srcdoc && !/^https?:\/\//i.test(src)) {
    sink("iframe", src || "no source");
    return rectElement(el, id, box, style, undefined);
  }
  return {
    id,
    type: "html",
    name: nameOf(el),
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    ...(srcdoc ? { srcdoc } : { src }),
    ...(style.borderRadius !== undefined ? { borderRadius: style.borderRadius } : {})
  } as DesignElement;
}


export function linkOf(el: Element, sink: UnmappedSink): string | undefined {
  const href = el.getAttribute("href");
  if (!href) return undefined;
  const value = href.trim();
  if (/^(https?:|mailto:|tel:)/i.test(value)) return value;
  sink("href", value);
  return undefined;
}

const NAME_LIMIT = 40;

export function nameOf(el: Element): string {
  const aria = el.getAttribute("aria-label");
  if (aria && aria.trim()) return clip(aria.trim());
  const title = el.getAttribute("title");
  if (title && title.trim()) return clip(title.trim());
  const pseudo = pseudoOf(el);
  const host = el.parentElement;
  if (pseudo && host) return clip(`${hostNameOf(host)}::${pseudo}`);
  return hostNameOf(el);
}

function hostNameOf(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.getAttribute("id");
  if (id) return clip(`${tag}#${id}`);
  const cls = el.getAttribute("class");
  const first = cls ? cls.trim().split(/\s+/)[0] : "";
  if (first) return clip(`${tag}.${first}`);
  return tag;
}

export function textName(el: Element, text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  return trimmed ? clip(trimmed, 24) : nameOf(el);
}

export function clip(value: string, limit = NAME_LIMIT): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}
