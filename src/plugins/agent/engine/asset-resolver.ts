import type { DesignDocument } from "../../../core/dsl/types";
import {
  resolveDeclarativeAssetOps,
  withAssetTimeout,
  type DeclarativeAssetResolution,
  type ResolvedPhotoData
} from "../../_shared/agent-core/asset-ops";

const MEDIA_TIMEOUT_MS = 4500;
const MAX_EMBED_BYTES = 12 * 1024 * 1024;
const MAX_EMBED_EDGE = 4096;

function encodeCanvasDataUri(canvas: HTMLCanvasElement): string {
  const webp = canvas.toDataURL("image/webp", 1);
  return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/png");
}

export type HtmlAssetResolution = DeclarativeAssetResolution;

function probeImageUrlSize(url: string): Promise<{ width: number; height: number } | null> {
  if (typeof Image === "undefined") return Promise.resolve(null);
  return withAssetTimeout(
    new Promise<{ width: number; height: number } | null>((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () =>
        resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null);
      img.onerror = () => resolve(null);
      img.src = url;
    }),
    MEDIA_TIMEOUT_MS,
    null
  );
}

function blobToDataUrl(blob: Blob): Promise<string | null> {
  if (typeof FileReader === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

async function tryEmbedImageInBrowser(url: string): Promise<ResolvedPhotoData | null> {
  if (typeof fetch !== "function" || typeof document === "undefined") return null;
  try {
    const res = await withAssetTimeout(fetch(url, { mode: "cors" }), MEDIA_TIMEOUT_MS, null);
    if (!res || !res.ok) return null;
    const blob = await withAssetTimeout(res.blob(), MEDIA_TIMEOUT_MS, null);
    if (!blob || blob.size === 0 || blob.size > MAX_EMBED_BYTES) return null;
    const mime = (blob.type || "").toLowerCase();
    if (mime && !mime.startsWith("image/")) return null;

    if (mime === "image/svg+xml") {
      const uri = await blobToDataUrl(blob);
      return uri ? { uri, embedded: true } : null;
    }

    if (typeof createImageBitmap === "function") {
      const bitmap = await withAssetTimeout(createImageBitmap(blob), MEDIA_TIMEOUT_MS, null);
      if (bitmap) {
        try {
          const longest = Math.max(bitmap.width, bitmap.height);
          const scale = longest > MAX_EMBED_EDGE ? MAX_EMBED_EDGE / longest : 1;
          const width = Math.max(1, Math.round(bitmap.width * scale));
          const height = Math.max(1, Math.round(bitmap.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0, width, height);
            const uri = encodeCanvasDataUri(canvas);
            if (uri.startsWith("data:")) return { uri, width, height, embedded: true };
          }
        } finally {
          bitmap.close?.();
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveBrowserPhotoUrl(url: string, opts: { embed: boolean }): Promise<ResolvedPhotoData | null> {
  if (opts.embed) {
    const embedded = await tryEmbedImageInBrowser(url);
    if (embedded) return embedded;
  }
  const size = await probeImageUrlSize(url);
  return {
    uri: url,
    ...(size ? { width: size.width, height: size.height } : {}),
    embedded: false
  };
}

function probeVideoUrlSize(url: string): Promise<{ width: number; height: number; duration?: number } | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return withAssetTimeout(
    new Promise<{ width: number; height: number; duration?: number } | null>((resolve) => {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      const cleanup = () => {
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute("src");
        video.load();
      };
      video.onloadedmetadata = () => {
        const w = video.videoWidth || 640;
        const h = video.videoHeight || 360;
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
        cleanup();
        resolve({ width: w, height: h, ...(dur ? { duration: dur } : {}) });
      };
      video.onerror = () => {
        cleanup();
        resolve(null);
      };
      video.src = url;
    }),
    MEDIA_TIMEOUT_MS,
    null
  );
}

export function resolveHtmlAssetsInOps(
  doc: DesignDocument,
  opsInput: unknown[],
  opts: { embed?: boolean } = {}
): Promise<HtmlAssetResolution> {
  return resolveDeclarativeAssetOps(doc, opsInput, {
    embed: opts.embed ?? true,
    resolvePhotoUrl: resolveBrowserPhotoUrl,
    probeVideoUrl: probeVideoUrlSize
  });
}
