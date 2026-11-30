import type { DesignDocument, Paint } from "../../core/dsl/types";
import { buildCssGradient, isGradientPaint } from "../../core/geometry/gradient-utils";
import { patternCssBackground } from "../../core/geometry/pattern-tile";
import { gradientKindLabel, isGradientKind } from "../paint-kind";
import { parseColorAlpha } from "../../core/geometry/color-utils";
import { t } from "../../i18n";
import { displayUriFor } from "../../core/assets/asset-url";


export function paintSwatchBackground(
  paint: Paint | undefined,
  fallback: string,
  imageUri?: (paint: Paint) => string | undefined
): string {
  if (!paint) return fallback;
  if (paint.type === "solid") return paint.color;
  if (paint.type === "pattern") return patternCssBackground(paint);
  if (isGradientPaint(paint)) {
    return buildCssGradient(paint);
  }
  if (paint.type === "image") {
    const uri = imageUri?.(paint);
    return uri ? `url("${uri}") center / cover no-repeat` : fallback;
  }
  return fallback;
}

export const IMAGE_SWATCH_FALLBACK = "#333333";

export function paintImageUri(doc: DesignDocument | undefined): (paint: Paint) => string | undefined {
  const assets = doc?.assets ?? [];
  return (paint) => {
    if (paint.type !== "image") return undefined;
    const uri = assets.find((asset) => asset.id === paint.assetId)?.uri;
    return uri ? displayUriFor(uri) : undefined;
  };
}

export function paintRowLabel(paint: Paint, imageName?: string): string {
  if (paint.type === "image") return imageName || t("paint.image");
  if (paint.type === "pattern") return t(`pattern.${paint.motif}`);
  if (isGradientKind(paint.type)) return gradientKindLabel(paint.type);
  return paint.type;
}

export function paintGhostLabel(paint: Paint, imageName?: string): string {
  if (paint.type === "solid") return parseColorAlpha(paint.color).hex6.toUpperCase();
  return paintRowLabel(paint, imageName);
}
