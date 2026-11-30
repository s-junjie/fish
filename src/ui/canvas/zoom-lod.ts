import type { DesignElement, HtmlEmbedElement } from "../../core/dsl/types";
import { childrenOf } from "../../core/geometry/tree-query";
import { elementTransform3d } from "../../core/geometry/transforms";

interface ZoomLod {
  tilt: boolean;
  html: HtmlEmbedElement[];
}

interface HtmlZoomContext {
  selectedIds: Set<string>;
  frameTitles?: boolean;
  presentMode?: boolean;
}

const NO_HTML: HtmlEmbedElement[] = [];
const cache = new WeakMap<DesignElement, ZoomLod>();

function lodOf(el: DesignElement): ZoomLod {
  const cached = cache.get(el);
  if (cached) return cached;
  let tilt = Boolean(elementTransform3d(el));
  let html: HtmlEmbedElement[] =
    el.type === "html" ? [el as HtmlEmbedElement] : NO_HTML;
  for (const child of childrenOf(el)) {
    const childLod = lodOf(child);
    if (childLod.tilt) tilt = true;
    if (childLod.html.length === 0) continue;
    html = html === NO_HTML ? childLod.html : html.concat(childLod.html);
  }
  const lod: ZoomLod = { tilt, html };
  cache.set(el, lod);
  return lod;
}

export function subtreeHasTilt3d(el: DesignElement): boolean {
  return lodOf(el).tilt;
}

export function htmlReadsZoom(el: HtmlEmbedElement, ctx: HtmlZoomContext): boolean {
  if (el.alwaysLive === true || el.posterAssetId) return true;
  return (ctx.presentMode ?? ctx.frameTitles === false) || ctx.selectedIds.has(el.id);
}

export function subtreeReadsZoom(el: DesignElement, ctx: HtmlZoomContext): boolean {
  const lod = lodOf(el);
  if (lod.tilt) return true;
  for (const html of lod.html) if (htmlReadsZoom(html, ctx)) return true;
  return false;
}
