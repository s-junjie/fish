import type { ComponentElement, DesignElement } from "../dsl/types";
import type { Matrix2D } from "../geometry/matrix";
import type { ClipStep, MaskBinding, RenderNode, SceneRect } from "./scene-graph";
import { SpatialIndex } from "./spatial-index";

const MAX_CACHED_ROOTS = 256;
const MAX_CACHED_NODES = 60_000;
const MAX_CACHED_CHILDREN = 512;
const MAX_CACHED_CHILD_NODES = 24_000;

export interface CachedRootSubtree {
  envKey: string;
  hasInstance: boolean;
  hasStyleRef: boolean;
  stylesRef: unknown;
  masterDeps: ReadonlyArray<readonly [string, ComponentElement | null]>;
  assetDeps: ReadonlyArray<readonly [string, string]>;
  nodes: readonly RenderNode[];
  localSpatial: SpatialIndex;
  textRects: readonly SceneRect[];
  assetRects: ReadonlyArray<{ assetId: string; rect: SceneRect }>;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface CachedChildSubtree {
  contextKey: string;
  hasInstance: boolean;
  hasStyleRef: boolean;
  stylesRef: unknown;
  masterDeps: ReadonlyArray<readonly [string, ComponentElement | null]>;
  assetDeps: ReadonlyArray<readonly [string, string]>;
  nodes: readonly RenderNode[];
  textRects: readonly SceneRect[];
  assetRects: ReadonlyArray<{ assetId: string; rect: SceneRect }>;
}

const rootSubtreeCache = new Map<DesignElement, CachedRootSubtree>();
const rootSubtreeById = new Map<string, { el: DesignElement; entry: CachedRootSubtree }>();
let cachedNodeCount = 0;

const childSubtreeCache = new Map<DesignElement, CachedChildSubtree>();
let cachedChildNodeCount = 0;

export function clearRootSubtreeCache(): void {
  rootSubtreeCache.clear();
  rootSubtreeById.clear();
  cachedNodeCount = 0;
  childSubtreeCache.clear();
  cachedChildNodeCount = 0;
}

export function getRootSubtreeCacheStats(): { roots: number; nodes: number } {
  return { roots: rootSubtreeCache.size, nodes: cachedNodeCount };
}

function depsMatch(
  cached: { hasStyleRef: boolean; stylesRef: unknown; hasInstance: boolean; masterDeps: ReadonlyArray<readonly [string, ComponentElement | null]>; assetDeps: ReadonlyArray<readonly [string, string]> },
  stylesRef: unknown,
  findMaster: (componentId: string) => ComponentElement | null,
  assetSigById: ReadonlyMap<string, string>
): boolean {
  if (cached.hasStyleRef && cached.stylesRef !== stylesRef) return false;
  if (cached.hasInstance) {
    for (let i = 0; i < cached.masterDeps.length; i++) {
      const [cid, expectedMaster] = cached.masterDeps[i];
      if (findMaster(cid) !== expectedMaster) return false;
    }
  }
  for (let i = 0; i < cached.assetDeps.length; i++) {
    const [assetId, sig] = cached.assetDeps[i];
    if ((assetSigById.get(assetId) ?? "") !== sig) return false;
  }
  return true;
}

function isPureTranslation(prevEl: DesignElement, nextEl: DesignElement): { dx: number; dy: number } | null {
  if (prevEl === nextEl || prevEl.type !== nextEl.type) return null;
  if (prevEl.rotation || prevEl.flipX || prevEl.flipY || prevEl.rotateX || prevEl.rotateY) return null;
  const a = prevEl as unknown as Record<string, unknown>;
  const b = nextEl as unknown as Record<string, unknown>;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return null;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < aKeys.length; i++) {
    const k = aKeys[i];
    if (k === "x") {
      const ax = typeof a.x === "number" && Number.isFinite(a.x) ? a.x : 0;
      const bx = typeof b.x === "number" && Number.isFinite(b.x) ? b.x : 0;
      dx = bx - ax;
      continue;
    }
    if (k === "y") {
      const ay = typeof a.y === "number" && Number.isFinite(a.y) ? a.y : 0;
      const by = typeof b.y === "number" && Number.isFinite(b.y) ? b.y : 0;
      dy = by - ay;
      continue;
    }
    if (a[k] !== b[k]) return null;
  }
  return dx !== 0 || dy !== 0 ? { dx, dy } : null;
}

function translateWorldMatrix(m: Matrix2D, dx: number, dy: number): Matrix2D {
  return { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e + dx, f: m.f + dy };
}

function translateInvMatrix(m: Matrix2D | null, dx: number, dy: number): Matrix2D | null {
  if (!m) return null;
  return {
    a: m.a,
    b: m.b,
    c: m.c,
    d: m.d,
    e: m.e - m.a * dx - m.c * dy,
    f: m.f - m.b * dx - m.d * dy
  };
}

function translateCachedRootSubtree(
  nextRootEl: DesignElement,
  entry: CachedRootSubtree,
  dx: number,
  dy: number
): CachedRootSubtree {
  const srcNodes = entry.nodes;
  const nodes = new Array<RenderNode>(srcNodes.length);
  const clipMemo = new Map<ClipStep, ClipStep>();
  const clipsArrMemo = new Map<readonly ClipStep[], ClipStep[]>();
  const maskMemo = new Map<MaskBinding, MaskBinding>();
  const masksArrMemo = new Map<readonly MaskBinding[], MaskBinding[]>();

  const translateClips = (clips: readonly ClipStep[]): ClipStep[] => {
    if (clips.length === 0) return clips as ClipStep[];
    const hit = clipsArrMemo.get(clips);
    if (hit) return hit;
    const out = new Array<ClipStep>(clips.length);
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      let tc = clipMemo.get(c);
      if (!tc) {
        tc = {
          ...c,
          worldMatrix: translateWorldMatrix(c.worldMatrix, dx, dy),
          invMatrix: translateInvMatrix(c.invMatrix, dx, dy)
        };
        clipMemo.set(c, tc);
      }
      out[i] = tc;
    }
    clipsArrMemo.set(clips, out);
    return out;
  };

  const translateMasks = (masks: readonly MaskBinding[]): MaskBinding[] => {
    if (masks.length === 0) return masks as MaskBinding[];
    const hit = masksArrMemo.get(masks);
    if (hit) return hit;
    const out = new Array<MaskBinding>(masks.length);
    for (let i = 0; i < masks.length; i++) {
      const m = masks[i];
      let tm = maskMemo.get(m);
      if (!tm) {
        tm = {
          ...m,
          worldMatrix: translateWorldMatrix(m.worldMatrix, dx, dy),
          invMatrix: translateInvMatrix(m.invMatrix, dx, dy)
        };
        maskMemo.set(m, tm);
      }
      out[i] = tm;
    }
    masksArrMemo.set(masks, out);
    return out;
  };

  for (let i = 0; i < srcNodes.length; i++) {
    const n = srcNodes[i];
    nodes[i] = {
      ...n,
      el: i === 0 ? nextRootEl : n.el,
      localMatrix: i === 0 ? translateWorldMatrix(n.localMatrix, dx, dy) : n.localMatrix,
      worldMatrix: translateWorldMatrix(n.worldMatrix, dx, dy),
      invMatrix: translateInvMatrix(n.invMatrix, dx, dy),
      minX: n.minX + dx,
      minY: n.minY + dy,
      maxX: n.maxX + dx,
      maxY: n.maxY + dy,
      paintMinX: n.paintMinX + dx,
      paintMinY: n.paintMinY + dy,
      paintMaxX: n.paintMaxX + dx,
      paintMaxY: n.paintMaxY + dy,
      clips: n.clips.length > 0 ? translateClips(n.clips) : n.clips,
      masks: n.masks.length > 0 ? translateMasks(n.masks) : n.masks
    };
  }

  const textRects: SceneRect[] = new Array(entry.textRects.length);
  for (let i = 0; i < entry.textRects.length; i++) {
    const r = entry.textRects[i];
    textRects[i] = { minX: r.minX + dx, minY: r.minY + dy, maxX: r.maxX + dx, maxY: r.maxY + dy };
  }
  const assetRects: Array<{ assetId: string; rect: SceneRect }> = new Array(entry.assetRects.length);
  for (let i = 0; i < entry.assetRects.length; i++) {
    const ar = entry.assetRects[i];
    const r = ar.rect;
    assetRects[i] = {
      assetId: ar.assetId,
      rect: { minX: r.minX + dx, minY: r.minY + dy, maxX: r.maxX + dx, maxY: r.maxY + dy }
    };
  }

  return {
    ...entry,
    nodes,
    localSpatial: entry.localSpatial.translate(dx, dy),
    textRects,
    assetRects,
    minX: entry.minX + dx,
    minY: entry.minY + dy,
    maxX: entry.maxX + dx,
    maxY: entry.maxY + dy
  };
}

export function getCachedChildSubtree(
  el: DesignElement,
  contextKey: string,
  stylesRef: unknown,
  findMaster: (componentId: string) => ComponentElement | null,
  assetSigById: ReadonlyMap<string, string>
): CachedChildSubtree | null {
  const cached = childSubtreeCache.get(el);
  if (!cached || cached.contextKey !== contextKey) return null;
  if (!depsMatch(cached, stylesRef, findMaster, assetSigById)) return null;
  childSubtreeCache.delete(el);
  childSubtreeCache.set(el, cached);
  return cached;
}

export function setCachedChildSubtree(el: DesignElement, entry: CachedChildSubtree): void {
  const existing = childSubtreeCache.get(el);
  if (existing) {
    cachedChildNodeCount = Math.max(0, cachedChildNodeCount - existing.nodes.length);
    childSubtreeCache.delete(el);
  }
  if (entry.nodes.length > MAX_CACHED_CHILD_NODES) return;
  while (
    childSubtreeCache.size > 0 &&
    (childSubtreeCache.size >= MAX_CACHED_CHILDREN || cachedChildNodeCount + entry.nodes.length > MAX_CACHED_CHILD_NODES)
  ) {
    const oldestKey = childSubtreeCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = childSubtreeCache.get(oldestKey);
    childSubtreeCache.delete(oldestKey);
    if (oldest) cachedChildNodeCount = Math.max(0, cachedChildNodeCount - oldest.nodes.length);
  }
  childSubtreeCache.set(el, entry);
  cachedChildNodeCount += entry.nodes.length;
}

export function getCachedRootSubtree(
  el: DesignElement,
  envKey: string,
  stylesRef: unknown,
  findMaster: (componentId: string) => ComponentElement | null,
  assetSigById: ReadonlyMap<string, string>
): CachedRootSubtree | null {
  const cached = rootSubtreeCache.get(el);
  if (cached) {
    if (cached.envKey !== envKey || !depsMatch(cached, stylesRef, findMaster, assetSigById)) return null;
    rootSubtreeCache.delete(el);
    rootSubtreeCache.set(el, cached);
    return cached;
  }
  const byId = rootSubtreeById.get(el.id);
  if (!byId || byId.entry.envKey !== envKey) return null;
  const delta = isPureTranslation(byId.el, el);
  if (!delta) return null;
  if (!depsMatch(byId.entry, stylesRef, findMaster, assetSigById)) return null;
  const translated = translateCachedRootSubtree(el, byId.entry, delta.dx, delta.dy);
  const oldEntry = rootSubtreeCache.get(byId.el);
  if (oldEntry) {
    cachedNodeCount = Math.max(0, cachedNodeCount - oldEntry.nodes.length);
    rootSubtreeCache.delete(byId.el);
  }
  setCachedRootSubtree(el, translated);
  return translated;
}

export function setCachedRootSubtree(el: DesignElement, entry: CachedRootSubtree): void {
  const existing = rootSubtreeCache.get(el);
  if (existing) {
    cachedNodeCount = Math.max(0, cachedNodeCount - existing.nodes.length);
    rootSubtreeCache.delete(el);
  }
  if (entry.nodes.length > MAX_CACHED_NODES) return;
  while (
    rootSubtreeCache.size > 0 &&
    (rootSubtreeCache.size >= MAX_CACHED_ROOTS || cachedNodeCount + entry.nodes.length > MAX_CACHED_NODES)
  ) {
    const oldestKey = rootSubtreeCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = rootSubtreeCache.get(oldestKey);
    rootSubtreeCache.delete(oldestKey);
    if (oldest) {
      cachedNodeCount = Math.max(0, cachedNodeCount - oldest.nodes.length);
      if (rootSubtreeById.get(oldestKey.id)?.el === oldestKey) {
        rootSubtreeById.delete(oldestKey.id);
      }
    }
  }
  rootSubtreeCache.set(el, entry);
  rootSubtreeById.set(el.id, { el, entry });
  cachedNodeCount += entry.nodes.length;
}

export function shiftMasks(masks: readonly MaskBinding[], delta: number): MaskBinding[] {
  if (delta === 0 || masks.length === 0) return masks as MaskBinding[];
  const out = new Array<MaskBinding>(masks.length);
  for (let i = 0; i < masks.length; i++) {
    const m = masks[i];
    out[i] = { ...m, maskNodeIndex: m.maskNodeIndex + delta };
  }
  return out;
}

export function shiftRenderNodes(nodes: readonly RenderNode[], delta: number): RenderNode[] {
  if (delta === 0) return nodes as RenderNode[];
  const out = new Array<RenderNode>(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    out[i] = {
      ...n,
      index: n.index + delta,
      parentIndex: n.parentIndex >= 0 ? n.parentIndex + delta : -1,
      subtreeEndIndex: n.subtreeEndIndex + delta,
      masks: n.masks.length > 0 ? shiftMasks(n.masks, delta) : n.masks
    };
  }
  return out;
}

export function buildLocalSpatial(nodes: readonly RenderNode[], start: number, end: number): {
  spatial: SpatialIndex;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  const count = end - start;
  const minXs = new Float64Array(count);
  const minYs = new Float64Array(count);
  const maxXs = new Float64Array(count);
  const maxYs = new Float64Array(count);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < count; i++) {
    const n = nodes[start + i];
    const x0 = Number.isFinite(n.paintMinX) ? n.paintMinX : 0;
    const y0 = Number.isFinite(n.paintMinY) ? n.paintMinY : 0;
    const x1 = Number.isFinite(n.paintMaxX) ? n.paintMaxX : x0;
    const y1 = Number.isFinite(n.paintMaxY) ? n.paintMaxY : y0;
    minXs[i] = x0;
    minYs[i] = y0;
    maxXs[i] = x1;
    maxYs[i] = y1;
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  }

  if (count === 0) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }

  return {
    spatial: new SpatialIndex(count, minXs, minYs, maxXs, maxYs),
    minX,
    minY,
    maxX,
    maxY
  };
}

export function hashMixString(h: number, s: string): number {
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= 0xff;
  return Math.imul(h, 0x01000193);
}

export function hashMixNumber(h: number, n: number): number {
  const scaled = Number.isFinite(n) ? Math.round(n * 1000) : 0;
  h ^= scaled & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (scaled >> 8) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (scaled >> 16) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (scaled >> 24) & 0xff;
  return Math.imul(h, 0x01000193);
}

export function hashMixValue(h: number, value: unknown): number {
  if (value === null || value === undefined) {
    h ^= 1;
    return Math.imul(h, 0x01000193);
  }
  const t = typeof value;
  if (t === "string") return hashMixString(h, value as string);
  if (t === "number") return hashMixNumber(h, value as number);
  if (t === "boolean") {
    h ^= value ? 3 : 2;
    return Math.imul(h, 0x01000193);
  }
  if (Array.isArray(value)) {
    h = hashMixNumber(h, value.length);
    for (let i = 0; i < value.length; i++) {
      h = hashMixValue(h, value[i]);
    }
    return h;
  }
  if (t === "object") {
    const obj = value as Record<string, unknown>;
    for (const key in obj) {
      const v = obj[key];
      if (v === undefined) continue;
      h = hashMixString(h, key);
      h = hashMixValue(h, v);
    }
    return h;
  }
  return h;
}
