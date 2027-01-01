import type { DropShadowEffect, InnerShadowEffect, LayerBlurEffect } from "../dsl/types";
import {
  applyBitmapSpread,
  ByteLruCache,
  castOffshiftShadow,
  createCanvasSurface,
  MAX_SHADOW_BLUR_PX,
  type Any2DContext,
  type AnyCanvas,
  type CanvasSurface
} from "./canvas2d-effects";
import { mapBlendMode, type PaintContext } from "./canvas2d-painter";
import type { ClipStep, RenderNode, RenderScene } from "./scene-graph";

export const MAX_GROUP_EFFECT_DIM = 2048;

export type GroupLayerSurface = CanvasSurface;
export type LayerAcquireFn = (width: number, height: number) => GroupLayerSurface | null;
export type LayerReleaseFn = (surf: GroupLayerSurface | null) => void;

interface CachedGroupShadow {
  canvas: AnyCanvas;
  bw: number;
  bh: number;
  originX: number;
  originY: number;
  fitScale: number;
  bytes: number;
}

const groupShadowCache = new ByteLruCache<CachedGroupShadow>(64, 16 * 1024 * 1024);

export function getGroupEffectCacheBytes(): number {
  return groupShadowCache.bytes;
}

export function releaseGroupEffectCache(): void {
  groupShadowCache.clear();
}

function groupSubtreeSig(scene: RenderScene, node: RenderNode, lowLod: boolean): string {
  let sig = `${node.contentSig}|${lowLod ? 1 : 0}`;
  for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) {
    const desc = scene.nodes[k];
    if (desc) sig += `|${desc.contentSig}`;
  }
  return sig;
}

function computeGroupStrokeOutset(node: RenderNode): number {
  let out = 0;
  const scaleEst = Math.max(
    Math.hypot(node.worldMatrix.a, node.worldMatrix.b),
    Math.hypot(node.worldMatrix.c, node.worldMatrix.d),
    1
  );
  for (let i = 0; i < node.strokes.length; i++) {
    const st = node.strokes[i];
    if (!st || st.enabled === false) continue;
    let sw = typeof st.width === "number" ? st.width : 0;
    if (st.side === "custom" && st.sides) {
      for (const v of Object.values(st.sides)) {
        if (typeof v === "number" && v > sw) sw = v;
      }
    }
    const align = st.align || "center";
    const edge = align === "outside" ? sw : align === "center" ? sw * 0.5 : 0;
    if (edge * scaleEst > out) out = edge * scaleEst;
  }
  return out;
}

export function computeGroupContentBounds(
  scene: RenderScene,
  node: RenderNode,
  selfClip: ClipStep | null,
  layerBlur: LayerBlurEffect | null,
  hasTears: boolean
): { minX: number; minY: number; maxX: number; maxY: number } {
  const strokeOut = computeGroupStrokeOutset(node);
  const blurPad = layerBlur && layerBlur.blur > 0 ? layerBlur.blur * 2.5 + 4 : 0;
  const tearPad = hasTears ? 32 : 0;
  const selfPad = strokeOut + blurPad + tearPad + 2;
  let minX = node.minX - selfPad;
  let minY = node.minY - selfPad;
  let maxX = node.maxX + selfPad;
  let maxY = node.maxY + selfPad;
  if (!selfClip) {
    for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) {
      const desc = scene.nodes[k];
      if (!desc || desc.isMask) continue;
      if (desc.paintMinX - blurPad < minX) minX = desc.paintMinX - blurPad;
      if (desc.paintMinY - blurPad < minY) minY = desc.paintMinY - blurPad;
      if (desc.paintMaxX + blurPad > maxX) maxX = desc.paintMaxX + blurPad;
      if (desc.paintMaxY + blurPad > maxY) maxY = desc.paintMaxY + blurPad;
    }
  }
  return { minX, minY, maxX, maxY };
}

function resolveShadowBufferFit(
  contentW: number,
  contentH: number,
  padWorld: number,
  blurWorld: number,
  worldScale: number
): { fitScale: number; bw: number; bh: number } {
  const totalW = contentW + padWorld * 2;
  const totalH = contentH + padWorld * 2;
  const blurPx = blurWorld * worldScale;
  const isLargeBlur = blurPx > 20;
  const maxDim = isLargeBlur ? 512 : blurPx >= 4 ? 1024 : 2048;
  const desiredBlurScale = isLargeBlur ? 20 / Math.max(1e-3, blurWorld) : worldScale;
  const fitScale = Math.max(
    1 / Math.max(1, totalW, totalH),
    Math.min(worldScale, desiredBlurScale, maxDim / Math.max(1, totalW, totalH))
  );
  const bw = Math.max(1, Math.min(maxDim, Math.ceil(totalW * fitScale)));
  const bh = Math.max(1, Math.min(maxDim, Math.ceil(totalH * fitScale)));
  return { fitScale, bw, bh };
}

function subtreeHasExcluded(
  scene: RenderScene,
  node: RenderNode,
  excludeIds?: ReadonlySet<string>
): boolean {
  if (!excludeIds || excludeIds.size === 0) return false;
  for (let k = node.index; k <= node.subtreeEndIndex; k++) {
    const desc = scene.nodes[k];
    if (desc && excludeIds.has(desc.id)) return true;
  }
  return false;
}

function buildInvertedAlphaMask(
  srcCanvas: AnyCanvas,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  acquire: LayerAcquireFn
): GroupLayerSurface | null {
  const invSurf = acquire(dstW, dstH);
  if (!invSurf) return null;
  invSurf.ctx.setTransform(1, 0, 0, 1, 0, 0);
  invSurf.ctx.fillStyle = "#000000";
  invSurf.ctx.fillRect(0, 0, dstW, dstH);
  invSurf.ctx.globalCompositeOperation = "destination-out";
  invSurf.ctx.drawImage(srcCanvas as CanvasImageSource, 0, 0, srcW, srcH, 0, 0, dstW, dstH);
  invSurf.ctx.globalCompositeOperation = "source-over";
  return invSurf;
}

function renderBitmapShadow(
  srcCanvas: AnyCanvas,
  sw: number,
  sh: number,
  color: string,
  blurPx: number,
  spreadPx: number,
  oxPx: number,
  oyPx: number,
  pad: number,
  acquire: LayerAcquireFn,
  release: LayerReleaseFn
): GroupLayerSurface | null {
  const spreadSurf =
    Math.abs(spreadPx) >= 0.25 ? applyBitmapSpread(srcCanvas, sw, sh, spreadPx, acquire, release) : null;
  const activeCanvas = spreadSurf ? spreadSurf.canvas : srcCanvas;
  const outSurf = acquire(sw + pad * 2, sh + pad * 2);
  if (outSurf) {
    castOffshiftShadow(
      outSurf.ctx,
      activeCanvas,
      sw,
      sh,
      color,
      Math.min(MAX_SHADOW_BLUR_PX, blurPx),
      oxPx,
      oyPx,
      pad
    );
  }
  if (spreadSurf) release(spreadSurf);
  return outSurf;
}

function cacheGroupShadowSurface(
  cacheKey: string | null,
  srcCanvas: AnyCanvas,
  bw: number,
  bh: number,
  originX: number,
  originY: number,
  fitScale: number
): void {
  if (!cacheKey || bw * bh * 4 > 4 * 1024 * 1024) return;
  const saved = createCanvasSurface(bw, bh, MAX_GROUP_EFFECT_DIM);
  if (!saved) return;
  saved.ctx.drawImage(srcCanvas as CanvasImageSource, 0, 0, bw, bh, 0, 0, bw, bh);
  groupShadowCache.set(cacheKey, {
    canvas: saved.canvas,
    bw,
    bh,
    originX,
    originY,
    fitScale,
    bytes: bw * bh * 4
  });
}

function blitShadowSurface(
  ctx: Any2DContext,
  srcCanvas: AnyCanvas,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  compositeOp: GlobalCompositeOperation | null,
  resetTransform = false
): void {
  ctx.save();
  if (resetTransform) ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (compositeOp) ctx.globalCompositeOperation = compositeOp;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(srcCanvas as CanvasImageSource, 0, 0, sw, sh, dx, dy, dw, dh);
  ctx.restore();
}

export function paintGroupDropShadows(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext,
  shadows: readonly DropShadowEffect[],
  selfClip: ClipStep | null,
  layerBlur: LayerBlurEffect | null,
  hasTears: boolean,
  lowLod: boolean,
  renderSilhouette: (target: GroupLayerSurface, originX: number, originY: number, scale: number, bw: number, bh: number) => void,
  acquire: LayerAcquireFn,
  release: LayerReleaseFn
): void {
  if (shadows.length === 0) return;
  const s = pctx.worldScale;
  const content = computeGroupContentBounds(pctx.scene, node, selfClip, layerBlur, hasTears);
  const cw = Math.max(1, content.maxX - content.minX);
  const ch = Math.max(1, content.maxY - content.minY);
  const canCache = pctx.liveShaderTime == null && !subtreeHasExcluded(pctx.scene, node, pctx.excludeIds);
  let baseSig: string | null = null;
  const blurWorldLayer = layerBlur && layerBlur.blur > 0 ? layerBlur.blur : 0;

  for (let i = 0; i < shadows.length; i++) {
    const sh = shadows[i];
    const blurWorld = Math.max(0, Number(sh.blur) || 0);
    const spreadWorld = Number(sh.spread) || 0;
    const oxWorld = Number(sh.offset?.x) || 0;
    const oyWorld = Number(sh.offset?.y) || 0;
    if (
      blurWorld * s < 0.25 &&
      Math.abs(oxWorld) * s < 0.25 &&
      Math.abs(oyWorld) * s < 0.25 &&
      Math.abs(spreadWorld) * s < 0.25
    ) {
      continue;
    }

    const color = sh.color || "rgba(0,0,0,0.25)";
    const sbm = mapBlendMode(sh.blendMode);
    const padWorld = Math.ceil(
      blurWorld * 2.5 + Math.max(Math.abs(oxWorld), Math.abs(oyWorld)) + Math.abs(spreadWorld) + 12
    );
    const originX = content.minX - padWorld;
    const originY = content.minY - padWorld;
    const { fitScale, bw, bh } = resolveShadowBufferFit(cw, ch, padWorld, blurWorld, s);

    let cacheKey: string | null = null;
    if (canCache) {
      if (baseSig === null) baseSig = groupSubtreeSig(pctx.scene, node, lowLod);
      cacheKey = `gd|${node.id}|${originX.toFixed(1)},${originY.toFixed(1)}|${bw}x${bh}|${fitScale.toFixed(4)}|${color}|${blurWorld.toFixed(2)}|${spreadWorld.toFixed(2)}|${oxWorld.toFixed(2)}|${oyWorld.toFixed(2)}|${blurWorldLayer.toFixed(2)}|${baseSig}`;
      const hit = groupShadowCache.get(cacheKey);
      if (hit) {
        blitShadowSurface(
          ctx,
          hit.canvas,
          hit.bw,
          hit.bh,
          (hit.originX - pctx.tileOriginX) * s,
          (hit.originY - pctx.tileOriginY) * s,
          (hit.bw / hit.fitScale) * s,
          (hit.bh / hit.fitScale) * s,
          sbm
        );
        continue;
      }
    }

    const srcSurf = acquire(bw, bh);
    if (!srcSurf) continue;
    renderSilhouette(srcSurf, originX, originY, fitScale, bw, bh);

    let activeSrc: GroupLayerSurface = srcSurf;
    let blurredSrc: GroupLayerSurface | null = null;
    if (blurWorldLayer * fitScale >= 0.4) {
      blurredSrc = acquire(bw, bh);
      if (blurredSrc) {
        blurredSrc.ctx.save();
        blurredSrc.ctx.setTransform(1, 0, 0, 1, 0, 0);
        blurredSrc.ctx.filter = `blur(${Math.min(256, blurWorldLayer * fitScale).toFixed(1)}px)`;
        blurredSrc.ctx.drawImage(srcSurf.canvas as CanvasImageSource, 0, 0, bw, bh, 0, 0, bw, bh);
        blurredSrc.ctx.restore();
        activeSrc = blurredSrc;
      }
    }

    const outSurf = renderBitmapShadow(
      activeSrc.canvas,
      bw,
      bh,
      color,
      blurWorld * fitScale,
      spreadWorld * fitScale,
      oxWorld * fitScale,
      oyWorld * fitScale,
      0,
      acquire,
      release
    );
    if (outSurf) {
      cacheGroupShadowSurface(cacheKey, outSurf.canvas, bw, bh, originX, originY, fitScale);
      blitShadowSurface(
        ctx,
        outSurf.canvas,
        bw,
        bh,
        (originX - pctx.tileOriginX) * s,
        (originY - pctx.tileOriginY) * s,
        (bw / fitScale) * s,
        (bh / fitScale) * s,
        sbm
      );
      release(outSurf);
    }

    if (blurredSrc) release(blurredSrc);
    release(srcSurf);
  }
}

export function paintGroupInnerShadows(
  layerCtx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext,
  subCtx: PaintContext,
  shadows: readonly InnerShadowEffect[],
  selfClip: ClipStep | null,
  layerBlur: LayerBlurEffect | null,
  hasTears: boolean,
  lowLod: boolean,
  renderSilhouette: (target: GroupLayerSurface, originX: number, originY: number, scale: number, bw: number, bh: number) => void,
  acquire: LayerAcquireFn,
  release: LayerReleaseFn
): void {
  if (shadows.length === 0) return;
  const ls = subCtx.worldScale;
  const content = computeGroupContentBounds(pctx.scene, node, selfClip, layerBlur, hasTears);
  const cw = Math.max(1, content.maxX - content.minX);
  const ch = Math.max(1, content.maxY - content.minY);
  const canCache = pctx.liveShaderTime == null && !subtreeHasExcluded(pctx.scene, node, pctx.excludeIds);
  let baseSig: string | null = null;

  for (let i = 0; i < shadows.length; i++) {
    const sh = shadows[i];
    const blurWorld = Math.max(0, Number(sh.blur) || 0);
    const spreadWorld = Number(sh.spread) || 0;
    const oxWorld = Number(sh.offset?.x) || 0;
    const oyWorld = Number(sh.offset?.y) || 0;
    const color = sh.color || "rgba(0,0,0,0.25)";
    const padWorld = Math.max(
      16,
      Math.ceil(blurWorld * 2 + Math.max(Math.abs(oxWorld), Math.abs(oyWorld)) + Math.abs(spreadWorld) + 16)
    );
    const originX = content.minX - padWorld;
    const originY = content.minY - padWorld;
    const { fitScale, bw, bh } = resolveShadowBufferFit(cw, ch, padWorld, blurWorld, ls);

    let cacheKey: string | null = null;
    if (canCache) {
      if (baseSig === null) baseSig = groupSubtreeSig(pctx.scene, node, lowLod);
      cacheKey = `gi|${node.id}|${originX.toFixed(1)},${originY.toFixed(1)}|${bw}x${bh}|${fitScale.toFixed(4)}|${color}|${blurWorld.toFixed(2)}|${spreadWorld.toFixed(2)}|${oxWorld.toFixed(2)}|${oyWorld.toFixed(2)}|${baseSig}`;
      const hit = groupShadowCache.get(cacheKey);
      if (hit) {
        blitShadowSurface(
          layerCtx,
          hit.canvas,
          hit.bw,
          hit.bh,
          (hit.originX - subCtx.tileOriginX) * ls,
          (hit.originY - subCtx.tileOriginY) * ls,
          (hit.bw / hit.fitScale) * ls,
          (hit.bh / hit.fitScale) * ls,
          "source-atop",
          true
        );
        continue;
      }
    }

    const srcSurf = acquire(bw, bh);
    if (!srcSurf) continue;
    renderSilhouette(srcSurf, originX, originY, fitScale, bw, bh);

    const invSurf = buildInvertedAlphaMask(srcSurf.canvas, bw, bh, bw, bh, acquire);
    release(srcSurf);
    if (!invSurf) continue;

    const outSurf = renderBitmapShadow(
      invSurf.canvas,
      bw,
      bh,
      color,
      blurWorld * fitScale,
      spreadWorld * fitScale,
      oxWorld * fitScale,
      oyWorld * fitScale,
      0,
      acquire,
      release
    );
    release(invSurf);
    if (outSurf) {
      cacheGroupShadowSurface(cacheKey, outSurf.canvas, bw, bh, originX, originY, fitScale);
      blitShadowSurface(
        layerCtx,
        outSurf.canvas,
        bw,
        bh,
        (originX - subCtx.tileOriginX) * ls,
        (originY - subCtx.tileOriginY) * ls,
        (bw / fitScale) * ls,
        (bh / fitScale) * ls,
        "source-atop",
        true
      );
      release(outSurf);
    }
  }
}

export function paintSurfaceDropShadow(
  outCtx: Any2DContext,
  contentCanvas: AnyCanvas,
  bw: number,
  bh: number,
  sh: DropShadowEffect,
  scale: number,
  acquire: LayerAcquireFn,
  release: LayerReleaseFn
): void {
  const blurWorld = Math.max(0, Number(sh.blur) || 0);
  const spreadWorld = Number(sh.spread) || 0;
  const ox = (Number(sh.offset?.x) || 0) * scale;
  const oy = (Number(sh.offset?.y) || 0) * scale;
  const blurPx = blurWorld * scale;
  const spreadPx = spreadWorld * scale;
  const color = sh.color || "rgba(0,0,0,0.25)";
  const sbm = mapBlendMode(sh.blendMode);

  if (blurPx > 20 || Math.abs(spreadPx) >= 0.25) {
    const ds = blurPx > 20 ? Math.max(0.05, Math.min(1, 20 / blurPx)) : 1;
    const sw = Math.max(1, Math.ceil(bw * ds));
    const shPx = Math.max(1, Math.ceil(bh * ds));
    const smallSrc = acquire(sw, shPx);
    if (smallSrc) {
      smallSrc.ctx.imageSmoothingEnabled = true;
      smallSrc.ctx.imageSmoothingQuality = "medium";
      smallSrc.ctx.drawImage(contentCanvas as CanvasImageSource, 0, 0, bw, bh, 0, 0, sw, shPx);
      const effBlur = Math.min(MAX_SHADOW_BLUR_PX, blurPx * ds);
      const effOx = ox * ds;
      const effOy = oy * ds;
      const pad = Math.ceil(effBlur * 2.5 + Math.max(Math.abs(effOx), Math.abs(effOy)) + 8);
      const smallOut = renderBitmapShadow(
        smallSrc.canvas,
        sw,
        shPx,
        color,
        effBlur,
        spreadPx * ds,
        effOx,
        effOy,
        pad,
        acquire,
        release
      );
      release(smallSrc);
      if (smallOut) {
        const outW = sw + pad * 2;
        const outH = shPx + pad * 2;
        blitShadowSurface(outCtx, smallOut.canvas, outW, outH, -pad / ds, -pad / ds, outW / ds, outH / ds, sbm);
        release(smallOut);
        return;
      }
    }
  }

  outCtx.save();
  if (sbm) outCtx.globalCompositeOperation = sbm;
  outCtx.shadowColor = color;
  outCtx.shadowBlur = Math.min(MAX_SHADOW_BLUR_PX, blurPx);
  outCtx.shadowOffsetX = ox;
  outCtx.shadowOffsetY = oy;
  outCtx.drawImage(contentCanvas as CanvasImageSource, 0, 0, bw, bh, 0, 0, bw, bh);
  outCtx.restore();
}

export function paintSurfaceInnerShadow(
  contentCtx: Any2DContext,
  contentCanvas: AnyCanvas,
  bw: number,
  bh: number,
  sh: InnerShadowEffect,
  scale: number,
  acquire: LayerAcquireFn,
  release: LayerReleaseFn
): void {
  const blurWorld = Math.max(0, Number(sh.blur) || 0);
  const spreadWorld = Number(sh.spread) || 0;
  const ox = (Number(sh.offset?.x) || 0) * scale;
  const oy = (Number(sh.offset?.y) || 0) * scale;
  const blurPx = blurWorld * scale;
  const spreadPx = spreadWorld * scale;
  const color = sh.color || "rgba(0,0,0,0.25)";

  const ds = blurPx > 20 ? Math.max(0.05, Math.min(1, 20 / blurPx)) : 1;
  const sw = Math.max(1, Math.ceil(bw * ds));
  const shPx = Math.max(1, Math.ceil(bh * ds));
  const invSurf = buildInvertedAlphaMask(contentCanvas, bw, bh, sw, shPx, acquire);
  if (!invSurf) return;

  const outSurf = renderBitmapShadow(
    invSurf.canvas,
    sw,
    shPx,
    color,
    blurPx * ds,
    spreadPx * ds,
    ox * ds,
    oy * ds,
    0,
    acquire,
    release
  );
  release(invSurf);
  if (outSurf) {
    blitShadowSurface(contentCtx, outSurf.canvas, sw, shPx, 0, 0, bw, bh, "source-atop", true);
    release(outSurf);
  }
}
