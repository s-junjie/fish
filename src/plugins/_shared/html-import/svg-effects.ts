import type { MaskMode } from "../../../core/dsl/types";
import { parseFilterValue } from "./css-values";

export interface SvgFilterEffect {
  blur: number;
  glow: boolean;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

function extractUrlId(raw: string | null | undefined): string | null {
  if (!raw || raw === "none") return null;
  const match = /url\(\s*['"]?[^'")\s#]*#([^'")\s]+)['"]?\s*\)/.exec(raw);
  return match ? match[1] : null;
}

function findDefElement(svg: Element, tagName: string, id: string): Element | null {
  for (const el of Array.from(svg.querySelectorAll(tagName))) {
    if (el.getAttribute("id") === id) return el;
  }
  const doc = svg.ownerDocument;
  if (doc) {
    for (const el of Array.from(doc.querySelectorAll(tagName))) {
      if (el.getAttribute("id") === id) return el;
    }
  }
  return null;
}

function parseStdDeviation(raw: string | null): number {
  if (!raw) return 0;
  const parts = raw.trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
  if (parts.length === 0) return 0;
  return parts.length === 1 ? parts[0] : (parts[0] + parts[1]) / 2;
}

export function resolveSvgFilter(svg: Element, el: Element, scale: number): SvgFilterEffect | null {
  const attr = el.getAttribute("filter");
  const cs = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  const raw = (attr && attr !== "none" ? attr : cs?.filter) ?? "";
  if (!raw || raw === "none") return null;

  const filterId = extractUrlId(raw);
  if (filterId) {
    const filterEl = findDefElement(svg, "filter", filterId);
    if (!filterEl) return null;
    const blurEl = filterEl.querySelector("feGaussianBlur");
    if (!blurEl) return null;
    const std = parseStdDeviation(blurEl.getAttribute("stdDeviation"));
    if (std <= 0) return null;
    const mergeNodes = Array.from(filterEl.querySelectorAll("feMergeNode"));
    const glow = mergeNodes.some((n) => (n.getAttribute("in") ?? "").trim() === "SourceGraphic");
    return { blur: r2(std * 2 * scale), glow };
  }

  const parsed = parseFilterValue(raw);
  if (parsed.blur !== undefined && parsed.blur > 0) {
    return { blur: r2(parsed.blur * scale), glow: false };
  }
  return null;
}

export function svgMaskRef(el: Element): string | null {
  const attr = el.getAttribute("mask");
  const fromAttr = extractUrlId(attr);
  if (fromAttr) return fromAttr;
  const cs = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  if (!cs) return null;
  const styleMask = (cs as unknown as Record<string, string | undefined>).mask;
  return extractUrlId(styleMask) ?? extractUrlId((cs as unknown as Record<string, string | undefined>).maskImage);
}

export function findSvgMask(svg: Element, id: string): Element | null {
  return findDefElement(svg, "mask", id);
}

export function svgClipPathRef(el: Element): string | null {
  const attr = el.getAttribute("clip-path");
  const fromAttr = extractUrlId(attr);
  if (fromAttr) return fromAttr;
  const cs = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  if (!cs) return null;
  return extractUrlId(cs.clipPath);
}

export function findSvgClipPath(svg: Element, id: string): Element | null {
  return findDefElement(svg, "clipPath", id);
}

export function svgMaskMode(maskEl: Element): MaskMode {
  const attr = (maskEl.getAttribute("mask-type") ?? "").trim().toLowerCase();
  if (attr === "alpha") return "alpha";
  const cs = typeof getComputedStyle === "function" ? getComputedStyle(maskEl) : null;
  const cssType = ((cs as unknown as Record<string, string | undefined>)?.maskType ?? "").trim().toLowerCase();
  return cssType === "alpha" ? "alpha" : "luminance";
}

export function ancestorSvgGroup(shape: Element, svg: Element): Element | null {
  let current = shape.parentElement;
  let found: Element | null = null;
  while (current && current !== svg) {
    const hasMask = svgMaskRef(current) !== null;
    const hasClip = svgClipPathRef(current) !== null;
    const rawFilter = current.getAttribute("filter") ?? (typeof getComputedStyle === "function" ? getComputedStyle(current).filter : "");
    const hasFilter = Boolean(rawFilter && rawFilter !== "none");
    if (hasMask || hasClip || hasFilter) {
      found = current;
    }
    current = current.parentElement;
  }
  return found;
}
