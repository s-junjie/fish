import type { DesignElement } from "../dsl/types";
import { transformPoint } from "../geometry/matrix";
import type { ClipStep, RenderNode, RenderScene } from "./scene-graph";

export interface HitTestOptions {
  excludeIds?: ReadonlySet<string>;
  zoom?: number;
  allowDerived?: boolean;
}

let hitCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
const hitPathCache = new Map<string, Path2D>();
const MAX_HIT_PATH_CACHE = 512;

function getHitContext(): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  if (hitCtx !== undefined) return hitCtx;
  if (typeof OffscreenCanvas !== "undefined") {
    hitCtx = new OffscreenCanvas(1, 1).getContext("2d");
    return hitCtx;
  }
  if (typeof document !== "undefined") {
    hitCtx = document.createElement("canvas").getContext("2d");
    return hitCtx;
  }
  hitCtx = null;
  return null;
}

function getCachedPath2D(d: string): Path2D | null {
  if (!d || typeof Path2D === "undefined") return null;
  const hit = hitPathCache.get(d);
  if (hit) return hit;
  try {
    const p = new Path2D(d);
    if (hitPathCache.size >= MAX_HIT_PATH_CACHE) {
      const oldest = hitPathCache.keys().next().value;
      if (oldest !== undefined) hitPathCache.delete(oldest);
    }
    hitPathCache.set(d, p);
    return p;
  } catch {
    return null;
  }
}

export function hitTestScene(
  scene: RenderScene,
  worldX: number,
  worldY: number,
  options?: HitTestOptions
): RenderNode | null {
  const candidates = scene.spatial.queryPoint(worldX, worldY);
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b - a);
  const excludeIds = options?.excludeIds;
  const tolerance = Math.max(4, 6 / Math.max(0.1, options?.zoom ?? 1));

  for (let i = 0; i < candidates.length; i++) {
    const node = scene.nodes[candidates[i]];
    if (!node || node.isMask || node.el.visible === false) continue;
    if (node.locked || node.el.locked === true) continue;
    if (options?.allowDerived === false && node.isDerived) continue;
    if (excludeIds && excludeIds.has(node.id)) continue;
    if (!passesClipChain(node.clips, worldX, worldY)) continue;
    if (node.masks.length > 0 && !passesMasks(node.masks, worldX, worldY)) continue;
    if (hitTestNode(node, worldX, worldY, tolerance)) {
      return node;
    }
  }
  return null;
}

export function hitTestElement(
  scene: RenderScene,
  worldX: number,
  worldY: number,
  options?: HitTestOptions
): DesignElement | null {
  return hitTestScene(scene, worldX, worldY, options)?.el ?? null;
}

function passesClipChain(clips: readonly ClipStep[], wx: number, wy: number): boolean {
  const ctx = getHitContext();
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    if (!clip.invMatrix) continue;
    const local = transformPoint(clip.invMatrix, { x: wx, y: wy });
    if (local.x < 0 || local.y < 0 || local.x > clip.width || local.y > clip.height) {
      return false;
    }
    if (ctx && clip.pathD) {
      const cp = getCachedPath2D(clip.pathD);
      if (cp && typeof ctx.isPointInPath === "function" && !ctx.isPointInPath(cp, local.x, local.y)) {
        return false;
      }
    }
  }
  return true;
}

function passesMasks(
  masks: RenderNode["masks"],
  wx: number,
  wy: number
): boolean {
  const ctx = getHitContext();
  for (let i = 0; i < masks.length; i++) {
    const mask = masks[i];
    if (mask.isZeroAlpha) return false;
    if (!mask.invMatrix) continue;
    const local = transformPoint(mask.invMatrix, { x: wx, y: wy });
    let inside = local.x >= 0 && local.y >= 0 && local.x <= mask.width && local.y <= mask.height;
    if (inside && ctx && mask.maskPathD) {
      const mp = getCachedPath2D(mask.maskPathD);
      if (mp && typeof ctx.isPointInPath === "function") {
        inside = ctx.isPointInPath(mp, local.x, local.y, mask.fillRule);
      }
    }
    if (!inside) return false;
  }
  return true;
}

function hitTestNode(node: RenderNode, wx: number, wy: number, tolerance: number): boolean {
  if (!node.invMatrix) return false;
  const local = transformPoint(node.invMatrix, { x: wx, y: wy });

  if (node.type === "line" || node.type === "arrow") {
    const dx = (node.el as any).dx ?? node.width;
    const dy = (node.el as any).dy ?? node.height;
    const strokeW = maxStrokeWidth(node.strokes);
    return distToSegment(local.x, local.y, 0, 0, dx, dy) <= Math.max(tolerance, strokeW * 0.5 + 2);
  }

  if (node.type === "text") {
    return local.x >= 0 && local.y >= 0 && local.x <= Math.max(1, node.width) && local.y <= Math.max(1, node.height);
  }

  if (node.type === "ellipse") {
    const rx = Math.max(0.5, node.width * 0.5);
    const ry = Math.max(0.5, node.height * 0.5);
    const nx = (local.x - rx) / rx;
    const ny = (local.y - ry) / ry;
    const d2 = nx * nx + ny * ny;
    if (node.fills.length > 0) return d2 <= 1;
    const sw = Math.max(tolerance, maxStrokeWidth(node.strokes));
    const inner = Math.max(0, 1 - sw / Math.min(rx, ry));
    const outer = 1 + sw / Math.min(rx, ry);
    return d2 >= inner * inner && d2 <= outer * outer;
  }

  const ownsInterior =
    node.fills.length > 0 ||
    node.type === "frame" ||
    node.type === "component" ||
    node.type === "instance" ||
    node.type === "componentSet" ||
    node.type === "video" ||
    node.type === "html" ||
    node.effects.some((e) => e.type === "backdrop-blur" || e.type === "liquid-glass");

  if (node.type === "path" || node.type === "polygon" || node.type === "star" || node.type === "boolean") {
    const pad = Math.max(tolerance, maxStrokeWidth(node.strokes));
    if (local.x < -pad || local.y < -pad || local.x > node.width + pad || local.y > node.height + pad) {
      return false;
    }
    const ctx = getHitContext();
    const path = getCachedPath2D(node.shapePathD);
    if (ctx && path) {
      if (ownsInterior && ctx.isPointInPath(path, local.x, local.y, node.fillRule)) return true;
      if (node.strokes.length > 0) {
        ctx.lineWidth = Math.max(tolerance * 2, maxStrokeWidth(node.strokes));
        if (ctx.isPointInStroke(path, local.x, local.y)) return true;
      }
      return false;
    }
    return ownsInterior && local.x >= 0 && local.y >= 0 && local.x <= node.width && local.y <= node.height;
  }

  if (ownsInterior) {
    const ctx = getHitContext();
    const path = node.shapePathD ? getCachedPath2D(node.shapePathD) : null;
    if (ctx && path) {
      if (ctx.isPointInPath(path, local.x, local.y, node.fillRule)) return true;
      if (node.strokes.length > 0) {
        ctx.lineWidth = Math.max(tolerance * 2, maxStrokeWidth(node.strokes));
        if (ctx.isPointInStroke(path, local.x, local.y)) return true;
      }
      return false;
    }
    return local.x >= 0 && local.y >= 0 && local.x <= node.width && local.y <= node.height;
  }

  if (node.strokes.length > 0) {
    const sw = Math.max(tolerance, maxStrokeWidth(node.strokes));
    const ctx = getHitContext();
    const path = node.shapePathD ? getCachedPath2D(node.shapePathD) : null;
    if (ctx && path && typeof ctx.isPointInStroke === "function") {
      ctx.lineWidth = sw * 2;
      return ctx.isPointInStroke(path, local.x, local.y);
    }
    const insideOuter = local.x >= -sw && local.y >= -sw && local.x <= node.width + sw && local.y <= node.height + sw;
    const insideInner = local.x >= sw && local.y >= sw && local.x <= node.width - sw && local.y <= node.height - sw;
    return insideOuter && !insideInner;
  }

  return false;
}

function maxStrokeWidth(strokes: readonly any[]): number {
  let max = 0;
  for (const s of strokes) {
    if (typeof s.width === "number" && s.width > max) max = s.width;
    if (s.side === "custom" && s.sides) {
      for (const v of Object.values(s.sides)) {
        if (typeof v === "number" && v > max) max = v;
      }
    }
  }
  return max;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  if (len2 <= 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / len2));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}
