import { isIframeVideoUrl } from "../interactions/video-loader";

const MAX_POSTER_EDGE = 1024;
const MAX_POSTER_CACHE = 64;
const SYNC_DECODE_LIMIT_CHARS = 262_144;

const blobUrlCache = new Map<string, string>();
const pendingBlobDecode = new Map<string, Promise<string | null>>();
const posterCache = new Map<string, HTMLCanvasElement | OffscreenCanvas>();
const pendingPosters = new Set<string>();
const failedPosters = new Set<string>();
const readyListeners = new Set<(uri: string) => void>();
const blobReadyListeners = new Set<(uri: string) => void>();

export function onVideoPosterReady(listener: (uri: string) => void): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

export function onVideoBlobReady(listener: (uri: string) => void): () => void {
  blobReadyListeners.add(listener);
  return () => {
    blobReadyListeners.delete(listener);
  };
}

function notifyPosterReady(uri: string): void {
  for (const listener of readyListeners) listener(uri);
}

function notifyBlobReady(uri: string): void {
  for (const listener of blobReadyListeners) listener(uri);
}

function dataUriToBlobSync(uri: string): Blob | null {
  const comma = uri.indexOf(",");
  if (comma < 0) return null;
  const header = uri.slice(5, comma);
  const isBase64 = header.endsWith(";base64");
  const mime = (isBase64 ? header.slice(0, -7) : header) || "video/mp4";
  const payload = uri.slice(comma + 1);
  try {
    if (isBase64) {
      const binary = atob(payload);
      const len = binary.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(payload)], { type: mime });
  } catch {
    return null;
  }
}

export function registerVideoBlob(uri: string, blob: Blob): string {
  if (!uri || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return uri;
  const hit = blobUrlCache.get(uri);
  if (hit) return hit;
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(uri, url);
  return url;
}

function resolveBlobUrlAsync(uri: string): Promise<string | null> {
  const hit = blobUrlCache.get(uri);
  if (hit) return Promise.resolve(hit);
  const existing = pendingBlobDecode.get(uri);
  if (existing) return existing;
  if (typeof fetch !== "function" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return Promise.resolve(null);
  }
  const promise = fetch(uri)
    .then((res) => (res.ok ? res.blob() : null))
    .then((blob) => {
      pendingBlobDecode.delete(uri);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      blobUrlCache.set(uri, url);
      notifyBlobReady(uri);
      return url;
    })
    .catch(() => {
      pendingBlobDecode.delete(uri);
      return null;
    });
  pendingBlobDecode.set(uri, promise);
  return promise;
}

export function getVideoBlobUrlReady(uri: string): string | null {
  if (!uri) return null;
  if (!uri.startsWith("data:")) return uri;
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return uri;
  const hit = blobUrlCache.get(uri);
  if (hit) return hit;
  if (uri.length <= SYNC_DECODE_LIMIT_CHARS) {
    const blob = dataUriToBlobSync(uri);
    if (!blob) return uri;
    const url = URL.createObjectURL(blob);
    blobUrlCache.set(uri, url);
    return url;
  }
  void resolveBlobUrlAsync(uri);
  return null;
}

export function getVideoBlobUrl(uri: string): string {
  return getVideoBlobUrlReady(uri) ?? uri;
}

function capturePosterFromSrc(uri: string, src: string): void {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  if (!src.startsWith("blob:") && !src.startsWith("data:")) {
    video.crossOrigin = "anonymous";
  }

  let finished = false;
  const cleanup = () => {
    video.onloadeddata = null;
    video.onseeked = null;
    video.onerror = null;
    video.removeAttribute("src");
    try {
      video.load();
    } catch {}
  };

  const capture = () => {
    if (finished) return;
    finished = true;
    pendingPosters.delete(uri);
    try {
      const vw = video.videoWidth || 0;
      const vh = video.videoHeight || 0;
      if (vw > 0 && vh > 0) {
        const scale = Math.min(1, MAX_POSTER_EDGE / Math.max(vw, vh));
        const cw = Math.max(1, Math.round(vw * scale));
        const ch = Math.max(1, Math.round(vh * scale));
        const canvas: HTMLCanvasElement | OffscreenCanvas =
          typeof OffscreenCanvas !== "undefined"
            ? new OffscreenCanvas(cw, ch)
            : Object.assign(document.createElement("canvas"), { width: cw, height: ch });
        const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
        if (ctx) {
          ctx.drawImage(video, 0, 0, cw, ch);
          if (posterCache.size >= MAX_POSTER_CACHE) {
            const first = posterCache.keys().next().value;
            if (first !== undefined) posterCache.delete(first);
          }
          posterCache.set(uri, canvas);
          cleanup();
          notifyPosterReady(uri);
          return;
        }
      }
      failedPosters.add(uri);
    } catch {
      failedPosters.add(uri);
    }
    cleanup();
  };

  video.onloadeddata = () => {
    if (video.readyState >= 2 && video.videoWidth > 0) {
      capture();
    }
  };
  video.onseeked = capture;
  video.onerror = () => {
    if (finished) return;
    finished = true;
    pendingPosters.delete(uri);
    failedPosters.add(uri);
    cleanup();
  };

  video.src = src;
}

export function getVideoPoster(uri: string): HTMLCanvasElement | OffscreenCanvas | null {
  if (!uri || isIframeVideoUrl(uri)) return null;
  const hit = posterCache.get(uri);
  if (hit) return hit;
  if (pendingPosters.has(uri) || failedPosters.has(uri)) return null;
  if (typeof document === "undefined") return null;

  pendingPosters.add(uri);
  if (uri.startsWith("data:") && uri.length > SYNC_DECODE_LIMIT_CHARS && !blobUrlCache.has(uri)) {
    void resolveBlobUrlAsync(uri).then((blobUrl) => {
      capturePosterFromSrc(uri, blobUrl ?? uri);
    });
    return null;
  }
  capturePosterFromSrc(uri, getVideoBlobUrl(uri));
  return null;
}

export function clearVideoPosterCache(): void {
  posterCache.clear();
  pendingPosters.clear();
  failedPosters.clear();
  pendingBlobDecode.clear();
  for (const url of blobUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
  blobUrlCache.clear();
}
