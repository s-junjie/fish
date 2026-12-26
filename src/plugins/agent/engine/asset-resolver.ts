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

const CHAT_HANDLE_RE = /^chat:(\d+)$/i;

function promoteChatImageHandles(
  doc: DesignDocument,
  opsInput: unknown[],
  turnImages?: readonly string[]
): { doc: DesignDocument; ops: unknown[]; unresolved: string[] } {
  const unresolved: string[] = [];
  const nextAssets = doc.assets ? [...doc.assets] : [];
  let assetsChanged = false;
  const availableCount = turnImages?.length ?? 0;

  const ensureAsset = (uri: string, index: number): string => {
    const existing = nextAssets.find((a) => a.uri === uri);
    if (existing) return existing.id;
    const id = `asset_chat_${index}_${Date.now().toString(36)}`;
    nextAssets.push({ id, name: `Chat Image ${index + 1}`, uri });
    assetsChanged = true;
    return id;
  };

  const nextOps: unknown[] = [];
  for (const op of opsInput) {
    if (!op || typeof op !== "object") {
      nextOps.push(op);
      continue;
    }
    const rec = op as Record<string, unknown>;
    if (rec.op !== "insert-photo") {
      nextOps.push(op);
      continue;
    }
    const candidate =
      (typeof rec.url === "string" && rec.url.trim()) ||
      (typeof rec.src === "string" && rec.src.trim()) ||
      (typeof rec.query === "string" && rec.query.trim()) ||
      "";
    const match = CHAT_HANDLE_RE.exec(candidate);
    if (!match) {
      nextOps.push(op);
      continue;
    }
    const idx = Number(match[1]);
    const uri = turnImages && idx >= 0 && idx < turnImages.length ? turnImages[idx] : undefined;
    if (!uri) {
      unresolved.push(
        `photo:chat:${idx} (invalid or expired handle; ${availableCount > 0 ? `valid handles: chat:0..chat:${availableCount - 1}` : "no chat images attached in this turn"})`
      );
      continue;
    }
    const assetId = ensureAsset(uri, idx);
    const { url: _u, src: _s, query: _q, ...rest } = rec;
    nextOps.push({ ...rest, assetId });
  }

  return {
    doc: assetsChanged ? { ...doc, assets: nextAssets } : doc,
    ops: nextOps,
    unresolved
  };
}

export async function resolveHtmlAssetsInOps(
  doc: DesignDocument,
  opsInput: unknown[],
  opts: { embed?: boolean; turnImages?: readonly string[] } = {}
): Promise<HtmlAssetResolution> {
  const promoted = promoteChatImageHandles(doc, opsInput, opts.turnImages);
  const res = await resolveDeclarativeAssetOps(promoted.doc, promoted.ops, {
    embed: opts.embed ?? true,
    resolvePhotoUrl: resolveBrowserPhotoUrl,
    probeVideoUrl: probeVideoUrlSize
  });
  if (promoted.unresolved.length === 0) return res;
  return {
    ...res,
    unresolved: [...promoted.unresolved, ...res.unresolved]
  };
}
