import type { TearEffect } from "../dsl/types";
import {
  colorFilterToCss,
  createCanvasSurface,
  extractNodeEffects,
  paintBackdropBlur,
  paintDropShadows,
  paintInnerShadows,
  type Any2DContext
} from "./canvas2d-effects";
import { paintMaskedNode, paintTearEdges } from "./canvas2d-group-aux";
import {
  getGroupEffectCacheBytes,
  paintGroupDropShadows,
  paintGroupInnerShadows,
  paintSurfaceDropShadow,
  paintSurfaceInnerShadow,
  releaseGroupEffectCache,
  type GroupLayerSurface
} from "./canvas2d-group-effects";
import { getTiltCacheStats, paintTiltedGroupLayer, releaseTiltCache } from "./canvas2d-group-tilt";
import {
  applyClipChain,
  applyDeviceTransform,
  mapBlendMode,
  nodeIntersectsActiveTile,
  paintRenderNode,
  resolvePath2D,
  type PaintContext
} from "./canvas2d-painter";
import { findLiquidGlassEffect, paintLiquidGlassBackdrop, paintLiquidGlassOptics } from "./canvas2d-liquid-glass";
import {
  applyNonClipMasksToLayerWithAllocator,
  hasActiveNonClipMaskInRect,
  paintWithNonClipMasksUsingAllocator,
  type MaskLayerAllocator
} from "./canvas2d-mask";
import { nodeHasTilt3D } from "./canvas2d-tilt";
import { hasNonClipMask, LOW_LOD_EFFECT_SCALE, walkDisplayList } from "./display-list";
import { hasOutsideStroke } from "./scene-bounds-helpers";
import type { MaskBinding, RenderNode, RenderScene } from "./scene-graph";

export { getTiltCacheStats };

const MAX_LAYER_POOL = 8;
const MAX_LAYER_DIM = 2048;
const MAX_GROUP_CACHE_DIM = 2048;
const MAX_SINGLE_GROUP_CACHE_BYTES = 16 * 1024 * 1024;
const CRISP_BOX_TYPES = new Set<string>(["rect", "frame", "component", "componentSet", "instance"]);

type LayerSurface = GroupLayerSurface;

const layerPool: LayerSurface[] = [];

function acquireLayer(width: number, height: number): LayerSurface | null {
  const w = Math.max(1, Math.min(MAX_LAYER_DIM, Math.ceil(width)));
  const h = Math.max(1, Math.min(MAX_LAYER_DIM, Math.ceil(height)));
  const maxReuseArea = Math.max(w * h * 2.5, 512 * 512);
  let bestIdx = -1;
  let bestArea = Infinity;
  for (let i = 0; i < layerPool.length; i++) {
    const c = layerPool[i].canvas;
    const area = c.width * c.height;
    if (c.width >= w && c.height >= h && area <= maxReuseArea && area < bestArea) {
      bestArea = area;
      bestIdx = i;
    }
  }
  let surf: LayerSurface | undefined;
  if (bestIdx >= 0) {
    surf = layerPool.splice(bestIdx, 1)[0];
  } else if (layerPool.length > 0 && layerPool.length >= MAX_LAYER_POOL) {
    let smallestIdx = 0;
    let smallestArea = layerPool[0].canvas.width * layerPool[0].canvas.height;
    for (let i = 1; i < layerPool.length; i++) {
      const a = layerPool[i].canvas.width * layerPool[i].canvas.height;
      if (a < smallestArea) {
        smallestArea = a;
        smallestIdx = i;
      }
    }
    surf = layerPool.splice(smallestIdx, 1)[0];
    if (surf.canvas.width > Math.max(w * 2, 512) || surf.canvas.height > Math.max(h * 2, 512)) {
      surf.canvas.width = w;
      surf.canvas.height = h;
    }
  }
  if (!surf) {
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d") as Any2DContext | null;
      if (!ctx) return null;
      surf = { canvas, ctx };
    } else if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d") as Any2DContext | null;
      if (!ctx) return null;
      surf = { canvas, ctx };
    } else {
      return null;
    }
  }
  if (surf.canvas.width < w) surf.canvas.width = w;
  if (surf.canvas.height < h) surf.canvas.height = h;
  surf.ctx.setTransform(1, 0, 0, 1, 0, 0);
  surf.ctx.globalAlpha = 1;
  surf.ctx.globalCompositeOperation = "source-over";
  surf.ctx.filter = "none";
  surf.ctx.shadowColor = "transparent";
  surf.ctx.shadowBlur = 0;
  surf.ctx.shadowOffsetX = 0;
  surf.ctx.shadowOffsetY = 0;
  surf.ctx.clearRect(0, 0, Math.min(surf.canvas.width, w + 2), Math.min(surf.canvas.height, h + 2));
  return surf;
}

function releaseLayer(surf: LayerSurface | null): void {
  if (!surf) return;
  if (layerPool.length < MAX_LAYER_POOL) {
    layerPool.push(surf);
  }
}

export function getGroupScratchBytes(): number {
  let bytes = getGroupEffectCacheBytes();
  for (let i = 0; i < layerPool.length; i++) {
    const c = layerPool[i].canvas;
    bytes += c.width * c.height * 4;
  }
  return bytes;
}

export function trimGroupScratchSurfaces(maxIdleBytes: number): void {
  let bytes = getGroupScratchBytes();
  while (layerPool.length > 0 && bytes > maxIdleBytes) {
    const removed = layerPool.pop();
    if (removed) bytes -= removed.canvas.width * removed.canvas.height * 4;
  }
}

export function releaseGroupScratchSurfaces(): void {
  layerPool.length = 0;
  releaseTiltCache();
  releaseGroupEffectCache();
}



export function paintNodeList(ctx: Any2DContext, indices: readonly number[], pctx: PaintContext): void {
  paintNodeListRange(ctx, indices, 0, indices.length, pctx);
}

function paintNodeListRange(
  ctx: Any2DContext,
  indices: readonly number[],
  start: number,
  end: number,
  pctx: PaintContext
): void {
  const { scene } = pctx;
  walkDisplayList(
    scene,
    indices,
    start,
    end,
    {
      worldScale: pctx.worldScale,
      excludeIds: pctx.excludeIds,
      skipSubpixelCull: pctx.skipSubpixelCull,
      disableLowLodDegrade: pctx.disableLowLodDegrade,
      skipOuterMaskCount: pctx.skipOuterMaskCount
    },
    {
      onNode(nodeIndex) {
        paintRenderNode(ctx, scene.nodes[nodeIndex], pctx);
      },
      onGroup(nodeIndex, childStart, childEnd) {
        paintGroupLayer(ctx, scene.nodes[nodeIndex], indices, childStart, childEnd, pctx);
      },
      onMasked(nodeIndex) {
        paintMaskedNode(ctx, scene.nodes[nodeIndex], pctx, applyNonClipMasksToLayer, acquireLayer, releaseLayer);
      },
      onTear(nodeIndex, tears) {
        const node = scene.nodes[nodeIndex];
        const s = pctx.worldScale;
        const m = node.worldMatrix;
        ctx.save();
        applyClipChain(ctx, node, pctx);
        ctx.setTransform(m.a * s, m.b * s, m.c * s, m.d * s, (m.e - pctx.tileOriginX) * s, (m.f - pctx.tileOriginY) * s);
        paintTearEdges(ctx, node, tears, () => {
          paintRenderNode(ctx, node, pctx, { skipOuterTransform: true });
        });
        ctx.restore();
      }
    }
  );
}

function paintGroupLayer(
  ctx: Any2DContext,
  node: RenderNode,
  indices: readonly number[],
  childStart: number,
  childEnd: number,
  pctx: PaintContext
): void {
  if (node.localOpacity <= 0.001) return;

  const s = pctx.worldScale;
  const lowLod = !pctx.disableLowLodDegrade && s < LOW_LOD_EFFECT_SCALE;
  const isTilted = nodeHasTilt3D(node);
  const rawEffects = extractNodeEffects(node.effects);
  const effects = lowLod
    ? { dropShadows: [], innerShadows: [], layerBlur: rawEffects.layerBlur, backdropBlur: null }
    : rawEffects;
  if (
    lowLod &&
    !isTilted &&
    !effects.layerBlur &&
    node.localOpacity >= 1 &&
    (!node.blendMode || node.blendMode === "normal" || node.blendMode === "pass-through") &&
    !colorFilterToCss(node.el.adjust) &&
    !hasNonClipMask(node.masks, pctx.skipOuterMaskCount)
  ) {
    paintRenderNode(ctx, node, pctx);
    paintNodeListRange(ctx, indices, childStart, childEnd, pctx);
    return;
  }

  const firstChild = childStart < childEnd ? pctx.scene.nodes[indices[childStart]] : null;
  const selfClip =
    firstChild &&
    firstChild.clips.length > node.clips.length &&
    firstChild.clips[node.clips.length].pathD === node.shapePathD
      ? firstChild.clips[node.clips.length]
      : null;
  const tears = lowLod ? [] : node.effects.filter((ef): ef is TearEffect => ef.type === "tear" && ef.enabled !== false);
  const glassEffect = lowLod ? null : findLiquidGlassEffect(node);
  const singlePassClipMask = Boolean(
    selfClip &&
      node.strokes.length === 0 &&
      node.fills.length > 0 &&
      !glassEffect &&
      !effects.backdropBlur &&
      !node.el.isMask
  );
  const targetW = pctx.targetWidth ?? pctx.targetCanvas.width;
  const targetH = pctx.targetHeight ?? pctx.targetCanvas.height;
  const paintPx0 = Math.max(0, Math.floor((node.paintMinX - pctx.tileOriginX) * s) - 2);
  const paintPy0 = Math.max(0, Math.floor((node.paintMinY - pctx.tileOriginY) * s) - 2);
  const paintPx1 = Math.min(targetW, Math.ceil((node.paintMaxX - pctx.tileOriginX) * s) + 2);
  const paintPy1 = Math.min(targetH, Math.ceil((node.paintMaxY - pctx.tileOriginY) * s) + 2);
  if (paintPx1 <= paintPx0 || paintPy1 <= paintPy0) return;

  const visWorldMinX = Math.max(node.paintMinX, pctx.tileOriginX + paintPx0 / s);
  const visWorldMinY = Math.max(node.paintMinY, pctx.tileOriginY + paintPy0 / s);
  const visWorldMaxX = Math.min(node.paintMaxX, pctx.tileOriginX + paintPx1 / s);
  const visWorldMaxY = Math.min(node.paintMaxY, pctx.tileOriginY + paintPy1 / s);
  const activeNonClipMask = hasActiveNonClipMaskInRect(
    node.masks,
    pctx.skipOuterMaskCount ?? 0,
    visWorldMinX,
    visWorldMinY,
    visWorldMaxX,
    visWorldMaxY
  );
  const hasNormalBlend = !node.blendMode || node.blendMode === "normal" || node.blendMode === "pass-through";
  const adjustCss = colorFilterToCss(node.el.adjust);
  if (
    !activeNonClipMask &&
    !isTilted &&
    !effects.layerBlur &&
    effects.dropShadows.length === 0 &&
    effects.innerShadows.length === 0 &&
    !effects.backdropBlur &&
    !glassEffect &&
    tears.length === 0 &&
    node.localOpacity >= 1 &&
    hasNormalBlend &&
    !adjustCss
  ) {
    const directCtx: PaintContext = {
      ...pctx,
      skipOuterMaskCount: node.masks.length
    };
    paintRenderNode(ctx, node, directCtx);
    paintNodeListRange(ctx, indices, childStart, childEnd, directCtx);
    return;
  }

  const canUseShapeShadow = Boolean(
    node.hasOpaqueShapeSilhouette &&
      node.shapePathD &&
      !effects.layerBlur &&
      tears.length === 0 &&
      !activeNonClipMask
  );

  if (
    canUseShapeShadow &&
    !isTilted &&
    !effects.backdropBlur &&
    !glassEffect &&
    node.localOpacity >= 1 &&
    hasNormalBlend &&
    !adjustCss
  ) {
    const shapePath = resolvePath2D(node.shapePathD);
    if (shapePath) {
      if (effects.dropShadows.length > 0) {
        ctx.save();
        applyClipChain(ctx, node, pctx);
        applyDeviceTransform(
          ctx,
          node.worldMatrix,
          node.width,
          node.height,
          s,
          pctx.tileOriginX,
          pctx.tileOriginY,
          CRISP_BOX_TYPES.has(node.type)
        );
        paintDropShadows(ctx, shapePath, node.fillRule, effects.dropShadows, s, {
          knockOutInterior: false,
          opaqueBaseFill: true,
          baseFillAlpha: 1,
          width: node.width,
          height: node.height,
          cacheKey: node.shapePathD
        });
        ctx.restore();
      }
      const directCtx: PaintContext = {
        ...pctx,
        skipOuterMaskCount: node.masks.length
      };
      paintRenderNode(ctx, node, directCtx, { groupContentOnly: true });
      paintNodeListRange(ctx, indices, childStart, childEnd, directCtx);
      if (effects.innerShadows.length > 0) {
        ctx.save();
        applyClipChain(ctx, node, pctx);
        applyDeviceTransform(
          ctx,
          node.worldMatrix,
          node.width,
          node.height,
          s,
          pctx.tileOriginX,
          pctx.tileOriginY,
          CRISP_BOX_TYPES.has(node.type)
        );
        paintInnerShadows(ctx, shapePath, node.fillRule, effects.innerShadows, node.width, node.height, s, node.shapePathD);
        ctx.restore();
      }
      return;
    }
  }

  if ((glassEffect || effects.backdropBlur) && node.shapePathD && !isTilted && (nodeIntersectsActiveTile(node, pctx) || Boolean(effects.layerBlur))) {
    const path = resolvePath2D(node.shapePathD);
    if (path) {
      ctx.save();
      applyClipChain(ctx, node, pctx);
      const m = node.worldMatrix;
      ctx.setTransform(m.a * s, m.b * s, m.c * s, m.d * s, (m.e - pctx.tileOriginX) * s, (m.f - pctx.tileOriginY) * s);
      if (glassEffect) {
        paintLiquidGlassBackdrop(ctx, pctx.targetCanvas, node, path, glassEffect, s, pctx.tileOriginX, pctx.tileOriginY, {
          isGesturing: pctx.isGesturing,
          backdropCanvas: pctx.backdropCanvas,
          backdropOriginX: pctx.backdropOriginX,
          backdropOriginY: pctx.backdropOriginY
        });
      } else if (effects.backdropBlur) {
        paintBackdropBlur(
          ctx,
          pctx.targetCanvas,
          path,
          node.fillRule,
          effects.backdropBlur.blur,
          s,
          pctx.tileOriginX,
          pctx.tileOriginY,
          node.minX,
          node.minY,
          node.maxX,
          node.maxY
        );
      }
      ctx.restore();
    }
  }

  if (isTilted) {
    const fullChildren: number[] = [];
    for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) fullChildren.push(k);
    paintTiltedGroupLayer(ctx, node, fullChildren, pctx, paintNodeList, acquireLayer, releaseLayer);
    return;
  }

  if (
    pctx.blurCache &&
    pctx.liveShaderTime == null &&
    paintCachedGroupLayer(ctx, node, pctx, effects, lowLod)
  ) {
    return;
  }

  const renderFullGroupSilhouette = (
    target: LayerSurface,
    originX: number,
    originY: number,
    scale: number,
    bw: number,
    bh: number
  ): void => {
    const silSubCtx: PaintContext = {
      ...pctx,
      blurCache: pctx.blurCache,
      blurCacheReadOnly: true,
      targetCanvas: target.canvas,
      targetWidth: bw,
      targetHeight: bh,
      tileOriginX: originX,
      tileOriginY: originY,
      worldScale: scale,
      activeTileRect: undefined,
      skipSubpixelCull: true,
      disableLowLodDegrade: !lowLod,
      backdropCanvas: pctx.backdropCanvas ?? pctx.targetCanvas,
      backdropOriginX: pctx.backdropCanvas ? pctx.backdropOriginX : pctx.tileOriginX,
      backdropOriginY: pctx.backdropCanvas ? pctx.backdropOriginY : pctx.tileOriginY
    };
    const silInnerCtx: PaintContext = {
      ...silSubCtx,
      skipOuterClipDepth: node.clips.length,
      skipOuterMaskCount: node.masks.length
    };
    const drawContent = () => {
      paintRenderNode(target.ctx, node, silInnerCtx, { groupContentOnly: true, unclippedRectFill: singlePassClipMask });
      if (glassEffect && node.shapePathD) {
        const gPath = resolvePath2D(node.shapePathD);
        if (gPath) {
          target.ctx.save();
          const m = node.worldMatrix;
          target.ctx.setTransform(
            m.a * scale,
            m.b * scale,
            m.c * scale,
            m.d * scale,
            (m.e - originX) * scale,
            (m.f - originY) * scale
          );
          paintLiquidGlassOptics(target.ctx, node, gPath, glassEffect, scale);
          target.ctx.restore();
        }
      }
      if (node.subtreeEndIndex > node.index) {
        const fullChildren: number[] = [];
        for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) fullChildren.push(k);
        const silChildCtx = singlePassClipMask
          ? { ...silInnerCtx, skipOuterClipDepth: node.clips.length + 1 }
          : silInnerCtx;
        paintNodeListRange(target.ctx, fullChildren, 0, fullChildren.length, silChildCtx);
      }
      if (singlePassClipMask && selfClip) {
        const clipPath = resolvePath2D(selfClip.pathD);
        if (clipPath) {
          target.ctx.save();
          target.ctx.globalCompositeOperation = "destination-in";
          target.ctx.globalAlpha = 1;
          target.ctx.filter = "none";
          applyDeviceTransform(
            target.ctx,
            selfClip.worldMatrix,
            selfClip.width,
            selfClip.height,
            scale,
            originX,
            originY,
            true
          );
          target.ctx.fillStyle = "#000000";
          target.ctx.fill(clipPath);
          target.ctx.restore();
        }
      }
    };
    if (tears.length > 0) {
      const m = node.worldMatrix;
      target.ctx.save();
      target.ctx.setTransform(
        m.a * scale,
        m.b * scale,
        m.c * scale,
        m.d * scale,
        (m.e - originX) * scale,
        (m.f - originY) * scale
      );
      paintTearEdges(target.ctx, node, tears, () => {
        target.ctx.setTransform(1, 0, 0, 1, 0, 0);
        drawContent();
      });
      target.ctx.restore();
    } else {
      drawContent();
    }
    if (hasNonClipMask(node.masks, pctx.skipOuterMaskCount)) {
      applyNonClipMasksToLayer(target, node.masks, silSubCtx, bw, bh);
    }
  };

  const paintDropShadowsToTarget = () => {
    if (effects.dropShadows.length === 0) return;
    ctx.save();
    applyClipChain(ctx, node, pctx);
    ctx.globalAlpha = node.localOpacity;
    const groupBm = mapBlendMode(node.blendMode);
    if (groupBm) ctx.globalCompositeOperation = groupBm;
    const shapePath = canUseShapeShadow ? resolvePath2D(node.shapePathD) : null;
    if (shapePath) {
      applyDeviceTransform(
        ctx,
        node.worldMatrix,
        node.width,
        node.height,
        s,
        pctx.tileOriginX,
        pctx.tileOriginY,
        CRISP_BOX_TYPES.has(node.type)
      );
      paintDropShadows(ctx, shapePath, node.fillRule, effects.dropShadows, s, {
        knockOutInterior: node.localOpacity < 0.999 || Boolean(groupBm),
        opaqueBaseFill: true,
        baseFillAlpha: 1,
        width: node.width,
        height: node.height,
        cacheKey: node.shapePathD
      });
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      paintGroupDropShadows(
        ctx,
        node,
        pctx,
        effects.dropShadows,
        selfClip,
        effects.layerBlur,
        tears.length > 0,
        lowLod,
        renderFullGroupSilhouette,
        acquireLayer,
        releaseLayer
      );
    }
    ctx.restore();
  };

  const useTightFgBounds = Boolean(
    selfClip && !hasOutsideStroke(node.strokes) && !effects.layerBlur && tears.length === 0
  );
  const boundMinX = useTightFgBounds ? node.minX : node.paintMinX;
  const boundMinY = useTightFgBounds ? node.minY : node.paintMinY;
  const boundMaxX = useTightFgBounds ? node.maxX : node.paintMaxX;
  const boundMaxY = useTightFgBounds ? node.maxY : node.paintMaxY;
  const px0 = Math.max(0, Math.floor((boundMinX - pctx.tileOriginX) * s) - 2);
  const py0 = Math.max(0, Math.floor((boundMinY - pctx.tileOriginY) * s) - 2);
  const px1 = Math.min(targetW, Math.ceil((boundMaxX - pctx.tileOriginX) * s) + 2);
  const py1 = Math.min(targetH, Math.ceil((boundMaxY - pctx.tileOriginY) * s) + 2);
  const lw = px1 - px0;
  const lh = py1 - py0;
  if (lw <= 0 || lh <= 0) {
    paintDropShadowsToTarget();
    return;
  }

  const layerScale = Math.min(1, MAX_LAYER_DIM / Math.max(lw, lh, 1));
  const bufW = Math.max(1, Math.round(lw * layerScale));
  const bufH = Math.max(1, Math.round(lh * layerScale));
  const layer = acquireLayer(bufW, bufH);
  if (!layer) {
    paintDropShadowsToTarget();
    paintRenderNode(ctx, node, pctx);
    paintNodeListRange(ctx, indices, childStart, childEnd, pctx);
    return;
  }

  const subCtx: PaintContext = {
    ...pctx,
    targetCanvas: layer.canvas,
    targetWidth: bufW,
    targetHeight: bufH,
    tileOriginX: pctx.tileOriginX + px0 / s,
    tileOriginY: pctx.tileOriginY + py0 / s,
    worldScale: s * layerScale,
    backdropCanvas: pctx.backdropCanvas ?? pctx.targetCanvas,
    backdropOriginX: pctx.backdropCanvas ? pctx.backdropOriginX : pctx.tileOriginX,
    backdropOriginY: pctx.backdropCanvas ? pctx.backdropOriginY : pctx.tileOriginY
  };

  const innerCtx: PaintContext = {
    ...subCtx,
    skipOuterClipDepth: node.clips.length,
    skipOuterMaskCount: node.masks.length
  };
  paintRenderNode(layer.ctx, node, innerCtx, { groupContentOnly: true, unclippedRectFill: singlePassClipMask });
  if (glassEffect && node.shapePathD) {
    const path = resolvePath2D(node.shapePathD);
    if (path) {
      layer.ctx.save();
      const m = node.worldMatrix;
      const ls = subCtx.worldScale;
      layer.ctx.setTransform(m.a * ls, m.b * ls, m.c * ls, m.d * ls, (m.e - innerCtx.tileOriginX) * ls, (m.f - innerCtx.tileOriginY) * ls);
      paintLiquidGlassOptics(layer.ctx, node, path, glassEffect, ls);
      layer.ctx.restore();
    }
  }
  const childCtx = singlePassClipMask
    ? { ...innerCtx, skipOuterClipDepth: node.clips.length + 1 }
    : innerCtx;
  paintNodeListRange(layer.ctx, indices, childStart, childEnd, childCtx);
  if (singlePassClipMask && selfClip) {
    const clipPath = resolvePath2D(selfClip.pathD);
    if (clipPath) {
      layer.ctx.save();
      layer.ctx.globalCompositeOperation = "destination-in";
      layer.ctx.globalAlpha = 1;
      layer.ctx.filter = "none";
      applyDeviceTransform(
        layer.ctx,
        selfClip.worldMatrix,
        selfClip.width,
        selfClip.height,
        subCtx.worldScale,
        innerCtx.tileOriginX,
        innerCtx.tileOriginY,
        true
      );
      layer.ctx.fillStyle = "#000000";
      layer.ctx.fill(clipPath);
      layer.ctx.restore();
    }
  }

  if (effects.innerShadows.length > 0) {
    const shapePath = canUseShapeShadow ? resolvePath2D(node.shapePathD) : null;
    if (shapePath) {
      layer.ctx.save();
      applyDeviceTransform(
        layer.ctx,
        node.worldMatrix,
        node.width,
        node.height,
        subCtx.worldScale,
        innerCtx.tileOriginX,
        innerCtx.tileOriginY,
        CRISP_BOX_TYPES.has(node.type)
      );
      paintInnerShadows(
        layer.ctx,
        shapePath,
        node.fillRule,
        effects.innerShadows,
        node.width,
        node.height,
        subCtx.worldScale,
        node.shapePathD
      );
      layer.ctx.restore();
    } else {
      paintGroupInnerShadows(
        layer.ctx,
        node,
        pctx,
        subCtx,
        effects.innerShadows,
        selfClip,
        effects.layerBlur,
        tears.length > 0,
        lowLod,
        renderFullGroupSilhouette,
        acquireLayer,
        releaseLayer
      );
    }
  }

  if (activeNonClipMask) {
    applyNonClipMasksToLayer(layer, node.masks, subCtx, bufW, bufH);
  }

  paintDropShadowsToTarget();

  ctx.save();
  applyClipChain(ctx, node, pctx);

  const filterParts: string[] = [];
  if (effects.layerBlur && effects.layerBlur.blur > 0) {
    const blurPx = Math.min(256, effects.layerBlur.blur * s);
    if (blurPx >= 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
  }
  if (adjustCss) filterParts.push(adjustCss);
  if (filterParts.length > 0) ctx.filter = filterParts.join(" ");

  ctx.globalAlpha = node.localOpacity;
  const bm = mapBlendMode(node.blendMode);
  if (bm) ctx.globalCompositeOperation = bm;

  const drawLayerToTarget = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, bufW, bufH, px0, py0, lw, lh);
  };

  if (tears.length > 0) {
    const m = node.worldMatrix;
    ctx.setTransform(m.a * s, m.b * s, m.c * s, m.d * s, (m.e - pctx.tileOriginX) * s, (m.f - pctx.tileOriginY) * s);
    paintTearEdges(ctx, node, tears, drawLayerToTarget);
  } else {
    drawLayerToTarget();
  }

  ctx.restore();
  releaseLayer(layer);
}

function resolveGroupCacheScale(
  totalW: number,
  totalH: number,
  worldScale: number,
  blurPx: number
): number | null {
  const fullW = Math.ceil(totalW * worldScale);
  const fullH = Math.ceil(totalH * worldScale);
  if (
    fullW <= MAX_GROUP_CACHE_DIM &&
    fullH <= MAX_GROUP_CACHE_DIM &&
    fullW * fullH * 4 <= MAX_SINGLE_GROUP_CACHE_BYTES
  ) {
    return worldScale;
  }
  if (blurPx < 4) return null;
  const effScale = Math.min(worldScale, MAX_GROUP_CACHE_DIM / Math.max(totalW, totalH));
  const bufW = Math.max(1, Math.ceil(totalW * effScale));
  const bufH = Math.max(1, Math.ceil(totalH * effScale));
  if (bufW * bufH * 4 > MAX_SINGLE_GROUP_CACHE_BYTES) return null;
  return effScale;
}

export function isCacheableGroupLayer(
  scene: RenderScene,
  node: RenderNode,
  worldScale: number,
  excludeIds?: ReadonlySet<string>,
  disableLowLodDegrade = false,
  skipOuterMaskCount = 0
): boolean {
  if (nodeHasTilt3D(node)) return false;
  const lowLod = !disableLowLodDegrade && worldScale < LOW_LOD_EFFECT_SCALE;
  const rawEffects = extractNodeEffects(node.effects);
  const effects = lowLod
    ? { dropShadows: [], innerShadows: [], layerBlur: rawEffects.layerBlur, backdropBlur: null }
    : rawEffects;
  if (!lowLod && (findLiquidGlassEffect(node) || effects.backdropBlur)) return false;
  if (!lowLod && node.effects.some((ef) => ef.type === "tear" && ef.enabled !== false)) return false;

  const blurPx = effects.layerBlur ? effects.layerBlur.blur * worldScale : 0;
  const hasExpensive = blurPx >= 0.4 || hasNonClipMask(node.masks, skipOuterMaskCount);
  if (!hasExpensive) return false;
  if (excludeIds && excludeIds.has(node.id)) return false;
  for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) {
    const desc = scene.nodes[k];
    if (!desc) continue;
    if (excludeIds && excludeIds.has(desc.id)) return false;
    for (let e = 0; e < desc.effects.length; e++) {
      const t = desc.effects[e]?.type;
      if (t === "backdrop-blur" || t === "liquid-glass") return false;
    }
  }

  const totalW = node.paintMaxX - node.paintMinX;
  const totalH = node.paintMaxY - node.paintMinY;
  if (!Number.isFinite(totalW) || !Number.isFinite(totalH) || totalW <= 0 || totalH <= 0) return false;
  return resolveGroupCacheScale(totalW, totalH, worldScale, blurPx) !== null;
}

function paintCachedGroupLayer(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext,
  effects: ReturnType<typeof extractNodeEffects>,
  lowLod: boolean
): boolean {
  const blurCache = pctx.blurCache;
  if (!blurCache) return false;
  const s = pctx.worldScale;
  if (!isCacheableGroupLayer(pctx.scene, node, s, pctx.excludeIds, Boolean(pctx.disableLowLodDegrade), pctx.skipOuterMaskCount ?? 0)) {
    return false;
  }
  const minX = node.paintMinX;
  const minY = node.paintMinY;
  const totalW = Math.max(1, node.paintMaxX - minX);
  const totalH = Math.max(1, node.paintMaxY - minY);
  const blurPx = effects.layerBlur ? effects.layerBlur.blur * s : 0;
  const effScale = resolveGroupCacheScale(totalW, totalH, s, blurPx);
  if (effScale === null) return false;
  const bufW = Math.max(1, Math.ceil(totalW * effScale));
  const bufH = Math.max(1, Math.ceil(totalH * effScale));
  const adjustCss = colorFilterToCss(node.el.adjust);

  let contentKey = `g|${node.contentSig}|${lowLod ? 1 : 0}`;
  for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) {
    const desc = pctx.scene.nodes[k];
    if (desc) contentKey += `|${desc.contentSig}`;
  }
  const sig = `${contentKey}|${bufW}x${bufH}|${effScale.toFixed(4)}`;

  let cached = pctx.blurCacheReadOnly
    ? blurCache.getReusable(node.id, contentKey, effScale)
    : blurCache.get(node.id, sig);
  if (!cached && pctx.blurCacheReadOnly) return false;
  if (!cached) {
    const filterParts: string[] = [];
    if (effects.layerBlur && effects.layerBlur.blur > 0) {
      const blurPx = Math.min(256, effects.layerBlur.blur * effScale);
      if (blurPx >= 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
    }
    if (adjustCss) filterParts.push(adjustCss);
    const hasOuterPass = filterParts.length > 0 || effects.dropShadows.length > 0;

    const outSurf = createCanvasSurface(bufW, bufH, MAX_LAYER_DIM);
    if (!outSurf) return false;
    const contentLayer = hasOuterPass ? acquireLayer(bufW, bufH) : outSurf;
    if (!contentLayer) return false;

    const subCtx: PaintContext = {
      ...pctx,
      blurCache: undefined,
      targetCanvas: contentLayer.canvas,
      tileOriginX: minX,
      tileOriginY: minY,
      worldScale: effScale,
      activeTileRect: undefined,
      disableLowLodDegrade: !lowLod
    };
    const innerCtx: PaintContext = {
      ...subCtx,
      skipOuterClipDepth: node.clips.length,
      skipOuterMaskCount: node.masks.length
    };

    paintRenderNode(contentLayer.ctx, node, innerCtx, { groupContentOnly: true });
    if (node.subtreeEndIndex > node.index) {
      const fullChildIndices: number[] = [];
      for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) fullChildIndices.push(k);
      paintNodeListRange(contentLayer.ctx, fullChildIndices, 0, fullChildIndices.length, innerCtx);
    }

    if (effects.innerShadows.length > 0) {
      for (const sh of effects.innerShadows) {
        paintSurfaceInnerShadow(contentLayer.ctx, contentLayer.canvas, bufW, bufH, sh, effScale, acquireLayer, releaseLayer);
      }
    }

    if (hasNonClipMask(node.masks, pctx.skipOuterMaskCount)) {
      applyNonClipMasksToLayer(contentLayer, node.masks, subCtx, bufW, bufH);
    }

    if (hasOuterPass && contentLayer !== outSurf) {
      outSurf.ctx.save();
      outSurf.ctx.setTransform(1, 0, 0, 1, 0, 0);
      outSurf.ctx.clearRect(0, 0, bufW, bufH);
      if (filterParts.length > 0) outSurf.ctx.filter = filterParts.join(" ");
      for (const sh of effects.dropShadows) {
        paintSurfaceDropShadow(outSurf.ctx, contentLayer.canvas, bufW, bufH, sh, effScale, acquireLayer, releaseLayer);
      }
      outSurf.ctx.drawImage(contentLayer.canvas as CanvasImageSource, 0, 0, bufW, bufH, 0, 0, bufW, bufH);
      outSurf.ctx.restore();
      releaseLayer(contentLayer);
    }

    cached = {
      canvas: outSurf.canvas,
      sig,
      pad: 0,
      totalW,
      totalH,
      bufW,
      bufH,
      bytes: bufW * bufH * 4
    };
    blurCache.set(node.id, cached);
  }

  ctx.save();
  applyClipChain(ctx, node, pctx);
  ctx.globalAlpha = node.localOpacity;
  const bm = mapBlendMode(node.blendMode);
  if (bm) ctx.globalCompositeOperation = bm;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    cached.canvas as CanvasImageSource,
    0,
    0,
    cached.bufW,
    cached.bufH,
    (minX - pctx.tileOriginX) * s,
    (minY - pctx.tileOriginY) * s,
    totalW * s,
    totalH * s
  );
  ctx.restore();
  return true;
}

const maskLayerAllocator: MaskLayerAllocator = {
  acquire: acquireLayer,
  release: releaseLayer,
  maxLayerDim: MAX_LAYER_DIM
};

export function applyNonClipMasksToLayer(
  contentLayer: LayerSurface,
  masks: readonly MaskBinding[],
  subCtx: PaintContext,
  lw: number,
  lh: number
): void {
  applyNonClipMasksToLayerWithAllocator(contentLayer, masks, subCtx, lw, lh, maskLayerAllocator);
}

export { hasActiveNonClipMaskInRect };

export function paintWithNonClipMasks(
  ctx: Any2DContext,
  masks: readonly MaskBinding[],
  unshiftedPctx: PaintContext,
  worldMinX: number,
  worldMinY: number,
  worldMaxX: number,
  worldMaxY: number,
  drawContent: (layerCtx: Any2DContext, originX: number, originY: number, scale: number) => boolean
): boolean {
  return paintWithNonClipMasksUsingAllocator(
    ctx,
    masks,
    unshiftedPctx,
    worldMinX,
    worldMinY,
    worldMaxX,
    worldMaxY,
    drawContent,
    maskLayerAllocator
  );
}
