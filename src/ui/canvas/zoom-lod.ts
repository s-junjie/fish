import type { DesignElement, HtmlEmbedElement, TextElement } from "../../core/dsl/types";
import { childrenOf } from "../../core/geometry/tree-query";
import { elementTransform3d } from "../../core/geometry/transforms";
import { paintsBackdrop } from "./backdrop-lod";
import { textLodMode } from "./text-lod";

interface ZoomLod {
  tilt: boolean;
  html: HtmlEmbedElement[];
  texts: TextElement[];
  backdrops: Array<{ width: number; height: number }>;
  hasInstance: boolean;
}

interface HtmlZoomContext {
  selectedIds: Set<string>;
  frameTitles?: boolean;
  presentMode?: boolean;
  viewportBox?: unknown;
}

const NO_HTML: HtmlEmbedElement[] = [];
const NO_TEXTS: TextElement[] = [];
const NO_BACKDROPS: Array<{ width: number; height: number }> = [];
const cache = new WeakMap<DesignElement, ZoomLod>();

function hasBackdropEffect(el: DesignElement): boolean {
  if (el.type === "line" || el.type === "arrow" || el.type === "text" || el.type === "instance") return false;
  for (const ef of el.effects ?? []) {
    if (ef.enabled === false) continue;
    if (ef.type === "backdrop-blur" || ef.type === "liquid-glass") return true;
  }
  return false;
}

function lodOf(el: DesignElement): ZoomLod {
  const cached = cache.get(el);
  if (cached) return cached;
  let tilt = Boolean(elementTransform3d(el));
  let hasInstance = el.type === "instance";
  let html: HtmlEmbedElement[] =
    el.type === "html" ? [el as HtmlEmbedElement] : NO_HTML;
  let texts: TextElement[] =
    el.type === "text" && !(el as TextElement).onPath?.pathId ? [el as TextElement] : NO_TEXTS;
  let backdrops: Array<{ width: number; height: number }> =
    hasBackdropEffect(el) ? [{ width: el.width, height: el.height }] : NO_BACKDROPS;
  for (const child of childrenOf(el)) {
    const childLod = lodOf(child);
    if (childLod.tilt) tilt = true;
    if (childLod.hasInstance) hasInstance = true;
    if (childLod.html.length > 0) {
      html = html === NO_HTML ? childLod.html : html.concat(childLod.html);
    }
    if (childLod.texts.length > 0) {
      texts = texts === NO_TEXTS ? childLod.texts : texts.concat(childLod.texts);
    }
    if (childLod.backdrops.length > 0) {
      backdrops = backdrops === NO_BACKDROPS ? childLod.backdrops : backdrops.concat(childLod.backdrops);
    }
  }
  const lod: ZoomLod = { tilt, html, texts, backdrops, hasInstance };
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

export function subtreeZoomLodChanged(
  el: DesignElement,
  prevZoom: number,
  nextZoom: number,
  ctx: HtmlZoomContext
): boolean {
  if (prevZoom === nextZoom) return false;
  const lod = lodOf(el);
  if (lod.tilt) return true;
  for (const html of lod.html) if (htmlReadsZoom(html, ctx)) return true;
  const isPresent = ctx.presentMode ?? ctx.frameTitles === false;
  if (!ctx.viewportBox || isPresent) return false;
  if (lod.hasInstance) return true;
  for (const t of lod.texts) {
    if (textLodMode(t, prevZoom) !== textLodMode(t, nextZoom)) return true;
  }
  for (const b of lod.backdrops) {
    if (paintsBackdrop(b.width, b.height, prevZoom) !== paintsBackdrop(b.width, b.height, nextZoom)) {
      return true;
    }
  }
  return false;
}
