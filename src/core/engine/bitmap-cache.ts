import { isAssetMarker, sliceImageBlob } from "../assets/asset-source";

const MIP_TIERS = [256, 512, 1024, 2048] as const;
const MAX_DECODE_JOBS = 2;
const MAX_BITMAP_BYTES = 160 * 1024 * 1024;

export interface CachedBitmap {
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  bytes: number;
  tier: number;
}

interface AssetEntry {
  uri: string;
  tiers: Map<number, CachedBitmap>;
  inflight: Map<number, Promise<void>>;
  failed: Set<number>;
  lastUsed: number;
  naturalWidth: number;
  naturalHeight: number;
}

export class BitmapCache {
  private readonly entries = new Map<string, AssetEntry>();
  private readonly listeners = new Set<() => void>();
  private readonly queue: Array<() => void> = [];
  private activeJobs = 0;
  private totalBytes = 0;
  private tick = 0;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;

  onReady(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get(uri: string, targetEdgePx: number): CachedBitmap | null {
    if (!uri) return null;
    const tier = selectMipTier(targetEdgePx);
    let entry = this.entries.get(uri);
    if (!entry) {
      entry = {
        uri,
        tiers: new Map(),
        inflight: new Map(),
        failed: new Set(),
        lastUsed: ++this.tick,
        naturalWidth: 0,
        naturalHeight: 0
      };
      this.entries.set(uri, entry);
    } else {
      entry.lastUsed = ++this.tick;
    }

    const exact = entry.tiers.get(tier);
    if (exact) return exact;

    if (!entry.inflight.has(tier) && !entry.failed.has(tier)) {
      this.enqueueDecode(entry, tier);
    }

    return bestAvailableTier(entry, tier);
  }

  clear(): void {
    if (this.notifyTimer !== null) {
      clearTimeout(this.notifyTimer);
      this.notifyTimer = null;
    }
    for (const entry of this.entries.values()) {
      for (const bm of entry.tiers.values()) closeBitmap(bm.source);
      entry.tiers.clear();
      entry.inflight.clear();
    }
    this.entries.clear();
    this.totalBytes = 0;
  }

  getTotalBytes(): number {
    return this.totalBytes;
  }

  private scheduleNotify(): void {
    if (this.notifyTimer !== null) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      for (const listener of this.listeners) listener();
    }, 32);
  }

  private enqueueDecode(entry: AssetEntry, tier: number): void {
    const job = new Promise<void>((resolve) => {
      const run = () => {
        this.activeJobs += 1;
        this.decodeTier(entry, tier)
          .catch(() => {
            entry.failed.add(tier);
          })
          .finally(() => {
            this.activeJobs -= 1;
            entry.inflight.delete(tier);
            const next = this.queue.shift();
            if (next) next();
            resolve();
          });
      };
      if (this.activeJobs < MAX_DECODE_JOBS) run();
      else this.queue.push(run);
    });
    entry.inflight.set(tier, job);
  }

  private async decodeTier(entry: AssetEntry, tier: number): Promise<void> {
    if (typeof createImageBitmap !== "function") {
      await this.decodeViaHtmlImage(entry, tier);
      return;
    }

    const larger = findLargerBitmap(entry, tier);
    if (larger) {
      const scaled = await downscaleSource(larger.source, larger.width, larger.height, tier);
      if (scaled) {
        this.storeBitmap(entry, tier, scaled);
        return;
      }
    }

    const blob = await resolveBlob(entry.uri);
    if (!blob) {
      entry.failed.add(tier);
      return;
    }

    const raw = await createImageBitmap(blob);
    try {
      entry.naturalWidth = raw.width;
      entry.naturalHeight = raw.height;
      const maxEdge = Math.max(raw.width, raw.height);
      if (tier === 0 || maxEdge <= tier) {
        const bytes = raw.width * raw.height * 4;
        this.storeBitmap(entry, tier, {
          source: raw,
          width: raw.width,
          height: raw.height,
          bytes,
          tier
        });
        return;
      }
      const scaled = await downscaleSource(raw, raw.width, raw.height, tier);
      raw.close?.();
      if (scaled) {
        this.storeBitmap(entry, tier, scaled);
      } else {
        entry.failed.add(tier);
      }
    } catch {
      raw.close?.();
      entry.failed.add(tier);
    }
  }

  private async decodeViaHtmlImage(entry: AssetEntry, tier: number): Promise<void> {
    if (typeof Image === "undefined") return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("image load failed"));
      img.src = entry.uri;
    });
    const width = img.naturalWidth || 1;
    const height = img.naturalHeight || 1;
    entry.naturalWidth = width;
    entry.naturalHeight = height;
    this.storeBitmap(entry, tier, {
      source: img,
      width,
      height,
      bytes: width * height * 4,
      tier
    });
  }

  private storeBitmap(entry: AssetEntry, tier: number, bm: CachedBitmap): void {
    const prev = entry.tiers.get(tier);
    if (prev) {
      this.totalBytes -= prev.bytes;
      closeBitmap(prev.source);
    }
    entry.tiers.set(tier, bm);
    this.totalBytes += bm.bytes;
    this.evictIfNeeded(entry.uri, tier);
    this.scheduleNotify();
  }

  private evictIfNeeded(keepUri: string, keepTier: number): void {
    if (this.totalBytes <= MAX_BITMAP_BYTES) return;
    const victims: Array<{ uri: string; tier: number; lastUsed: number; bytes: number }> = [];
    for (const [uri, entry] of this.entries) {
      for (const [tier, bm] of entry.tiers) {
        if (uri === keepUri && tier === keepTier) continue;
        victims.push({ uri, tier, lastUsed: entry.lastUsed, bytes: bm.bytes });
      }
    }
    victims.sort((a, b) => a.lastUsed - b.lastUsed);
    for (const v of victims) {
      if (this.totalBytes <= MAX_BITMAP_BYTES * 0.8) break;
      const entry = this.entries.get(v.uri);
      const bm = entry?.tiers.get(v.tier);
      if (!entry || !bm) continue;
      entry.tiers.delete(v.tier);
      this.totalBytes -= bm.bytes;
      closeBitmap(bm.source);
      if (entry.tiers.size === 0 && entry.inflight.size === 0) {
        this.entries.delete(v.uri);
      }
    }
  }
}

export function selectMipTier(targetEdgePx: number): number {
  const edge = Math.max(1, targetEdgePx);
  for (const tier of MIP_TIERS) {
    if (tier >= edge) return tier;
  }
  return 0;
}

function bestAvailableTier(entry: AssetEntry, desired: number): CachedBitmap | null {
  if (entry.tiers.size === 0) return null;
  let bestAbove: CachedBitmap | null = null;
  let bestBelow: CachedBitmap | null = null;
  for (const bm of entry.tiers.values()) {
    if (desired === 0) {
      if (!bestBelow || bm.tier === 0 || bm.tier > bestBelow.tier) bestBelow = bm;
      continue;
    }
    if (bm.tier === 0 || bm.tier >= desired) {
      if (!bestAbove || (bm.tier !== 0 && (bestAbove.tier === 0 || bm.tier < bestAbove.tier))) {
        bestAbove = bm;
      }
    } else if (!bestBelow || bm.tier > bestBelow.tier) {
      bestBelow = bm;
    }
  }
  return bestAbove ?? bestBelow;
}

function findLargerBitmap(entry: AssetEntry, tier: number): CachedBitmap | null {
  if (tier === 0) return null;
  let best: CachedBitmap | null = null;
  for (const bm of entry.tiers.values()) {
    if (bm.tier !== 0 && bm.tier <= tier) continue;
    if (!best || (bm.tier !== 0 && (best.tier === 0 || bm.tier < best.tier))) {
      best = bm;
    }
  }
  return best;
}

async function downscaleSource(
  source: ImageBitmap | HTMLImageElement,
  srcW: number,
  srcH: number,
  tier: number
): Promise<CachedBitmap | null> {
  const edge = Math.max(srcW, srcH);
  const ratio = tier / Math.max(1, edge);
  const width = Math.max(1, Math.round(srcW * ratio));
  const height = Math.max(1, Math.round(srcH * ratio));
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);
    const bm = canvas.transferToImageBitmap();
    return { source: bm, width, height, bytes: width * height * 4, tier };
  }
  if (typeof createImageBitmap === "function") {
    const bm = await createImageBitmap(source, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: "high"
    });
    return { source: bm, width: bm.width, height: bm.height, bytes: bm.width * bm.height * 4, tier };
  }
  return null;
}

async function resolveBlob(uri: string): Promise<Blob | null> {
  if (isAssetMarker(uri)) return sliceImageBlob(uri);
  if (typeof fetch !== "function") return null;
  const response = await fetch(uri);
  return response.ok ? response.blob() : null;
}

function closeBitmap(source: ImageBitmap | HTMLImageElement): void {
  if ("close" in source && typeof source.close === "function") {
    source.close();
  }
}
