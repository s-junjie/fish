import type { AssetRef } from "../dsl/types";
import { externalFetch, isAbortFailure, publicProxyUrl } from "../net/external-fetch";
import { isAssetMarker, sliceImageBlob, slicedAssetFor } from "./asset-source";

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
  "image/heic": "heic",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-m4v": "m4v",
  "video/ogg": "ogv",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg"
};

const MIME_BY_EXTENSION: Record<string, string> = Object.entries(EXTENSION_BY_MIME).reduce<
  Record<string, string>
>((table, [mime, ext]) => {
  table[ext] ??= mime;
  return table;
}, {});

const DATA_URI_HEADER = /^data:([^;,]*)/i;

function pathExtension(uri: string): string | null {
  const path = uri.split(/[?#]/)[0];
  return /\.([a-z0-9]{1,8})$/i.exec(path)?.[1]?.toLowerCase() ?? null;
}

export function assetMimeType(uri: string): string | null {
  const trimmed = (uri || "").trim();
  if (!trimmed) return null;
  if (isAssetMarker(trimmed)) {
    const prefix = slicedAssetFor(trimmed)?.prefix;
    return prefix ? assetMimeType(prefix) : null;
  }
  if (trimmed.startsWith("data:")) {
    const mime = (DATA_URI_HEADER.exec(trimmed)?.[1] ?? "").trim().toLowerCase();
    return mime || null;
  }
  const ext = pathExtension(trimmed);
  return ext ? (MIME_BY_EXTENSION[ext] ?? null) : null;
}

export function assetExportExtension(asset: Pick<AssetRef, "uri">): string {
  const mime = assetMimeType(asset.uri);
  if (mime) {
    const known = EXTENSION_BY_MIME[mime];
    if (known) return known;
    const subtype = mime.split("/")[1]?.replace(/^x-/, "").replace(/\+.*$/, "");
    if (subtype && /^[a-z0-9]{1,8}$/.test(subtype)) return subtype;
  }
  return "bin";
}

export function assetExportName(asset: Pick<AssetRef, "uri" | "name">): string {
  const ext = assetExportExtension(asset);
  const base =
    (asset.name || "asset")
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, " ")
      .trim() || "asset";
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

export async function assetBytes(uri: string): Promise<Blob> {
  const trimmed = (uri || "").trim();
  if (!trimmed) throw new Error("empty-uri");

  if (isAssetMarker(trimmed)) {
    const sliced = await sliceImageBlob(trimmed);
    if (!sliced) throw new Error("asset-slice-missing");
    return sliced;
  }

  if (trimmed.startsWith("data:")) {
    const response = await fetch(trimmed);
    if (!response.ok) throw new Error(`data-uri-${response.status}`);
    return response.blob();
  }

  let response: Response | null = null;
  let directFailure: unknown;
  try {
    response = await externalFetch(trimmed);
  } catch (err) {
    if (isAbortFailure(err)) throw err;
    directFailure = err;
  }
  if (!response) {
    const proxy = publicProxyUrl(trimmed);
    if (!proxy) throw directFailure;
    response = await externalFetch(proxy);
  }
  if (!response.ok) throw new Error(`http-${response.status}`);
  return response.blob();
}

export type AssetExportResult = { ok: true; fileName: string } | { ok: false; reason: string };

export async function exportAssetOriginal(asset: AssetRef): Promise<AssetExportResult> {
  const fileName = assetExportName(asset);
  let blob: Blob;
  try {
    blob = await assetBytes(asset.uri);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "read-failed" };
  }
  downloadBlob(blob, fileName);
  return { ok: true, fileName };
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
