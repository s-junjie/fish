export const ASSET_IMAGE_TYPE = "image/webp";

export const ASSET_IMAGE_QUALITY = 1;

export function canvasDataUri(canvas: HTMLCanvasElement, quality = ASSET_IMAGE_QUALITY): string {
  const webp = canvas.toDataURL(ASSET_IMAGE_TYPE, quality);
  return webp.startsWith(`data:${ASSET_IMAGE_TYPE}`) ? webp : canvas.toDataURL("image/png");
}
