import { isAssetMarker, sliceImageBlob, sliceKey, slicedAssetFor } from "./asset-source";

export const PLACEHOLDER_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";

const urls = new Map<string, { key: string; url: string }>();
const pending = new Map<string, Promise<string | null>>();
const failed = new Map<string, string>();
const listeners = new Set<() => void>();

export function assetUriForUrl(url: string): string | null {
  for (const [uri, hit] of urls) {
    if (hit.url === url) return uri;
  }
  return null;
}

export function onAssetUrlReady(next: () => void): () => void {
  listeners.add(next);
  return () => listeners.delete(next);
}

function readyUrl(uri: string): string | null {
  const hit = urls.get(uri);
  if (!hit) return null;
  const slice = slicedAssetFor(uri);
  if (!slice || sliceKey(slice) !== hit.key) {
    urls.delete(uri);
    try {
      URL.revokeObjectURL(hit.url);
    } catch {}
    return null;
  }
  return hit.url;
}

export function ensureAssetUrl(uri: string): Promise<string | null> {
  const running = pending.get(uri);
  if (running) return running;
  const slice = slicedAssetFor(uri);
  if (!slice) return Promise.resolve(null);
  const key = sliceKey(slice);
  if (failed.get(uri) === key) return Promise.resolve(null);
  const job = (async () => {
    let created = false;
    try {
      const blob = await sliceImageBlob(uri);
      if (!blob) {
        failed.set(uri, key);
        return null;
      }
      const old = urls.get(uri);
      if (old && old.key === key) return old.url;
      if (old) URL.revokeObjectURL(old.url);
      const url = URL.createObjectURL(blob);
      urls.set(uri, { key, url });
      failed.delete(uri);
      created = true;
      return url;
    } catch {
      failed.set(uri, key);
      return null;
    } finally {
      pending.delete(uri);
      if (created) {
        for (const notify of listeners) notify();
      }
    }
  })();
  pending.set(uri, job);
  return job;
}

export function displayUriFor(uri: string): string {
  if (!isAssetMarker(uri)) return uri;
  const ready = readyUrl(uri);
  if (ready) return ready;
  void ensureAssetUrl(uri);
  return PLACEHOLDER_URI;
}

export async function assetDisplayUri(uri: string): Promise<string> {
  if (!isAssetMarker(uri)) return uri;
  return readyUrl(uri) ?? (await ensureAssetUrl(uri)) ?? uri;
}

export function releaseAssetUrls(): void {
  for (const { url } of urls.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
  urls.clear();
  pending.clear();
  failed.clear();
}
