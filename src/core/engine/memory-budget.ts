export const DESKTOP_MEMORY_BUDGET_BYTES = 288 * 1024 * 1024;
export const LOW_MEMORY_BUDGET_BYTES = 128 * 1024 * 1024;
export const DIRECT_MODE_MEMORY_BUDGET_BYTES = 96 * 1024 * 1024;
export const DEFAULT_TOTAL_MEMORY_BUDGET_BYTES = DESKTOP_MEMORY_BUDGET_BYTES;
export const MIN_TILE_BUDGET_BYTES = 48 * 1024 * 1024;
export const MIN_BITMAP_BUDGET_BYTES = 64 * 1024 * 1024;
export const MAX_AUX_BUDGET_BYTES = 40 * 1024 * 1024;

export function resolveDefaultMemoryBudgetBytes(directMode = false): number {
  if (directMode) return DIRECT_MODE_MEMORY_BUDGET_BYTES;
  if (typeof navigator !== "undefined") {
    const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (typeof devMem === "number" && Number.isFinite(devMem) && devMem > 0 && devMem <= 4) {
      return LOW_MEMORY_BUDGET_BYTES;
    }
  }
  if (typeof window !== "undefined") {
    const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    if (coarse && window.innerWidth <= 1024) {
      return LOW_MEMORY_BUDGET_BYTES;
    }
  }
  return DESKTOP_MEMORY_BUDGET_BYTES;
}

export class EngineMemoryBudget {
  private totalBytes: number;
  private tileBytes = 0;
  private bitmapBytes = 0;
  private blurBytes = 0;
  private snapshotBytes = 0;
  private scratchBytes = 0;
  private evictTiles: (() => void) | null = null;
  private evictBitmaps: (() => void) | null = null;
  private evictAux: (() => void) | null = null;
  private balancing = false;

  constructor(totalBytes = resolveDefaultMemoryBudgetBytes(false)) {
    this.totalBytes = Math.max(MIN_BITMAP_BUDGET_BYTES, totalBytes);
  }

  registerEvictors(evictTiles: () => void, evictBitmaps: () => void, evictAux?: () => void): void {
    this.evictTiles = evictTiles;
    this.evictBitmaps = evictBitmaps;
    this.evictAux = evictAux ?? null;
  }

  setTotalBytes(bytes: number): void {
    const next = Math.max(MIN_BITMAP_BUDGET_BYTES, bytes);
    if (this.totalBytes === next) return;
    this.totalBytes = next;
    this.rebalance();
  }

  setTileBytes(bytes: number): void {
    this.tileBytes = Math.max(0, bytes);
    if (!this.balancing && this.bitmapBytes > this.maxBitmapBytes() && this.evictBitmaps) {
      this.balancing = true;
      try {
        this.evictBitmaps();
      } finally {
        this.balancing = false;
      }
    }
  }

  setBitmapBytes(bytes: number): void {
    this.bitmapBytes = Math.max(0, bytes);
    if (!this.balancing && this.tileBytes > this.maxTileBytes() && this.evictTiles) {
      this.balancing = true;
      try {
        this.evictTiles();
      } finally {
        this.balancing = false;
      }
    }
  }

  setBlurBytes(bytes: number): void {
    this.blurBytes = Math.max(0, bytes);
    this.rebalance();
  }

  setSnapshotBytes(bytes: number): void {
    this.snapshotBytes = Math.max(0, bytes);
    this.rebalance();
  }

  setScratchBytes(bytes: number): void {
    this.scratchBytes = Math.max(0, bytes);
    this.rebalance();
  }

  getAuxBytes(): number {
    return this.blurBytes + this.snapshotBytes + this.scratchBytes;
  }

  maxAuxBytes(): number {
    return Math.min(MAX_AUX_BUDGET_BYTES, Math.floor(this.totalBytes * 0.25));
  }

  maxBlurBytes(): number {
    const avail = Math.max(0, this.maxAuxBytes() - this.snapshotBytes);
    const fairCap = Math.floor(avail * 0.75);
    return Math.max(0, Math.min(avail - this.scratchBytes, fairCap));
  }

  private effectiveFloors(available: number): { tileFloor: number; bitmapFloor: number } {
    const floorSum = MIN_TILE_BUDGET_BYTES + MIN_BITMAP_BUDGET_BYTES;
    if (available >= floorSum) {
      return { tileFloor: MIN_TILE_BUDGET_BYTES, bitmapFloor: MIN_BITMAP_BUDGET_BYTES };
    }
    if (this.tileBytes === 0) {
      return { tileFloor: 0, bitmapFloor: Math.min(MIN_BITMAP_BUDGET_BYTES, available) };
    }
    const scale = available / floorSum;
    const tileFloor = Math.floor(MIN_TILE_BUDGET_BYTES * scale);
    return { tileFloor, bitmapFloor: Math.max(0, available - tileFloor) };
  }

  maxTileBytes(): number {
    const available = Math.max(0, this.totalBytes - this.getAuxBytes());
    const { tileFloor, bitmapFloor } = this.effectiveFloors(available);
    const remaining = available - this.bitmapBytes;
    const upper = Math.max(tileFloor, available - bitmapFloor);
    return Math.max(tileFloor, Math.min(upper, remaining));
  }

  maxBitmapBytes(): number {
    const available = Math.max(0, this.totalBytes - this.getAuxBytes());
    const { tileFloor, bitmapFloor } = this.effectiveFloors(available);
    const remaining = available - this.tileBytes;
    const upper = Math.max(
      bitmapFloor,
      this.tileBytes > 0 ? available - tileFloor : available
    );
    return Math.max(bitmapFloor, Math.min(upper, remaining));
  }

  getSnapshot(): {
    totalBytes: number;
    tileBytes: number;
    bitmapBytes: number;
    auxBytes: number;
    blurBytes: number;
    snapshotBytes: number;
    scratchBytes: number;
  } {
    return {
      totalBytes: this.totalBytes,
      tileBytes: this.tileBytes,
      bitmapBytes: this.bitmapBytes,
      auxBytes: this.getAuxBytes(),
      blurBytes: this.blurBytes,
      snapshotBytes: this.snapshotBytes,
      scratchBytes: this.scratchBytes
    };
  }

  private rebalance(): void {
    if (this.balancing) return;
    this.balancing = true;
    try {
      if (this.getAuxBytes() > this.maxAuxBytes() && this.evictAux) {
        this.evictAux();
      }
      if (this.tileBytes > this.maxTileBytes() && this.evictTiles) {
        this.evictTiles();
      }
      if (this.bitmapBytes > this.maxBitmapBytes() && this.evictBitmaps) {
        this.evictBitmaps();
      }
    } finally {
      this.balancing = false;
    }
  }
}
