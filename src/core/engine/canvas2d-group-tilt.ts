import { invert, multiply, type Matrix2D } from "../geometry/matrix";
import { colorFilterToCss, createCanvasSurface, extractNodeEffects, type Any2DContext, type AnyCanvas } from "./canvas2d-effects";
import {
  MAX_GROUP_EFFECT_DIM,
  paintSurfaceDropShadow,
  type LayerAcquireFn,
  type LayerReleaseFn
} from "./canvas2d-group-effects";
import { applyClipChain, mapBlendMode, paintRenderNode, type PaintContext } from "./canvas2d-painter";
import { drawTiltedCanvas } from "./canvas2d-tilt";
import type { RenderNode } from "./scene-graph";

interface TiltCacheEntry {
  canvas: AnyCanvas;
  lw: number;
  lh: number;
  localMinX: number;
  localMinY: number;
  localMaxX: number;
  localMaxY: number;
  renderScale: number;
  rootWidth: number;
  rootHeight: number;
  rootFills: unknown;
  rootStrokes: unknown;
  rootEffects: unknown;
  rootOpacity: number;
  rootClip: unknown;
  rootRadius: unknown;
  rootCorners: unknown;
  rootAdjust: unknown;
  rootContent: unknown;
  childEls: readonly unknown[];
}

const MAX_TILT_CACHE = 16;
const MAX_TILT_CACHE_BYTES = 24 * 1024 * 1024;
const tiltSurfaceCache = new Map<string, TiltCacheEntry>();
let tiltCacheBytes = 0;

export function getTiltCacheStats(): { count: number; bytes: number; keys: string[] } {
  return { count: tiltSurfaceCache.size, bytes: tiltCacheBytes, keys: Array.from(tiltSurfaceCache.keys()) };
}

export function releaseTiltCache(): void {
  tiltSurfaceCache.clear();
  tiltCacheBytes = 0;
}

function transformRectByMatrix(
  m: Matrix2D,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  const x0 = m.a * minX + m.c * minY + m.e;
  const y0 = m.b * minX + m.d * minY + m.f;
  const x1 = m.a * maxX + m.c * minY + m.e;
  const y1 = m.b * maxX + m.d * minY + m.f;
  const x2 = m.a * maxX + m.c * maxY + m.e;
  const y2 = m.b * maxX + m.d * maxY + m.f;
  const x3 = m.a * minX + m.c * maxY + m.e;
  const y3 = m.b * minX + m.d * maxY + m.f;
  return {
    minX: Math.min(x0, x1, x2, x3),
    minY: Math.min(y0, y1, y2, y3),
    maxX: Math.max(x0, x1, x2, x3),
    maxY: Math.max(y0, y1, y2, y3)
  };
}

export function paintTiltedGroupLayer(
  ctx: Any2DContext,
  node: RenderNode,
  childIndices: readonly number[],
  pctx: PaintContext,
  paintChildren: (targetCtx: Any2DContext, indices: readonly number[], innerCtx: PaintContext) => void,
  acquire: LayerAcquireFn,
  release: LayerReleaseFn
): void {
  const s = pctx.worldScale;
  const scaleEst = Math.max(
    Math.hypot(node.worldMatrix.a, node.worldMatrix.b),
    Math.hypot(node.worldMatrix.c, node.worldMatrix.d),
    1
  );
  const effects = extractNodeEffects(node.effects);
  let pad = 16;
  for (const sh of effects.dropShadows) {
    const r =
      (Number(sh.blur) || 0) * 2 +
      Math.max(Math.abs(Number(sh.offset?.x) || 0), Math.abs(Number(sh.offset?.y) || 0)) +
      Math.abs(Number(sh.spread) || 0) +
      8;
    if (r > pad) pad = r;
  }
  const localMinX = -pad;
  const localMinY = -pad;
  const localMaxX = Math.max(1, node.width) + pad;
  const localMaxY = Math.max(1, node.height) + pad;
  const spanW = Math.max(1, localMaxX - localMinX);
  const spanH = Math.max(1, localMaxY - localMinY);
  const fitScale = MAX_GROUP_EFFECT_DIM / Math.max(spanW, spanH);
  const renderScale = Math.max(0.25, Math.min(3, s * scaleEst, fitScale));
  const lw = Math.max(1, Math.min(MAX_GROUP_EFFECT_DIM, Math.ceil(spanW * renderScale)));
  const lh = Math.max(1, Math.min(MAX_GROUP_EFFECT_DIM, Math.ceil(spanH * renderScale)));

  const elAny = node.el as unknown as Record<string, unknown>;
  const childEls = childIndices.map((idx) => pctx.scene.nodes[idx]?.el);
  const cached = tiltSurfaceCache.get(node.id);
  let surfaceCanvas: AnyCanvas | null = null;

  if (
    cached &&
    cached.lw === lw &&
    cached.lh === lh &&
    Math.abs(cached.renderScale - renderScale) < 1e-3 &&
    cached.rootWidth === node.width &&
    cached.rootHeight === node.height &&
    cached.rootFills === node.el.fills &&
    cached.rootStrokes === node.el.strokes &&
    cached.rootEffects === node.el.effects &&
    cached.rootOpacity === node.localOpacity &&
    cached.rootClip === elAny.clipContent &&
    cached.rootRadius === elAny.cornerRadius &&
    cached.rootCorners === elAny.corners &&
    cached.rootAdjust === node.el.adjust &&
    cached.rootContent === elAny.content &&
    cached.childEls.length === childEls.length &&
    cached.childEls.every((c, idx) => c === childEls[idx])
  ) {
    tiltSurfaceCache.delete(node.id);
    tiltSurfaceCache.set(node.id, cached);
    surfaceCanvas = cached.canvas;
  } else {
    const surf = createCanvasSurface(lw, lh, MAX_GROUP_EFFECT_DIM);
    if (!surf) return;
    const inv = node.invMatrix;
    const localNodes = pctx.scene.nodes.slice();
    const remapNode = (idx: number) => {
      const n = localNodes[idx];
      if (!n || !inv) return;
      const localMatrix = multiply(inv, n.worldMatrix);
      const localClips = n.clips.map((c) => ({
        ...c,
        worldMatrix: multiply(inv, c.worldMatrix)
      }));
      const localMasks = n.masks.map((m) => ({
        ...m,
        worldMatrix: multiply(inv, m.worldMatrix)
      }));
      const b = transformRectByMatrix(inv, n.minX, n.minY, n.maxX, n.maxY);
      const pb = transformRectByMatrix(inv, n.paintMinX, n.paintMinY, n.paintMaxX, n.paintMaxY);
      localNodes[idx] = {
        ...n,
        worldMatrix: localMatrix,
        invMatrix: invert(localMatrix),
        clips: localClips,
        masks: localMasks,
        minX: b.minX,
        minY: b.minY,
        maxX: b.maxX,
        maxY: b.maxY,
        paintMinX: pb.minX,
        paintMinY: pb.minY,
        paintMaxX: pb.maxX,
        paintMaxY: pb.maxY,
        needsGroupLayer: idx === node.index ? false : n.needsGroupLayer
      };
    };
    remapNode(node.index);
    for (let i = 0; i < childIndices.length; i++) remapNode(childIndices[i]);

    const localScene = { ...pctx.scene, nodes: localNodes };
    const hasShadowOrFilter = effects.dropShadows.length > 0 || Boolean(effects.layerBlur) || Boolean(node.el.adjust);
    const contentSurf = hasShadowOrFilter ? acquire(lw, lh) : surf;
    if (!contentSurf) return;

    const innerCtx: PaintContext = {
      ...pctx,
      scene: localScene,
      targetCanvas: contentSurf.canvas,
      tileOriginX: localMinX,
      tileOriginY: localMinY,
      worldScale: renderScale,
      skipOuterClipDepth: node.clips.length,
      skipOuterMaskCount: node.masks.length
    };

    paintRenderNode(contentSurf.ctx, localNodes[node.index], innerCtx, { groupContentOnly: true });
    if (childIndices.length > 0) paintChildren(contentSurf.ctx, childIndices, innerCtx);

    if (hasShadowOrFilter && contentSurf !== surf) {
      surf.ctx.save();
      surf.ctx.setTransform(1, 0, 0, 1, 0, 0);
      const filterParts: string[] = [];
      if (effects.layerBlur && effects.layerBlur.blur > 0) {
        const blurPx = Math.min(256, effects.layerBlur.blur * renderScale);
        if (blurPx >= 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
      }
      const adjustCss = colorFilterToCss(node.el.adjust);
      if (adjustCss) filterParts.push(adjustCss);
      if (filterParts.length > 0) surf.ctx.filter = filterParts.join(" ");
      for (const sh of effects.dropShadows) {
        paintSurfaceDropShadow(surf.ctx, contentSurf.canvas, lw, lh, sh, renderScale, acquire, release);
      }
      surf.ctx.drawImage(contentSurf.canvas as CanvasImageSource, 0, 0, lw, lh, 0, 0, lw, lh);
      surf.ctx.restore();
      release(contentSurf);
    }

    surfaceCanvas = surf.canvas;
    const entryBytes = surf.canvas.width * surf.canvas.height * 4;
    const prevTilt = tiltSurfaceCache.get(node.id);
    if (prevTilt) {
      tiltCacheBytes = Math.max(0, tiltCacheBytes - prevTilt.canvas.width * prevTilt.canvas.height * 4);
      tiltSurfaceCache.delete(node.id);
    }
    while (
      tiltSurfaceCache.size > 0 &&
      (tiltSurfaceCache.size >= MAX_TILT_CACHE || tiltCacheBytes + entryBytes > MAX_TILT_CACHE_BYTES)
    ) {
      const firstKey = tiltSurfaceCache.keys().next().value;
      if (firstKey === undefined) break;
      const evicted = tiltSurfaceCache.get(firstKey);
      tiltSurfaceCache.delete(firstKey);
      if (evicted) {
        tiltCacheBytes = Math.max(0, tiltCacheBytes - evicted.canvas.width * evicted.canvas.height * 4);
      }
    }
    tiltCacheBytes += entryBytes;
    tiltSurfaceCache.set(node.id, {
      canvas: surf.canvas,
      lw,
      lh,
      localMinX,
      localMinY,
      localMaxX,
      localMaxY,
      renderScale,
      rootWidth: node.width,
      rootHeight: node.height,
      rootFills: node.el.fills,
      rootStrokes: node.el.strokes,
      rootEffects: node.el.effects,
      rootOpacity: node.localOpacity,
      rootClip: elAny.clipContent,
      rootRadius: elAny.cornerRadius,
      rootCorners: elAny.corners,
      rootAdjust: node.el.adjust,
      rootContent: elAny.content,
      childEls
    });
  }

  ctx.save();
  applyClipChain(ctx, node, pctx);
  ctx.globalAlpha = node.effectiveOpacity;
  const bm = mapBlendMode(node.blendMode);
  if (bm) ctx.globalCompositeOperation = bm;
  const drawn = drawTiltedCanvas(
    ctx,
    surfaceCanvas,
    spanW * renderScale,
    spanH * renderScale,
    localMinX,
    localMinY,
    localMaxX,
    localMaxY,
    node.width,
    node.height,
    node.worldMatrix,
    pctx.tileOriginX,
    pctx.tileOriginY,
    s,
    node.el,
    Boolean(pctx.isGesturing)
  );
  if (!drawn) {
    paintRenderNode(ctx, node, pctx);
  }
  ctx.restore();
}
