import { isAssetMarker, sliceImageBlob } from "../assets/asset-source";
import { probeImageDimensions } from "./image-header";
import type { EngineMemoryBudget } from "./memory-budget";

export const BASE_MIP_TIER = 256;
const MIP_TIERS = [BASE_MIP_TIER, 512, 1024, 2048] as const;
const MAX_DECODE_JOBS = 4;
const MAX_BITMAP_BYTES = 224 * 1024 * 1024;

export interface CachedBitmap {
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  bytes: number;
  tier: number;
  lastUsed: number;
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
  private readonly listeners = new Set<(uris: ReadonlySet<string>) => void>();
  private readonly pendingNotifyUris = new Set<string>();
  private readonly queue: Array<() => void> = [];
  private readonly budget: EngineMemoryBudget | null;
  private activeJobs = 0;
  private totalBytes = 0;
  private tick = 0;
  private generation = 0;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(budget?: EngineMemoryBudget) {
    this.budget = budget ?? null;
  }

  onReady(listener: (uris: ReadonlySet<string>) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get(uri: string, targetEdgePx: number): CachedBitmap | null {
    if (!uri) return null;
    const tier = selectMipTier(targetEdgePx);
    const now = ++this.tick;
    let entry = this.entries.get(uri);
    if (!entry) {
      entry = {
        uri,
        tiers: new Map(),
        inflight: new Map(),
        failed: new Set(),
        lastUsed: now,
        naturalWidth: 0,
        naturalHeight: 0
      };
      this.entries.set(uri, entry);
    } else {
      entry.lastUsed = now;
    }

    const exact = entry.tiers.get(tier);
    if (exact) {
      exact.lastUsed = now;
      return exact;
    }

    if (!entry.inflight.has(tier) && !entry.failed.has(tier)) {
      this.enqueueDecode(entry, tier);
    }

    const fallback = bestAvailableTier(entry, tier);
    if (fallback) fallback.lastUsed = now;
    return fallback;
  }

  async preload(uri: string, targetEdgePx: number): Promise<void> {
    if (!uri) return;
    const tier = selectMipTier(targetEdgePx);
    this.get(uri, targetEdgePx);
    const entry = this.entries.get(uri);
    if (!entry) return;
    if (entry.tiers.has(tier) || entry.failed.has(tier)) return;
    const job = entry.inflight.get(tier);
    if (job) await job;
  }

  clear(): void {
    this.generation += 1;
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
    this.pendingNotifyUris.clear();
    this.queue.length = 0;
    this.totalBytes = 0;
    this.budget?.setBitmapBytes(0);
  }

  getTotalBytes(): number {
    return this.totalBytes;
  }

  trimToBudget(): void {
    this.evictIfNeeded("", -1);
    this.budget?.setBitmapBytes(this.totalBytes);
  }

  private scheduleNotify(uri: string, gen: number): void {
    if (gen !== this.generation) return;
    this.pendingNotifyUris.add(uri);
    if (this.notifyTimer !== null) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      if (gen !== this.generation) {
        this.pendingNotifyUris.clear();
        return;
      }
      const ready = new Set(this.pendingNotifyUris);
      this.pendingNotifyUris.clear();
      for (const listener of this.listeners) listener(ready);
    }, 32);
  }

  private enqueueDecode(entry: AssetEntry, tier: number): void {
    const gen = this.generation;
    const job = new Promise<void>((resolve) => {
      const run = () => {
        if (gen !== this.generation) {
          resolve();
          return;
        }
        this.activeJobs += 1;
        this.decodeTier(entry, tier, gen)
          .catch(() => {
            if (gen === this.generation) entry.failed.add(tier);
          })
          .finally(() => {
            this.activeJobs -= 1;
            if (gen === this.generation) {
              entry.inflight.delete(tier);
            }
            const next = this.queue.pop();
            if (next) next();
            resolve();
          });
      };
      if (this.activeJobs < MAX_DECODE_JOBS) run();
      else this.queue.push(run);
    });
    entry.inflight.set(tier, job);
  }

  private async decodeTier(entry: AssetEntry, tier: number, gen: number): Promise<void> {
    if (gen !== this.generation) return;
    if (typeof createImageBitmap !== "function") {
      await this.decodeViaHtmlImage(entry, tier, gen);
      return;
    }

    const larger = findLargerBitmap(entry, tier);
    if (larger) {
      const scaled = await downscaleSource(larger.source, larger.width, larger.height, tier, ++this.tick);
      if (gen !== this.generation) {
        if (scaled) closeBitmap(scaled.source);
        return;
      }
      if (scaled) {
        this.storeBitmap(entry, tier, scaled, gen);
        return;
      }
    }

    const blob = await resolveBlob(entry.uri);
    if (gen !== this.generation) return;
    if (!blob) {
      entry.failed.add(tier);
      return;
    }

    if (tier > 0) {
      let natW = entry.naturalWidth;
      let natH = entry.naturalHeight;
      if (natW <= 0 || natH <= 0) {
        const dims = await probeImageDimensions(blob);
        if (gen !== this.generation) return;
        if (dims && dims.width > 0 && dims.height > 0) {
          natW = dims.width;
          natH = dims.height;
          entry.naturalWidth = natW;
          entry.naturalHeight = natH;
        }
      }
      if (natW > 0 && natH > 0) {
        const maxEdge = Math.max(natW, natH);
        if (maxEdge > tier) {
          const ratio = tier / maxEdge;
          const resizeWidth = Math.max(1, Math.round(natW * ratio));
          const resizeHeight = Math.max(1, Math.round(natH * ratio));
          try {
            const direct = await createImageBitmap(blob, {
              resizeWidth,
              resizeHeight,
              resizeQuality: "high",
              imageOrientation: "from-image"
            });
            if (gen !== this.generation) {
              closeBitmap(direct);
              return;
            }
            this.storeBitmap(entry, tier, {
              source: direct,
              width: direct.width,
              height: direct.height,
              bytes: direct.width * direct.height * 4,
              tier,
              lastUsed: ++this.tick
            }, gen);
            return;
          } catch {
          }
        }
      }
    }

    let raw: ImageBitmap;
    try {
      raw = await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch {
      raw = await createImageBitmap(blob);
    }
    if (gen !== this.generation) {
      closeBitmap(raw);
      return;
    }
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
          tier,
          lastUsed: ++this.tick
        }, gen);
        return;
      }
      const scaled = await downscaleSource(raw, raw.width, raw.height, tier, ++this.tick);
      raw.close?.();
      if (gen !== this.generation) {
        if (scaled) closeBitmap(scaled.source);
        return;
      }
      if (scaled) {
        this.storeBitmap(entry, tier, scaled, gen);
      } else {
        entry.failed.add(tier);
      }
    } catch {
      raw.close?.();
      if (gen === this.generation) entry.failed.add(tier);
    }
  }

  private async decodeViaHtmlImage(entry: AssetEntry, tier: number, gen: number): Promise<void> {
    if (typeof Image === "undefined" || gen !== this.generation) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("image load failed"));
      img.src = entry.uri;
    });
    if (gen !== this.generation) return;
    const width = img.naturalWidth || 1;
    const height = img.naturalHeight || 1;
    entry.naturalWidth = width;
    entry.naturalHeight = height;
    this.storeBitmap(entry, tier, {
      source: img,
      width,
      height,
      bytes: width * height * 4,
      tier,
      lastUsed: ++this.tick
    }, gen);
  }

  private storeBitmap(entry: AssetEntry, tier: number, bm: CachedBitmap, gen: number): void {
    if (gen !== this.generation || this.entries.get(entry.uri) !== entry) {
      closeBitmap(bm.source);
      return;
    }
    const prev = entry.tiers.get(tier);
    if (prev) {
      this.totalBytes -= prev.bytes;
      closeBitmap(prev.source);
    }
    entry.tiers.set(tier, bm);
    this.totalBytes += bm.bytes;
    this.evictIfNeeded(entry.uri, tier);
    this.budget?.setBitmapBytes(this.totalBytes);
    this.scheduleNotify(entry.uri, gen);
  }

  private evictIfNeeded(keepUri: string, keepTier: number): void {
    const limit = this.budget ? this.budget.maxBitmapBytes() : MAX_BITMAP_BYTES;
    if (this.totalBytes <= limit) return;
    const targetBytes = limit * 0.85;

    this.evictTierRange(keepUri, keepTier, targetBytes, (t) => t === 0 || t >= 1024, true);
    if (this.totalBytes > targetBytes) {
      this.evictTierRange(keepUri, keepTier, targetBytes, (t) => t === 512, true);
    }
    if (this.totalBytes > limit) {
      this.evictTierRange(keepUri, keepTier, targetBytes, (t) => t === BASE_MIP_TIER, false);
    }
  }

  private evictTierRange(
    keepUri: string,
    keepTier: number,
    targetBytes: number,
    predicate: (tier: number) => boolean,
    retainBaseMip: boolean
  ): void {
    const victims: Array<{ uri: string; tier: number; lastUsed: number }> = [];
    for (const [uri, entry] of this.entries) {
      for (const [tier, bm] of entry.tiers) {
        if (uri === keepUri && tier === keepTier) continue;
        if (!predicate(tier)) continue;
        victims.push({ uri, tier, lastUsed: bm.lastUsed });
      }
    }
    victims.sort((a, b) => a.lastUsed - b.lastUsed);
    for (const v of victims) {
      if (this.totalBytes <= targetBytes) break;
      const entry = this.entries.get(v.uri);
      const bm = entry?.tiers.get(v.tier);
      if (!entry || !bm) continue;

      if (retainBaseMip && !hasSmallerTier(entry, v.tier)) {
        const base = downscaleSyncToBase(bm.source, bm.width, bm.height, bm.lastUsed);
        if (base && base.bytes < bm.bytes) {
          entry.tiers.set(BASE_MIP_TIER, base);
          this.totalBytes += base.bytes;
        }
      }

      entry.tiers.delete(v.tier);
      this.totalBytes = Math.max(0, this.totalBytes - bm.bytes);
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

function hasSmallerTier(entry: AssetEntry, evictingTier: number): boolean {
  for (const tier of entry.tiers.keys()) {
    if (tier === evictingTier) continue;
    if (tier > 0 && (evictingTier === 0 || tier < evictingTier)) return true;
  }
  return false;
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

function downscaleSyncToBase(
  source: ImageBitmap | HTMLImageElement,
  srcW: number,
  srcH: number,
  lastUsed: number
): CachedBitmap | null {
  const edge = Math.max(srcW, srcH);
  if (edge <= BASE_MIP_TIER || typeof OffscreenCanvas === "undefined") return null;
  const ratio = BASE_MIP_TIER / Math.max(1, edge);
  const width = Math.max(1, Math.round(srcW * ratio));
  const height = Math.max(1, Math.round(srcH * ratio));
  try {
    const canvas = new OffscreenCanvas(width, height);
    if (typeof canvas.transferToImageBitmap !== "function") return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(source, 0, 0, width, height);
    const bm = canvas.transferToImageBitmap();
    return { source: bm, width, height, bytes: width * height * 4, tier: BASE_MIP_TIER, lastUsed };
  } catch {
    return null;
  }
}

async function downscaleSource(
  source: ImageBitmap | HTMLImageElement,
  srcW: number,
  srcH: number,
  tier: number,
  lastUsed: number
): Promise<CachedBitmap | null> {
  const edge = Math.max(srcW, srcH);
  const ratio = tier / Math.max(1, edge);
  const width = Math.max(1, Math.round(srcW * ratio));
  const height = Math.max(1, Math.round(srcH * ratio));
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (ctx && typeof canvas.transferToImageBitmap === "function") {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, 0, 0, width, height);
      const bm = canvas.transferToImageBitmap();
      return { source: bm, width, height, bytes: width * height * 4, tier, lastUsed };
    }
  }
  if (typeof createImageBitmap === "function") {
    const bm = await createImageBitmap(source, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: "high"
    });
    return { source: bm, width: bm.width, height: bm.height, bytes: bm.width * bm.height * 4, tier, lastUsed };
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
