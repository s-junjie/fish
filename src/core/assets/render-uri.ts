import { signal } from "@preact/signals";
import type { AssetRef } from "../dsl/types";
import { isAssetMarker, sliceImageBlob } from "./asset-source";
import { assetUriForUrl, displayUriFor, onAssetUrlReady, PLACEHOLDER_URI, releaseAssetUrls } from "./asset-url";

const PROXY_TIERS = [256, 512, 1024, 2048] as const;
const MAX_ENTRIES = 256;
const RELEASE_SETTLE_MS = 1200;
const BLOB_IDLE_MS = 3000;
const MAX_DECODE_JOBS = 2;

let activeDecodeJobs = 0;
const decodeQueue: Array<() => void> = [];

function scheduleDecodeJob<T>(job: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeDecodeJobs += 1;
      Promise.resolve()
        .then(job)
        .then(resolve, reject)
        .finally(() => {
          activeDecodeJobs -= 1;
          const next = decodeQueue.shift();
          if (next) next();
        });
    };
    if (activeDecodeJobs < MAX_DECODE_JOBS) start();
    else decodeQueue.push(start);
  });
}


interface Entry {
  source: string;
  epoch: number;
  opaque: boolean | null;
  probing: boolean;
  shared: string | null;
  sharing: boolean;
  sharedAttempted: boolean;
  tiers: Map<number, string>;
  tierBlobs: Map<number, Blob>;
  bakes: Map<number, Promise<Blob | null>>;
  inline: Map<number, string>;
  attempted: Set<number>;
  desired: number | "shared" | null;
  released: boolean;
  loading: Promise<Blob | null> | null;
  blob: Blob | null;
  blobTimer: ReturnType<typeof setTimeout> | null;
}

const entries = new Map<string, Entry>();
const sources = new Map<string, string>();
let notifyTimer: ReturnType<typeof setTimeout> | null = null;
let pageEpoch = 0;
let currentPageId: string | null = null;
let storedUriDepth = 0;
let storedUriAlways = false;

export const renderUriRevision = signal(0);

onAssetUrlReady(() => notify());
const listeners = new Set<() => void>();

export function onRenderUriReady(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  if (notifyTimer !== null) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    renderUriRevision.value += 1;
    for (const listener of listeners) listener();
  }, 40);
}

function usable(): boolean {
  return (
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof createImageBitmap === "function" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof fetch === "function"
  );
}

export function sourceUriFor(uri: string): string {
  return sources.get(uri) ?? assetUriForUrl(uri) ?? uri;
}

export function imageProxyTier(deviceEdge: number): number | null {
  if (!(deviceEdge > 0)) return null;
  for (const tier of PROXY_TIERS) if (tier >= deviceEdge) return tier;
  return null;
}

export function preferStoredUris(enabled = true): void {
  storedUriAlways = enabled;
}

export function isPlaceholderUri(uri: string): boolean {
  return uri === PLACEHOLDER_URI;
}

export function withStoredUris<T>(run: () => T): T {
  storedUriDepth += 1;
  try {
    return run();
  } finally {
    storedUriDepth -= 1;
  }
}

function fallbackUri(uri: string): string {
  if (storedUriDepth > 0 || storedUriAlways) {
    return isAssetMarker(uri) ? displayUriFor(uri) : uri;
  }
  return PLACEHOLDER_URI;
}

function revoke(handle: string): void {
  sources.delete(handle);
  try {
    URL.revokeObjectURL(handle);
  } catch {}
}

function releaseTiers(entry: Entry): void {
  for (const handle of entry.tiers.values()) revoke(handle);
  entry.tiers.clear();
  entry.tierBlobs.clear();
  entry.bakes.clear();
  entry.inline.clear();
}

function releaseEntry(entry: Entry): void {
  entry.released = true;
  if (entry.blobTimer !== null) {
    clearTimeout(entry.blobTimer);
    entry.blobTimer = null;
  }
  entry.blob = null;
  if (entry.shared) revoke(entry.shared);
  entry.shared = null;
  releaseTiers(entry);
}

function entryFor(uri: string): Entry {
  const existing = entries.get(uri);
  if (existing) {
    entries.delete(uri);
    entries.set(uri, existing);
    return existing;
  }
  if (entries.size >= MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) {
      const evicted = entries.get(oldest);
      entries.delete(oldest);
      if (evicted) releaseEntry(evicted);
    }
  }
  const entry: Entry = {
    source: uri,
    epoch: pageEpoch,
    opaque: null,
    probing: false,
    shared: null,
    sharing: false,
    sharedAttempted: false,
    tiers: new Map(),
    tierBlobs: new Map(),
    bakes: new Map(),
    inline: new Map(),
    attempted: new Set(),
    desired: null,
    released: false,
    loading: null,
    blob: null,
    blobTimer: null
  };
  entries.set(uri, entry);
  return entry;
}

function idle(run: () => void): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
    .requestIdleCallback;
  if (ric) ric(run, { timeout: 2000 });
  else setTimeout(run, 0);
}

function dropBlobLater(entry: Entry): void {
  if (entry.blobTimer !== null) clearTimeout(entry.blobTimer);
  entry.blobTimer = setTimeout(() => {
    entry.blobTimer = null;
    if (entry.bakes.size > 0 || entry.probing || entry.sharing || entry.loading) {
      dropBlobLater(entry);
      return;
    }
    entry.blob = null;
  }, BLOB_IDLE_MS);
}

function loadBlob(entry: Entry): Promise<Blob | null> {
  if (entry.blob) {
    dropBlobLater(entry);
    return Promise.resolve(entry.blob);
  }
  if (entry.loading) return entry.loading;
  const pending = (isAssetMarker(entry.source)
    ? sliceImageBlob(entry.source)
    : fetch(entry.source).then((response) => (response.ok ? response.blob() : null)))
    .then((blob) => {
      if (blob && !entry.released) {
        entry.blob = blob;
        dropBlobLater(entry);
      }
      return blob;
    })
    .catch(() => null)
    .finally(() => {
      if (entry.loading === pending) entry.loading = null;
    });
  entry.loading = pending;
  return pending;
}

function checkBitmapOpaque(bitmap: ImageBitmap): boolean {
  const maxSample = 128;
  const w = Math.max(1, Math.min(bitmap.width, maxSample));
  const h = Math.max(1, Math.min(bitmap.height, maxSample));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof ctx.clearRect !== "function" || typeof ctx.getImageData !== "function") return false;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return false;
  }
  return true;
}

function isSynchronouslyOpaqueUri(uri: string): boolean {
  const scheme = uri.slice(0, 32).toLowerCase();
  if (scheme.startsWith("data:")) {
    return scheme.startsWith("data:image/jpeg") || scheme.startsWith("data:image/jpg");
  }
  return /\.(jpe?g)(?:[?#]|$)/i.test(uri);
}

export function isAssetOpaque(uri: string): boolean {
  if (!uri) return false;
  if (isSynchronouslyOpaqueUri(uri)) return true;
  const known = entries.get(uri);
  if (known && known.opaque !== null) return known.opaque;
  if (!usable()) return false;
  if (known?.probing) return false;
  const entry = entryFor(uri);
  if (entry.opaque !== null) return entry.opaque;
  if (entry.probing) return false;
  if (entry.desired !== null && entry.desired !== "shared") return false;
  entry.probing = true;
  idle(() => {
    void scheduleDecodeJob(async () => {
      try {
        const blob = await loadBlob(entry);
        if (!blob) {
          entry.opaque = false;
          return;
        }
        const bitmap = await createImageBitmap(blob);
        try {
          entry.opaque = checkBitmapOpaque(bitmap);
        } finally {
          bitmap.close?.();
        }
      } catch {
        entry.opaque = false;
      }
    })
      .catch(() => {
        entry.opaque = false;
      })
      .finally(() => {
        entry.probing = false;
        notify();
      });
  });
  return false;
}

function largerTierBlob(entry: Entry, tier: number): Blob | undefined {
  let best: Blob | undefined;
  let bestTier = Number.POSITIVE_INFINITY;
  for (const [size, blob] of entry.tierBlobs) {
    if (size <= tier || size >= bestTier) continue;
    bestTier = size;
    best = blob;
  }
  return best;
}

async function bakeTierBlobNow(entry: Entry, tier: number): Promise<Blob | null> {
  return scheduleDecodeJob(async () => {
    if (entry.released) return null;
    const blob =
      (entry.blob || entry.loading ? largerTierBlob(entry, tier) : undefined) ?? (await loadBlob(entry));
    if (!blob) return null;
    const bitmap = await createImageBitmap(blob);
    try {
      if (entry.opaque === null) {
        entry.opaque = checkBitmapOpaque(bitmap);
      }
      const edge = Math.max(bitmap.width, bitmap.height);
      if (edge <= tier) return null;
      const ratio = tier / edge;
      const width = Math.max(1, Math.round(bitmap.width * ratio));
      const height = Math.max(1, Math.round(bitmap.height * ratio));
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const out = await canvas.convertToBlob({ type: "image/webp", quality: 0.82 });
      if (entry.released) return out;
      entry.tierBlobs.set(tier, out);
      return out;
    } finally {
      bitmap.close?.();
    }
  });
}

function bakeTierBlob(entry: Entry, tier: number): Promise<Blob | null> {
  const known = entry.tierBlobs.get(tier);
  if (known) return Promise.resolve(known);
  const running = entry.bakes.get(tier);
  if (running) return running;
  const job = bakeTierBlobNow(entry, tier);
  entry.bakes.set(tier, job);
  void job.catch(() => null).then(() => {
    if (entry.bakes.get(tier) === job) entry.bakes.delete(tier);
  });
  return job;
}

async function bakeTiers(entry: Entry, tiers: readonly number[]): Promise<boolean> {
  let changed = false;
  for (const tier of tiers) {
    if (entry.released) return changed;
    const out = await bakeTierBlob(entry, tier);
    if (!out) {
      if (entry.blob && !entry.shared && !entry.released) {
        const handle = URL.createObjectURL(entry.blob);
        sources.set(handle, entry.source);
        entry.shared = handle;
        entry.sharedAttempted = true;
        changed = true;
      }
      continue;
    }
    if (entry.released) return changed;
    if (entry.tiers.has(tier)) continue;
    const handle = URL.createObjectURL(out);
    sources.set(handle, entry.source);
    entry.tiers.set(tier, handle);
    changed = true;
  }
  return changed;
}

async function blobDataUri(blob: Blob): Promise<string | null> {
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return `data:${blob.type};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

export async function proxyInlineUri(uri: string, edge: number): Promise<string | null> {
  if (!uri || !uri.startsWith("data:") || !usable()) return null;
  const tier = imageProxyTier(edge);
  if (tier === null) return null;
  const entry = entryFor(uri);
  const cached = entry.inline.get(tier);
  if (cached) return cached;
  let blob: Blob | null = null;
  try {
    blob = await bakeTierBlob(entry, tier);
  } catch {
    blob = null;
  }
  if (!blob || entry.released) return null;
  const inline = await blobDataUri(blob);
  if (!inline || entry.released) return null;
  entry.inline.set(tier, inline);
  return inline;
}

function ensureTiers(entry: Entry, tiers: readonly number[]): void {
  const wanted = tiers.filter((tier) => !entry.tiers.has(tier) && !entry.attempted.has(tier));
  if (wanted.length === 0) return;
  for (const tier of wanted) entry.attempted.add(tier);
  idle(() => {
    void (async () => {
      let changed = false;
      try {
        changed = await bakeTiers(entry, wanted);
      } catch {
      } finally {
        if (changed) notify();
      }
    })();
  });
}

function ensureShared(entry: Entry): void {
  if (entry.shared || entry.sharing || entry.sharedAttempted || entry.released) return;
  entry.sharing = true;
  entry.sharedAttempted = true;
  idle(() => {
    void (async () => {
      let changed = false;
      try {
        const blob = await loadBlob(entry);
        if (!blob || entry.released) return;
        const handle = URL.createObjectURL(blob);
        sources.set(handle, entry.source);
        entry.shared = handle;
        changed = true;
      } catch {
      } finally {
        entry.sharing = false;
        if (changed) notify();
      }
    })();
  });
}

function smallerBakedTier(entry: Entry, tier: number): string | undefined {
  let best: string | undefined;
  let bestTier = -1;
  for (const [size, handle] of entry.tiers) {
    if (size >= tier || size <= bestTier) continue;
    bestTier = size;
    best = handle;
  }
  return best;
}

function largerBakedTier(entry: Entry, tier: number): string | undefined {
  let best: string | undefined;
  let bestTier = Number.POSITIVE_INFINITY;
  for (const [size, handle] of entry.tiers) {
    if (size < tier || size >= bestTier) continue;
    bestTier = size;
    best = handle;
  }
  return best;
}

function largestBakedTier(entry: Entry): string | undefined {
  let best: string | undefined;
  let bestTier = -1;
  for (const [size, handle] of entry.tiers) {
    if (size <= bestTier) continue;
    bestTier = size;
    best = handle;
  }
  return best;
}

export function imageRenderUri(
  asset: Pick<AssetRef, "uri" | "width" | "height">,
  deviceWidth: number,
  deviceHeight: number
): string {
  const uri = asset.uri;
  if (!uri) return uri;
  if (!uri.startsWith("data:") && !isAssetMarker(uri)) return uri;
  if (!usable()) return uri;
  const entry = entryFor(uri);
  entry.epoch = pageEpoch;
  const naturalEdge = Math.max(asset.width ?? 0, asset.height ?? 0);
  const tier = imageProxyTier(Math.max(deviceWidth, deviceHeight));
  if (tier !== null && naturalEdge > tier) {
    entry.desired = tier;
    ensureTiers(entry, [tier]);
    const settled =
      entry.tiers.get(tier) ?? largerBakedTier(entry, tier) ?? smallerBakedTier(entry, tier) ?? entry.shared;
    return settled ?? fallbackUri(uri);
  }
  entry.desired = "shared";
  ensureShared(entry);
  return entry.shared ?? largestBakedTier(entry) ?? fallbackUri(uri);
}

function liveHandles(): Set<string> | null {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || typeof doc.querySelectorAll !== "function") return null;
  const nodes = doc.querySelectorAll('image, feImage, img[src^="blob:"]');
  const live = new Set<string>();
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i];
    const href = el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? el.getAttribute("src");
    if (href && href.startsWith("blob:")) live.add(href);
  }
  return live;
}

function keepTier(entry: Entry, tier: number, handle: string, live: Set<string> | null): boolean {
  if (live) return live.has(handle);
  return tier === entry.desired;
}

function keepShared(entry: Entry, live: Set<string> | null): boolean {
  if (!entry.shared) return false;
  if (live) return live.has(entry.shared);
  return entry.desired === "shared";
}

export function releaseIdleTiers(): void {
  const live = liveHandles();
  let changed = false;
  for (const entry of entries.values()) {
    for (const [tier, handle] of [...entry.tiers]) {
      if (keepTier(entry, tier, handle, live)) continue;
      entry.tiers.delete(tier);
      entry.attempted.delete(tier);
      entry.tierBlobs.delete(tier);
      entry.inline.delete(tier);
      revoke(handle);
      changed = true;
    }
    if (entry.shared && !keepShared(entry, live)) {
      revoke(entry.shared);
      entry.shared = null;
      entry.sharedAttempted = false;
      changed = true;
    }
  }
  if (changed && !live) notify();
}

let releaseTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleTierRelease(delayMs = RELEASE_SETTLE_MS): void {
  if (releaseTimer !== null) clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => {
    releaseTimer = null;
    releaseIdleTiers();
  }, delayMs);
}

export function releaseAsset(uri: string): void {
  const entry = entries.get(uri);
  if (!entry) return;
  entries.delete(uri);
  releaseEntry(entry);
  notify();
}

export function releasePageTextures(): void {
  let changed = false;
  for (const [uri, entry] of [...entries]) {
    if (entry.epoch >= pageEpoch) continue;
    entries.delete(uri);
    releaseEntry(entry);
    changed = true;
  }
  if (changed) notify();
}

let pageReleaseTimer: ReturnType<typeof setTimeout> | null = null;

export function enterPage(pageId: string | null, releaseDelayMs = 2600): void {
  if (pageId === currentPageId) return;
  currentPageId = pageId;
  pageEpoch += 1;
  if (pageReleaseTimer !== null) clearTimeout(pageReleaseTimer);
  pageReleaseTimer = setTimeout(() => {
    pageReleaseTimer = null;
    releasePageTextures();
  }, releaseDelayMs);
}

export function restoreSourceUris(
  root: ParentNode,
  doc?: { assets?: ReadonlyArray<{ id: string; uri: string }> }
): void {
  const assetUriById = doc?.assets?.length
    ? new Map(doc.assets.map((asset) => [asset.id, asset.uri]))
    : null;
  const images = root.querySelectorAll("image, feImage");
  for (let i = 0; i < images.length; i++) {
    const el = images[i];
    const assetId = el.getAttribute("data-asset-id");
    for (const attr of ["href", "xlink:href"]) {
      const value = el.getAttribute(attr);
      if (!value) continue;
      if (value.startsWith("blob:")) {
        el.setAttribute(attr, sourceUriFor(value));
      } else if (isPlaceholderUri(value) && assetId) {
        const rawUri = assetUriById?.get(assetId);
        if (rawUri) el.setAttribute(attr, rawUri);
      }
    }
    if (assetId !== null) el.removeAttribute("data-asset-id");
  }
}

export function resetRenderUris(): void {
  for (const entry of entries.values()) releaseEntry(entry);
  entries.clear();
  sources.clear();
  pageEpoch = 0;
  currentPageId = null;
  storedUriDepth = 0;
  storedUriAlways = false;
  releaseAssetUrls();
  if (notifyTimer !== null) {
    clearTimeout(notifyTimer);
    notifyTimer = null;
  }
  if (releaseTimer !== null) {
    clearTimeout(releaseTimer);
    releaseTimer = null;
  }
  if (pageReleaseTimer !== null) {
    clearTimeout(pageReleaseTimer);
    pageReleaseTimer = null;
  }
}
