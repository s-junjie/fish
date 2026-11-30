import { DesignElement, Paint, RectElement } from "../../core/dsl/types";
import { clipsContent, type OverflowFields } from "../../core/dsl/overflow";
import { cornerRadiiXYOf, ellipseToPathData, rectToPathData } from "../../core/geometry/shape-path";
import { parseFloodColor } from "../../core/geometry/color-utils";
import type { InstanceBox } from "../../core/interactions/instance-inherit";

export interface SilhouetteImage {
  uri: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function outerStrokeHalf(el: DesignElement, box?: InstanceBox | null): number | null {
  const strokes = box ? box.strokes : (el as any).strokes || [];
  let half = 0;
  for (const s of strokes) {
    if (!s || s.enabled === false) continue;
    const width = Number(s.width) || 0;
    if (!(width > 0)) continue;

    if (s.side === "custom") return null;
    const align = s.align ?? "center";
    half = Math.max(half, align === "outside" ? width : align === "center" ? width / 2 : 0);
  }
  return half;
}

export function hasBackdropSurface(el: DesignElement, box?: InstanceBox | null): boolean {
  const effects = box ? box.effects : el.effects ?? [];
  return effects.some(
    (ef) => ef && ef.enabled !== false && (ef.type === "liquid-glass" || ef.type === "backdrop-blur")
  );
}

export function hasBlendOnlyFills(el: DesignElement, box?: InstanceBox | null): boolean {
  if (box ? !box.fillsActive : el.fillEnabled === false) return false;
  const fills = box ? box.fills : el.fills ?? [];
  const active = fills.filter((f) => f && f.enabled !== false);
  return active.length > 0 && active.every((f) => Boolean(f.blendMode && f.blendMode !== "normal"));
}

export function hasOwnInteriorFills(el: DesignElement, box?: InstanceBox | null): boolean {
  if (box) return box.fillsActive && box.fills.some((f) => f && f.enabled !== false);
  if (el.fillEnabled === false) return false;
  if ((el as any).fillStyleId) return false;
  return (el.fills ?? []).some((f) => f && f.enabled !== false);
}

function paintsInterior(el: DesignElement, box?: InstanceBox | null): boolean {
  if (hasBackdropSurface(el, box)) return true;
  return hasOwnInteriorFills(el, box);
}

function paintsOpaque(el: DesignElement, box?: InstanceBox | null): boolean {
  const rawFills = box ? (box.fillsActive ? box.fills : []) : el.fills ?? [];
  const fills = rawFills.filter((f) => f && f.enabled !== false);
  if (fills.length === 0) return false;
  for (const f of fills) {
    if (f.type !== "solid") return false;
    if (f.blendMode && f.blendMode !== "normal") return false;
    if (parseFloodColor((f as { color: string }).color).floodOpacity * ((f as Paint).opacity ?? 1) < 1) return false;
  }
  const strokes = box ? box.strokes : (el as any).strokes || [];
  for (const s of strokes) {
    if (!s || s.enabled === false || !(Number(s.width) > 0)) continue;
    const paint = s.paint ?? s;
    if (paint.type && paint.type !== "solid") return false;
    if (parseFloodColor(paint.color ?? "#000000").floodOpacity * (s.opacity ?? 1) < 1) return false;
  }
  return true;
}

function containerBox(el: DesignElement, box?: InstanceBox | null): RectElement | null {
  if (el.type === "instance") {
    if (!box) return null;
    if (!clipsContent(box as OverflowFields)) return null;
    if (!paintsInterior(el, box)) return null;
    if (!(box.width > 0) || !(box.height > 0)) return null;
    return {
      width: box.width,
      height: box.height,
      borderRadius: box.borderRadius,
      cornerSmoothing: box.cornerSmoothing,
      borderRadiusY: box.borderRadiusY
    } as RectElement;
  }
  const type = el.type;
  if (type !== "frame" && type !== "component" && type !== "componentSet") return null;
  if (!clipsContent(el as OverflowFields)) return null;
  if (!paintsInterior(el)) return null;
  if (!(el.width > 0) || !(el.height > 0)) return null;
  return { ...el, type: "rect", borderRadius: (el as any).borderRadius } as RectElement;
}

function outlineOf(el: DesignElement, box?: InstanceBox | null): string | null {
  if (el.type === "rect") return rectToPathData(el as RectElement) || null;
  if (el.type === "ellipse") return ellipseToPathData(el as any) || null;
  const container = containerBox(el, box);
  return container ? rectToPathData(container) || null : null;
}

function inflatedOutline(el: DesignElement, shift: number, box?: InstanceBox | null): string | null {
  const rectBox = el.type === "rect" ? (el as RectElement) : el.type === "ellipse" ? null : containerBox(el, box);
  if (rectBox) {
    const width = rectBox.width + shift * 2;
    const height = rectBox.height + shift * 2;
    if (!(width > 0) || !(height > 0)) return "";
    const [[tlX, trX, brX, blX], [tlY, trY, brY, blY]] = cornerRadiiXYOf(
      rectBox.borderRadius,
      rectBox.borderRadiusY,
      rectBox.width,
      rectBox.height
    );
    return rectToPathData({
      ...rectBox,
      width,
      height,
      borderRadius: [
        Math.max(0, tlX + shift),
        Math.max(0, trX + shift),
        Math.max(0, brX + shift),
        Math.max(0, blX + shift)
      ],
      ...(rectBox.borderRadiusY !== undefined
        ? {
            borderRadiusY: [
              Math.max(0, tlY + shift),
              Math.max(0, trY + shift),
              Math.max(0, brY + shift),
              Math.max(0, blY + shift)
            ]
          }
        : {})
    });
  }
  if (el.type !== "ellipse") return null;
  const ellipse = el as any;
  if ((ellipse.sweep ?? 360) < 360 || ellipse.innerRadius > 0) return null;
  const width = ellipse.width + shift * 2;
  const height = ellipse.height + shift * 2;
  if (!(width > 0) || !(height > 0)) return "";
  return ellipseToPathData({ ...ellipse, width, height });
}

function dataUri(box: { x: number; y: number; width: number; height: number }, body: string): string {
  const round = (n: number) => Math.round(n * 100) / 100;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${round(box.width)}" height="${round(box.height)}"` +
    ` viewBox="${round(box.x)} ${round(box.y)} ${round(box.width)} ${round(box.height)}">${body}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function shadowSilhouette(
  el: DesignElement,
  outlineShift: number,
  requireOpaque: boolean,
  region: { x: number; y: number; width: number; height: number },
  origin: { x: number; y: number },
  box?: InstanceBox | null
): SilhouetteImage | null {
  if (el.visible === false) return null;
  const half = outerStrokeHalf(el, box);
  if (half === null) return null;
  const interior = paintsInterior(el, box);
  if (!interior && !(half > 0)) return null;
  if (requireOpaque && !paintsOpaque(el, box)) return null;

  const reach = half + outlineShift;
  let body: string;
  if (reach > 0) {
    const d = outlineOf(el, box);
    if (!d) return null;
    body = `<path d="${d}" fill="${interior ? "#000000" : "none"}" stroke="#000000" stroke-width="${reach * 2
      }" stroke-linejoin="round" stroke-linecap="round"/>`;
  } else if (interior) {
    const d = inflatedOutline(el, outlineShift, box);
    if (d === null) return null;
    body = d === "" ? "" : `<path d="${d}" fill="#000000"/>`;
  } else {

    const d = outlineOf(el, box);
    if (!d) return null;
    body =
      reach === 0
        ? ""
        : `<path d="${d}" fill="none" stroke="#000000" stroke-width="${-reach * 2}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }

  const placed = { x: origin.x + region.x, y: origin.y + region.y, width: region.width, height: region.height };
  return { uri: dataUri(region, body), ...placed };
}
