import type { DesignElement, Paint } from "../../core/dsl/types";
import { parseColorAlpha } from "../../core/geometry/color-utils";
import { isAssetOpaque } from "../../core/assets/render-uri";
import { elementTransform3d } from "../../core/geometry/transforms";

export type AssetUriResolver = (assetId: string) => string | undefined;

function hasNonZeroBorderRadius(el: DesignElement): boolean {
  const r = (el as { borderRadius?: number | number[] }).borderRadius;
  if (typeof r === "number") return r > 0;
  if (Array.isArray(r)) return r.some((v) => v > 0);
  return false;
}

function hasSameRounding(a: DesignElement, b: DesignElement): boolean {
  const ar = (a as { borderRadius?: number | number[] }).borderRadius ?? 0;
  const br = (b as { borderRadius?: number | number[] }).borderRadius ?? 0;
  const radiusMatch =
    typeof ar === "number" && typeof br === "number"
      ? ar === br
      : JSON.stringify(ar) === JSON.stringify(br);
  return (
    radiusMatch &&
    ((a as { cornerSmoothing?: number }).cornerSmoothing ?? 0) ===
    ((b as { cornerSmoothing?: number }).cornerSmoothing ?? 0)
  );
}

function hasAxisAlignedBox(el: DesignElement): boolean {
  return (
    !el.rotation &&
    !el.skewX &&
    !el.skewY &&
    !elementTransform3d(el) &&
    !el.flipX &&
    !el.flipY &&
    (el.offsetX ?? 0) === 0 &&
    (el.offsetY ?? 0) === 0 &&
    (el.scaleX ?? 1) === 1 &&
    (el.scaleY ?? 1) === 1
  );
}

export function isOpaquePaint(paint: Paint | undefined, resolveAssetUri: AssetUriResolver): boolean {
  if (!paint || paint.enabled === false) return false;
  if ((paint.opacity ?? 1) < 1) return false;
  if (paint.blendMode && paint.blendMode !== "normal") return false;
  if (paint.type === "solid") {
    return parseColorAlpha(paint.color).alphaPct >= 100;
  }
  if (paint.type === "image") {
    if (paint.fit === "contain" || paint.fit === "crop") return false;
    const uri = resolveAssetUri(paint.assetId);
    return Boolean(uri && isAssetOpaque(uri));
  }
  return false;
}

export function topmostOpaqueFillIndex(
  activeFills: Paint[],
  resolveAssetUri: AssetUriResolver
): number {
  for (let i = activeFills.length - 1; i >= 0; i--) {
    if (isOpaquePaint(activeFills[i], resolveAssetUri)) return i;
  }
  return -1;
}

function isOpaqueRectLayer(el: DesignElement, resolveAssetUri: AssetUriResolver): boolean {
  if (el.visible === false || el.isMask) return false;
  if ((el.opacity ?? 1) < 1) return false;
  if (el.blendMode && el.blendMode !== "normal") return false;
  if (!hasAxisAlignedBox(el)) return false;
  if (el.type !== "rect" && el.type !== "frame") return false;
  if (el.effects?.some((ef) => ef && ef.enabled !== false && ef.type === "tear")) return false;
  if (el.fillEnabled === false || !el.fills || el.fills.length === 0) return false;
  return topmostOpaqueFillIndex(el.fills, resolveAssetUri) >= 0;
}

export function isContainerFillOccluded(
  boxW: number,
  boxH: number,
  children: DesignElement[],
  scrollX: number,
  scrollY: number,
  resolveAssetUri: AssetUriResolver
): boolean {
  if (boxW <= 0 || boxH <= 0 || children.length === 0) return false;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (hasNonZeroBorderRadius(child)) continue;
    if (!isOpaqueRectLayer(child, resolveAssetUri)) continue;
    const left = child.x - scrollX;
    const top = child.y - scrollY;
    if (left <= 0 && top <= 0 && left + child.width >= boxW && top + child.height >= boxH) {
      return true;
    }
  }
  return false;
}

export function isSiblingOccluded(
  el: DesignElement,
  siblings: DesignElement[],
  resolveAssetUri: AssetUriResolver,
  startIndex = 0
): boolean {
  if (el.type !== "rect" || !hasAxisAlignedBox(el)) return false;
  if (el.effects && el.effects.some((ef) => ef && ef.enabled !== false)) return false;
  for (let i = startIndex; i < siblings.length; i++) {
    const top = siblings[i];
    if (!isOpaqueRectLayer(top, resolveAssetUri)) continue;
    if (hasNonZeroBorderRadius(top) && !hasSameRounding(el, top)) continue;
    if (
      top.x <= el.x &&
      top.y <= el.y &&
      top.x + top.width >= el.x + el.width &&
      top.y + top.height >= el.y + el.height
    ) {
      return true;
    }
  }
  return false;
}
