import type { TearEffect } from "../dsl/types";
import { edgeFor } from "../geometry/edge";
import { hexToRgb, isValidHex } from "../geometry/color-utils";
import { invert, multiply, type Matrix2D } from "../geometry/matrix";
import {
  colorFilterToCss,
  extractNodeEffects,
  MAX_SHADOW_BLUR_PX,
  paintBackdropBlur,
  type Any2DContext,
  type AnyCanvas
} from "./canvas2d-effects";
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
import { drawTiltedCanvas, nodeHasTilt3D } from "./canvas2d-tilt";
import { hasNonClipMask, LOW_LOD_EFFECT_SCALE, walkDisplayList } from "./display-list";
import type { MaskBinding, RenderNode, RenderScene } from "./scene-graph";

const MAX_LAYER_POOL = 8;
const MAX_LAYER_DIM = 2048;
const MAX_GROUP_CACHE_DIM = 2048;
const MAX_SINGLE_GROUP_CACHE_BYTES = 16 * 1024 * 1024;

interface LayerSurface {
  canvas: AnyCanvas;
  ctx: Any2DContext;
}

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

export function getGroupScratchBytes(): number {
  let bytes = 0;
  for (let i = 0; i < layerPool.length; i++) {
    const c = layerPool[i].canvas;
    bytes += c.width * c.height * 4;
  }
  return bytes;
}

export function getTiltCacheStats(): { count: number; bytes: number; keys: string[] } {
  return { count: tiltSurfaceCache.size, bytes: tiltCacheBytes, keys: Array.from(tiltSurfaceCache.keys()) };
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
  tiltSurfaceCache.clear();
  tiltCacheBytes = 0;
}



function mixHex(a: string, b: string, t: number): string {
  if (!isValidHex(a) || !isValidHex(b)) return a;
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const ch = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `#${[ch(ca.r, cb.r), ch(ca.g, cb.g), ch(ca.b, cb.b)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function tearPalette(node: RenderNode) {
  const top = node.fills[node.fills.length - 1];
  const pulp = !top || top.type !== "solid" ? "#EDE7DA" : mixHex("#EDE7DA", top.color, 0.05);
  return {
    ply1Fill: mixHex(pulp, "#FFFFFF", 0.68),
    ply2Fill: mixHex(pulp, "#000000", 0.05),
    ply3Fill: mixHex(pulp, "#000000", 0.14),
    ply1Stroke: mixHex(pulp, "#000000", 0.19),
    ply2Stroke: mixHex(pulp, "#000000", 0.27),
    ply3Stroke: mixHex(pulp, "#000000", 0.35)
  };
}

function paintTearEdges(
  ctx: Any2DContext,
  node: RenderNode,
  tears: readonly TearEffect[],
  drawBody: () => void
): void {
  const palette = tearPalette(node);
  const geoms = tears.map((edge, i) => ({
    edge,
    g: edgeFor(node.id, i, 0, 0, node.width, node.height, edge)
  }));
  const strokeEdge = (d: string, fill: string, stroke: string) => {
    const p = resolvePath2D(d);
    if (!p) return;
    ctx.fillStyle = fill;
    ctx.fill(p);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.55;
    ctx.lineJoin = "round";
    ctx.stroke(p);
  };
  for (const { g } of geoms) if (g.veil) strokeEdge(g.veil, palette.ply3Fill, palette.ply3Stroke);
  for (const { g } of geoms) if (g.ply) strokeEdge(g.ply, palette.ply2Fill, palette.ply2Stroke);
  for (const { g } of geoms) if (g.fringe) strokeEdge(g.fringe, palette.ply1Fill, palette.ply1Stroke);

  ctx.save();
  for (const { edge, g } of geoms) {
    const rp = resolvePath2D(g.region);
    if (rp) ctx.clip(rp, edge.form === "hole" ? "evenodd" : "nonzero");
  }
  ctx.save();
  drawBody();
  ctx.restore();
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = palette.ply1Stroke;
  ctx.lineWidth = 0.55;
  ctx.lineCap = "round";
  for (const { g } of geoms) {
    const cp = resolvePath2D(g.curve);
    if (cp) ctx.stroke(cp);
  }
  ctx.restore();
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
        paintMaskedNode(ctx, scene.nodes[nodeIndex], pctx);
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
  const useTightBounds = Boolean(selfClip && node.strokes.length === 0 && !effects.layerBlur && tears.length === 0);
  const boundMinX = useTightBounds ? node.minX : node.paintMinX;
  const boundMinY = useTightBounds ? node.minY : node.paintMinY;
  const boundMaxX = useTightBounds ? node.maxX : node.paintMaxX;
  const boundMaxY = useTightBounds ? node.maxY : node.paintMaxY;
  const targetW = pctx.targetWidth ?? pctx.targetCanvas.width;
  const targetH = pctx.targetHeight ?? pctx.targetCanvas.height;
  const px0 = Math.max(0, Math.floor((boundMinX - pctx.tileOriginX) * s) - 2);
  const py0 = Math.max(0, Math.floor((boundMinY - pctx.tileOriginY) * s) - 2);
  const px1 = Math.min(targetW, Math.ceil((boundMaxX - pctx.tileOriginX) * s) + 2);
  const py1 = Math.min(targetH, Math.ceil((boundMaxY - pctx.tileOriginY) * s) + 2);
  const lw = px1 - px0;
  const lh = py1 - py0;
  if (lw <= 0 || lh <= 0) return;

  const visWorldMinX = Math.max(boundMinX, pctx.tileOriginX + px0 / s);
  const visWorldMinY = Math.max(boundMinY, pctx.tileOriginY + py0 / s);
  const visWorldMaxX = Math.min(boundMaxX, pctx.tileOriginX + px1 / s);
  const visWorldMaxY = Math.min(boundMaxY, pctx.tileOriginY + py1 / s);
  const activeNonClipMask = hasActiveNonClipMaskInRect(
    node.masks,
    pctx.skipOuterMaskCount ?? 0,
    visWorldMinX,
    visWorldMinY,
    visWorldMaxX,
    visWorldMaxY
  );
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
    (!node.blendMode || node.blendMode === "normal" || node.blendMode === "pass-through") &&
    !colorFilterToCss(node.el.adjust)
  ) {
    const directCtx: PaintContext = {
      ...pctx,
      skipOuterMaskCount: node.masks.length
    };
    paintRenderNode(ctx, node, directCtx);
    paintNodeListRange(ctx, indices, childStart, childEnd, directCtx);
    return;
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
    paintTiltedGroupLayer(ctx, node, fullChildren, pctx);
    return;
  }

  if (
    pctx.blurCache &&
    pctx.liveShaderTime == null &&
    paintCachedGroupLayer(ctx, node, pctx, effects, lowLod)
  ) {
    return;
  }

  const layerScale = Math.min(1, MAX_LAYER_DIM / Math.max(lw, lh, 1));
  const bufW = Math.max(1, Math.round(lw * layerScale));
  const bufH = Math.max(1, Math.round(lh * layerScale));
  const layer = acquireLayer(bufW, bufH);
  if (!layer) {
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
    const innerLayer = acquireLayer(bufW, bufH);
    if (innerLayer) {
      const ls = subCtx.worldScale;
      for (const sh of effects.innerShadows) {
        const blur = (Number(sh.blur) || 0) * ls;
        const ox = (Number(sh.offset?.x) || 0) * ls;
        const oy = (Number(sh.offset?.y) || 0) * ls;
        innerLayer.ctx.save();
        innerLayer.ctx.setTransform(1, 0, 0, 1, 0, 0);
        innerLayer.ctx.clearRect(0, 0, bufW, bufH);
        innerLayer.ctx.fillStyle = sh.color || "rgba(0,0,0,0.25)";
        innerLayer.ctx.fillRect(0, 0, bufW, bufH);
        innerLayer.ctx.globalCompositeOperation = "destination-out";
        innerLayer.ctx.drawImage(layer.canvas as CanvasImageSource, ox, oy);
        innerLayer.ctx.restore();

        layer.ctx.save();
        layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
        layer.ctx.globalCompositeOperation = "source-atop";
        if (blur >= 0.4) layer.ctx.filter = `blur(${Math.min(64, blur).toFixed(1)}px)`;
        layer.ctx.drawImage(innerLayer.canvas as CanvasImageSource, 0, 0, bufW, bufH, 0, 0, bufW, bufH);
        layer.ctx.restore();
      }
      releaseLayer(innerLayer);
    }
  }

  if (activeNonClipMask) {
    applyNonClipMasksToLayer(layer, node.masks, subCtx, bufW, bufH);
  }

  ctx.save();
  applyClipChain(ctx, node, pctx);

  const filterParts: string[] = [];
  if (effects.layerBlur && effects.layerBlur.blur > 0) {
    const blurPx = Math.min(256, effects.layerBlur.blur * s);
    if (blurPx >= 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
  }
  const adjustCss = colorFilterToCss(node.el.adjust);
  if (adjustCss) filterParts.push(adjustCss);
  if (filterParts.length > 0) ctx.filter = filterParts.join(" ");

  ctx.globalAlpha = node.localOpacity;
  const bm = mapBlendMode(node.blendMode);
  if (bm) ctx.globalCompositeOperation = bm;

  const drawLayerToTarget = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (effects.dropShadows.length > 0) {
      for (const sh of effects.dropShadows) {
        const rawBlur = Math.min(MAX_SHADOW_BLUR_PX, (Number(sh.blur) || 0) * s);
        const ox = (Number(sh.offset?.x) || 0) * s;
        const oy = (Number(sh.offset?.y) || 0) * s;
        const sbm = mapBlendMode(sh.blendMode);
        if (rawBlur > 20 && lw > 64 && lh > 64) {
          const ds = Math.max(0.15, Math.min(0.5, 16 / rawBlur));
          const sw = Math.max(1, Math.ceil(lw * ds));
          const shPx = Math.max(1, Math.ceil(lh * ds));
          const pad = Math.ceil(rawBlur * ds * 2 + Math.max(Math.abs(ox), Math.abs(oy)) * ds + 4);
          const smallSrc = acquireLayer(sw, shPx);
          const smallOut = smallSrc ? acquireLayer(sw + pad * 2, shPx + pad * 2) : null;
          if (smallSrc && smallOut) {
            smallSrc.ctx.imageSmoothingEnabled = true;
            smallSrc.ctx.imageSmoothingQuality = "medium";
            smallSrc.ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, bufW, bufH, 0, 0, sw, shPx);
            const offShift = sw + pad * 2 + Math.ceil(Math.abs(ox * ds)) + Math.ceil(rawBlur * ds * 2) + 32;
            smallOut.ctx.save();
            smallOut.ctx.shadowColor = sh.color || "rgba(0,0,0,0.25)";
            smallOut.ctx.shadowBlur = rawBlur * ds;
            smallOut.ctx.shadowOffsetX = ox * ds + offShift;
            smallOut.ctx.shadowOffsetY = oy * ds;
            smallOut.ctx.drawImage(smallSrc.canvas as CanvasImageSource, 0, 0, sw, shPx, pad - offShift, pad, sw, shPx);
            smallOut.ctx.restore();
            ctx.save();
            if (sbm) ctx.globalCompositeOperation = sbm;
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(
              smallOut.canvas as CanvasImageSource,
              0,
              0,
              sw + pad * 2,
              shPx + pad * 2,
              px0 - pad / ds,
              py0 - pad / ds,
              (sw + pad * 2) / ds,
              (shPx + pad * 2) / ds
            );
            ctx.restore();
            releaseLayer(smallOut);
            releaseLayer(smallSrc);
            continue;
          }
          releaseLayer(smallOut);
          releaseLayer(smallSrc);
        }
        ctx.save();
        if (sbm) ctx.globalCompositeOperation = sbm;
        ctx.shadowColor = sh.color || "rgba(0,0,0,0.25)";
        ctx.shadowBlur = rawBlur;
        ctx.shadowOffsetX = ox;
        ctx.shadowOffsetY = oy;
        ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, bufW, bufH, px0, py0, lw, lh);
        ctx.restore();
      }
    }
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

function createStandaloneSurface(width: number, height: number): LayerSurface | null {
  const w = Math.max(1, Math.min(MAX_LAYER_DIM, Math.ceil(width)));
  const h = Math.max(1, Math.min(MAX_LAYER_DIM, Math.ceil(height)));
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d") as Any2DContext | null;
    return ctx ? { canvas, ctx } : null;
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d") as Any2DContext | null;
    return ctx ? { canvas, ctx } : null;
  }
  return null;
}

function paintTiltedGroupLayer(
  ctx: Any2DContext,
  node: RenderNode,
  childIndices: readonly number[],
  pctx: PaintContext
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
  const fitScale = MAX_LAYER_DIM / Math.max(spanW, spanH);
  const renderScale = Math.max(0.25, Math.min(3, s * scaleEst, fitScale));
  const lw = Math.max(1, Math.min(MAX_LAYER_DIM, Math.ceil(spanW * renderScale)));
  const lh = Math.max(1, Math.min(MAX_LAYER_DIM, Math.ceil(spanH * renderScale)));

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
    const surf = createStandaloneSurface(lw, lh);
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
    const contentSurf = hasShadowOrFilter ? acquireLayer(lw, lh) : surf;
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
    if (childIndices.length > 0) paintNodeList(contentSurf.ctx, childIndices, innerCtx);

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
        surf.ctx.save();
        const sbm = mapBlendMode(sh.blendMode);
        if (sbm) surf.ctx.globalCompositeOperation = sbm;
        surf.ctx.shadowColor = sh.color || "rgba(0,0,0,0.25)";
        surf.ctx.shadowBlur = Math.min(MAX_SHADOW_BLUR_PX, (Number(sh.blur) || 0) * renderScale);
        surf.ctx.shadowOffsetX = (Number(sh.offset?.x) || 0) * renderScale;
        surf.ctx.shadowOffsetY = (Number(sh.offset?.y) || 0) * renderScale;
        surf.ctx.drawImage(contentSurf.canvas as CanvasImageSource, 0, 0, lw, lh, 0, 0, lw, lh);
        surf.ctx.restore();
      }
      surf.ctx.drawImage(contentSurf.canvas as CanvasImageSource, 0, 0, lw, lh, 0, 0, lw, lh);
      surf.ctx.restore();
      releaseLayer(contentSurf);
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

  let sig = `g|${node.contentSig}|${bufW}x${bufH}|${effScale.toFixed(4)}|${lowLod ? 1 : 0}`;
  for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) {
    const desc = pctx.scene.nodes[k];
    if (desc) sig += `|${desc.contentSig}`;
  }

  let cached = blurCache.get(node.id, sig);
  if (!cached) {
    const filterParts: string[] = [];
    if (effects.layerBlur && effects.layerBlur.blur > 0) {
      const blurPx = Math.min(256, effects.layerBlur.blur * effScale);
      if (blurPx >= 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
    }
    if (adjustCss) filterParts.push(adjustCss);
    const hasOuterPass = filterParts.length > 0 || effects.dropShadows.length > 0;

    const outSurf = createStandaloneSurface(bufW, bufH);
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
      const innerLayer = acquireLayer(bufW, bufH);
      if (innerLayer) {
        for (const sh of effects.innerShadows) {
          const blur = (Number(sh.blur) || 0) * effScale;
          const ox = (Number(sh.offset?.x) || 0) * effScale;
          const oy = (Number(sh.offset?.y) || 0) * effScale;
          innerLayer.ctx.save();
          innerLayer.ctx.setTransform(1, 0, 0, 1, 0, 0);
          innerLayer.ctx.clearRect(0, 0, bufW, bufH);
          innerLayer.ctx.fillStyle = sh.color || "rgba(0,0,0,0.25)";
          innerLayer.ctx.fillRect(0, 0, bufW, bufH);
          innerLayer.ctx.globalCompositeOperation = "destination-out";
          innerLayer.ctx.drawImage(contentLayer.canvas as CanvasImageSource, ox, oy);
          innerLayer.ctx.restore();

          contentLayer.ctx.save();
          contentLayer.ctx.setTransform(1, 0, 0, 1, 0, 0);
          contentLayer.ctx.globalCompositeOperation = "source-atop";
          if (blur >= 0.4) contentLayer.ctx.filter = `blur(${Math.min(64, blur).toFixed(1)}px)`;
          contentLayer.ctx.drawImage(innerLayer.canvas as CanvasImageSource, 0, 0, bufW, bufH, 0, 0, bufW, bufH);
          contentLayer.ctx.restore();
        }
        releaseLayer(innerLayer);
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
        outSurf.ctx.save();
        const sbm = mapBlendMode(sh.blendMode);
        if (sbm) outSurf.ctx.globalCompositeOperation = sbm;
        outSurf.ctx.shadowColor = sh.color || "rgba(0,0,0,0.25)";
        outSurf.ctx.shadowBlur = Math.min(MAX_SHADOW_BLUR_PX, (Number(sh.blur) || 0) * effScale);
        outSurf.ctx.shadowOffsetX = (Number(sh.offset?.x) || 0) * effScale;
        outSurf.ctx.shadowOffsetY = (Number(sh.offset?.y) || 0) * effScale;
        outSurf.ctx.drawImage(contentLayer.canvas as CanvasImageSource, 0, 0, bufW, bufH, 0, 0, bufW, bufH);
        outSurf.ctx.restore();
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

function paintMaskedNode(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext
): void {
  const s = pctx.worldScale;
  const leafTears = node.effects.filter((ef): ef is TearEffect => ef.type === "tear" && ef.enabled !== false);
  const rawEffects = extractNodeEffects(node.effects);
  const canCache =
    Boolean(pctx.blurCache) &&
    pctx.liveShaderTime == null &&
    leafTears.length === 0 &&
    !rawEffects.backdropBlur &&
    !findLiquidGlassEffect(node);

  if (canCache && pctx.blurCache) {
    const minX = node.paintMinX;
    const minY = node.paintMinY;
    const totalW = Math.max(1, node.paintMaxX - minX);
    const totalH = Math.max(1, node.paintMaxY - minY);
    const bufW = Math.max(1, Math.ceil(totalW * s));
    const bufH = Math.max(1, Math.ceil(totalH * s));
    if (
      bufW <= MAX_GROUP_CACHE_DIM &&
      bufH <= MAX_GROUP_CACHE_DIM &&
      bufW * bufH * 4 <= MAX_SINGLE_GROUP_CACHE_BYTES
    ) {
      const sig = `m|${node.contentSig}|${bufW}x${bufH}|${s.toFixed(4)}`;
      let cached = pctx.blurCache.get(node.id, sig);
      if (!cached) {
        const outSurf = createStandaloneSurface(bufW, bufH);
        if (outSurf) {
          const subCtx: PaintContext = {
            ...pctx,
            blurCache: undefined,
            targetCanvas: outSurf.canvas,
            tileOriginX: minX,
            tileOriginY: minY,
            worldScale: s,
            activeTileRect: undefined
          };
          paintRenderNode(outSurf.ctx, node, subCtx);
          applyNonClipMasksToLayer(outSurf, node.masks, subCtx, bufW, bufH);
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
          pctx.blurCache.set(node.id, cached);
        }
      }
      if (cached) {
        ctx.save();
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
        return;
      }
    }
  }

  const targetW = pctx.targetWidth ?? pctx.targetCanvas.width;
  const targetH = pctx.targetHeight ?? pctx.targetCanvas.height;
  const px0 = Math.max(0, Math.floor((node.paintMinX - pctx.tileOriginX) * s) - 2);
  const py0 = Math.max(0, Math.floor((node.paintMinY - pctx.tileOriginY) * s) - 2);
  const px1 = Math.min(targetW, Math.ceil((node.paintMaxX - pctx.tileOriginX) * s) + 2);
  const py1 = Math.min(targetH, Math.ceil((node.paintMaxY - pctx.tileOriginY) * s) + 2);
  const lw = px1 - px0;
  const lh = py1 - py0;
  if (lw <= 0 || lh <= 0) return;

  const contentLayer = acquireLayer(lw, lh);
  if (!contentLayer) {
    paintRenderNode(ctx, node, pctx);
    return;
  }

  const subCtx: PaintContext = {
    ...pctx,
    targetCanvas: contentLayer.canvas,
    targetWidth: lw,
    targetHeight: lh,
    tileOriginX: pctx.tileOriginX + px0 / s,
    tileOriginY: pctx.tileOriginY + py0 / s
  };
  if (leafTears.length > 0) {
    const m = node.worldMatrix;
    contentLayer.ctx.save();
    applyClipChain(contentLayer.ctx, node, subCtx);
    contentLayer.ctx.setTransform(
      m.a * s,
      m.b * s,
      m.c * s,
      m.d * s,
      (m.e - subCtx.tileOriginX) * s,
      (m.f - subCtx.tileOriginY) * s
    );
    paintTearEdges(contentLayer.ctx, node, leafTears, () => {
      paintRenderNode(contentLayer.ctx, node, subCtx, { skipOuterTransform: true });
    });
    contentLayer.ctx.restore();
  } else {
    paintRenderNode(contentLayer.ctx, node, subCtx);
  }

  applyNonClipMasksToLayer(contentLayer, node.masks, subCtx, lw, lh);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(contentLayer.canvas as CanvasImageSource, 0, 0, lw, lh, px0, py0, lw, lh);
  ctx.restore();
  releaseLayer(contentLayer);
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
