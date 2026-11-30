import type { AssetRef, ImagePaint } from "../../core/dsl/types";
import { croppedPlacement, type CropBox } from "../../core/geometry/image-crop";
import { imagePreserveAspectRatio } from "../../core/geometry/image-fit";
import { displayUriFor } from "../../core/assets/asset-url";

export interface ImagePaintImage {
  href: string;
  x: number;
  y: number;
  width: number;
  height: number;
  preserveAspectRatio: string;
  transform?: string;
}

export function imagePaintImage(
  paint: ImagePaint,
  box: CropBox,
  asset: Pick<AssetRef, "uri" | "width" | "height">,
  href: string = displayUriFor(asset.uri)
): ImagePaintImage | null {
  if (!asset.uri) return null;
  const natural =
    asset.width && asset.height ? { width: asset.width, height: asset.height } : null;
  const placement = croppedPlacement(paint, box, natural);
  if (placement && natural) {
    return {
      href,
      x: 0,
      y: 0,
      width: natural.width,
      height: natural.height,
      preserveAspectRatio: "none",
      transform: placement.transform
    };
  }
  return {
    href,
    x: 0,
    y: 0,
    width: box.width,
    height: box.height,
    preserveAspectRatio: imagePreserveAspectRatio(paint)
  };
}
