import { createId } from "../id";
import { createImageFillElement } from "../dsl/image-fill";
import { MAX_IMAGE_EDGE } from "../interactions/image-loader";
import type { AssetRef } from "../dsl/types";
import type { AssetInsertResult, AssetInsertTarget, AssetSearchResult } from "./types";

const LOAD_PROBE_TIMEOUT_MS = 8000;

export function probeImage(src: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (value: { width: number; height: number } | null) => {
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    img.onload = () => settle({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => settle(null);
    timer = setTimeout(() => settle(null), LOAD_PROBE_TIMEOUT_MS);
    img.src = src;
  });
}

export async function insertRemoteImage(
  result: AssetSearchResult,
  target: AssetInsertTarget
): Promise<AssetInsertResult> {
  const first = result.src?.trim() || result.preview?.trim();
  if (!first) throw new Error("assets.searchFailed");

  let uri = first;
  let size = await probeImage(uri);
  const fallback = result.preview?.trim();
  if (!size && fallback && fallback !== uri) {
    uri = fallback;
    size = await probeImage(uri);
  }
  if (!size) throw new Error("assets.imageUnavailable");

  const requested = result.displayMaxDimension;
  const cap = Math.min(requested !== undefined && requested > 0 ? requested : MAX_IMAGE_EDGE, MAX_IMAGE_EDGE);
  const longestEdge = Math.max(size.width, size.height);
  const scale = Math.min(1, cap / longestEdge);
  const asset: AssetRef = {
    id: createId("asset"),
    name: result.name,
    uri,
    width: size.width,
    height: size.height,
    credit: result.credit && { name: result.credit.name, url: result.credit.url }
  };
  const element = createImageFillElement({
    name: result.name,
    x: Math.round(target.x),
    y: Math.round(target.y),
    width: Math.round(size.width * scale),
    height: Math.round(size.height * scale),
    assetId: asset.id,
    fit: "cover"
  });
  return { element, asset };
}
