import type { Any2DContext, AnyCanvas } from "./canvas2d-effects";
import { paintRenderNode, type PaintContext } from "./canvas2d-painter";
import type { MaskBinding } from "./scene-graph";

export interface LayerSurfaceHandle {
  canvas: AnyCanvas;
  ctx: Any2DContext;
}

export interface MaskLayerAllocator {
  acquire: (width: number, height: number) => LayerSurfaceHandle | null;
  release: (surf: LayerSurfaceHandle | null) => void;
  maxLayerDim: number;
}

export function hasActiveNonClipMaskInRect(
  masks: readonly MaskBinding[],
  startIndex: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): boolean {
  for (let i = startIndex; i < masks.length; i++) {
    const m = masks[i];
    if (m.isSimpleClip || m.isZeroAlpha) continue;
    const oq = m.opaqueRect;
    if (oq && minX >= oq.minX - 0.5 && maxX <= oq.maxX + 0.5 && minY >= oq.minY - 0.5 && maxY <= oq.maxY + 0.5) {
      continue;
    }
    return true;
  }
  return false;
}

export function applyNonClipMasksToLayerWithAllocator(
  contentLayer: LayerSurfaceHandle,
  masks: readonly MaskBinding[],
  subCtx: PaintContext,
  lw: number,
  lh: number,
  alloc: MaskLayerAllocator
): void {
  const maskStart = subCtx.skipOuterMaskCount ?? 0;
  if (maskStart >= masks.length) return;
  const s = Math.max(1e-4, subCtx.worldScale);
  const layerMinX = subCtx.tileOriginX;
  const layerMinY = subCtx.tileOriginY;
  const layerMaxX = layerMinX + lw / s;
  const layerMaxY = layerMinY + lh / s;
  let maskLayer: LayerSurfaceHandle | null = null;

  for (let i = maskStart; i < masks.length; i++) {
    const binding = masks[i];
    if (binding.isSimpleClip) continue;
    const oq = binding.opaqueRect;
    if (oq && layerMinX >= oq.minX - 0.5 && layerMaxX <= oq.maxX + 0.5 && layerMinY >= oq.minY - 0.5 && layerMaxY <= oq.maxY + 0.5) {
      continue;
    }
    const maskNode = subCtx.scene.nodes[binding.maskNodeIndex];
    if (!maskNode) continue;

    const canDirectDestinationIn =
      binding.mode !== "luminance" &&
      !binding.invert &&
      maskNode.type === "rect" &&
      maskNode.subtreeEndIndex === maskNode.index &&
      maskNode.effects.length === 0 &&
      maskNode.fills.length === 1 &&
      Math.abs(maskNode.worldMatrix.b) < 1e-4 &&
      Math.abs(maskNode.worldMatrix.c) < 1e-4 &&
      maskNode.worldMatrix.a > 0 &&
      maskNode.worldMatrix.d > 0 &&
      !(maskNode.el as { borderRadius?: unknown }).borderRadius &&
      layerMinX >= maskNode.minX - 0.5 &&
      layerMaxX <= maskNode.maxX + 0.5 &&
      layerMinY >= maskNode.minY - 0.5 &&
      layerMaxY <= maskNode.maxY + 0.5;

    if (canDirectDestinationIn) {
      contentLayer.ctx.save();
      contentLayer.ctx.globalCompositeOperation = "destination-in";
      paintRenderNode(contentLayer.ctx, maskNode, subCtx, { asMaskSource: true });
      contentLayer.ctx.restore();
      continue;
    }

    if (!maskLayer) {
      maskLayer = alloc.acquire(lw, lh);
      if (!maskLayer) return;
    }

    maskLayer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    maskLayer.ctx.globalAlpha = 1;
    maskLayer.ctx.globalCompositeOperation = "source-over";
    maskLayer.ctx.filter = "none";
    maskLayer.ctx.clearRect(0, 0, lw, lh);

    const hasOwnContent =
      maskNode.fills.length > 0 ||
      maskNode.type === "text" ||
      maskNode.subtreeEndIndex === maskNode.index;

    if (hasOwnContent) {
      paintRenderNode(maskLayer.ctx, maskNode, subCtx, { asMaskSource: true });
    }
    if (maskNode.subtreeEndIndex > maskNode.index) {
      for (let k = maskNode.index + 1; k <= maskNode.subtreeEndIndex; k++) {
        const child = subCtx.scene.nodes[k];
        if (child && !child.el.isMask) {
          paintRenderNode(maskLayer.ctx, child, subCtx, { asMaskSource: true });
        }
      }
    }

    if (binding.mode === "luminance") {
      try {
        const img = maskLayer.ctx.getImageData(0, 0, lw, lh);
        const data = img.data;
        const invert = Boolean(binding.invert);
        for (let p = 0; p < data.length; p += 4) {
          const a = data[p + 3] / 255;
          const rawLum = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
          data[p] = 255;
          data[p + 1] = 255;
          data[p + 2] = 255;
          data[p + 3] = Math.round((invert ? 255 - rawLum : rawLum) * a);
        }
        maskLayer.ctx.putImageData(img, 0, 0);
      } catch {
      }
    }

    contentLayer.ctx.save();
    contentLayer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    contentLayer.ctx.globalCompositeOperation = "destination-in";
    contentLayer.ctx.drawImage(maskLayer.canvas as CanvasImageSource, 0, 0, lw, lh, 0, 0, lw, lh);
    contentLayer.ctx.restore();
  }

  alloc.release(maskLayer);
}

function paintMaskedRectSlice(
  ctx: Any2DContext,
  masks: readonly MaskBinding[],
  unshiftedPctx: PaintContext,
  worldMinX: number,
  worldMinY: number,
  worldMaxX: number,
  worldMaxY: number,
  drawContent: (layerCtx: Any2DContext, originX: number, originY: number, scale: number) => boolean,
  alloc: MaskLayerAllocator
): boolean {
  const s = unshiftedPctx.worldScale;
  const targetW = unshiftedPctx.targetWidth ?? unshiftedPctx.targetCanvas.width;
  const targetH = unshiftedPctx.targetHeight ?? unshiftedPctx.targetCanvas.height;
  const px0 = Math.max(0, Math.floor((worldMinX - unshiftedPctx.tileOriginX) * s));
  const py0 = Math.max(0, Math.floor((worldMinY - unshiftedPctx.tileOriginY) * s));
  const px1 = Math.min(targetW, Math.ceil((worldMaxX - unshiftedPctx.tileOriginX) * s));
  const py1 = Math.min(targetH, Math.ceil((worldMaxY - unshiftedPctx.tileOriginY) * s));
  const lw = px1 - px0;
  const lh = py1 - py0;
  if (lw <= 0 || lh <= 0) return true;
  const layerScale = Math.min(1, alloc.maxLayerDim / Math.max(lw, lh, 1));
  const bufW = Math.max(1, Math.round(lw * layerScale));
  const bufH = Math.max(1, Math.round(lh * layerScale));
  const layer = alloc.acquire(bufW, bufH);
  if (!layer) return false;
  const layerOriginX = unshiftedPctx.tileOriginX + px0 / s;
  const layerOriginY = unshiftedPctx.tileOriginY + py0 / s;
  const effScale = s * layerScale;
  const drawn = drawContent(layer.ctx, layerOriginX, layerOriginY, effScale);
  if (!drawn) {
    alloc.release(layer);
    return false;
  }
  const subCtx: PaintContext = {
    ...unshiftedPctx,
    targetCanvas: layer.canvas,
    targetWidth: bufW,
    targetHeight: bufH,
    tileOriginX: layerOriginX,
    tileOriginY: layerOriginY,
    worldScale: effScale
  };
  applyNonClipMasksToLayerWithAllocator(layer, masks, subCtx, bufW, bufH, alloc);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, bufW, bufH, px0, py0, lw, lh);
  ctx.restore();
  alloc.release(layer);
  return true;
}

export function paintWithNonClipMasksUsingAllocator(
  ctx: Any2DContext,
  masks: readonly MaskBinding[],
  unshiftedPctx: PaintContext,
  worldMinX: number,
  worldMinY: number,
  worldMaxX: number,
  worldMaxY: number,
  drawContent: (layerCtx: Any2DContext, originX: number, originY: number, scale: number) => boolean,
  alloc: MaskLayerAllocator
): boolean {
  const maskStart = unshiftedPctx.skipOuterMaskCount ?? 0;
  if (!hasActiveNonClipMaskInRect(masks, maskStart, worldMinX, worldMinY, worldMaxX, worldMaxY)) {
    return drawContent(ctx, unshiftedPctx.tileOriginX, unshiftedPctx.tileOriginY, unshiftedPctx.worldScale);
  }

  let singleMask: MaskBinding | null = null;
  let activeCount = 0;
  for (let i = maskStart; i < masks.length; i++) {
    const m = masks[i];
    if (m.isSimpleClip || m.isZeroAlpha) continue;
    activeCount += 1;
    singleMask = m;
  }

  if (activeCount === 1 && singleMask?.opaqueRect) {
    const oq = singleMask.opaqueRect;
    const inMinX = Math.max(worldMinX, oq.minX);
    const inMaxX = Math.min(worldMaxX, oq.maxX);
    const inMinY = Math.max(worldMinY, oq.minY);
    const inMaxY = Math.min(worldMaxY, oq.maxY);
    if (
      inMinX <= worldMinX + 0.5 &&
      inMaxX >= worldMaxX - 0.5 &&
      inMaxY > inMinY + 4 &&
      inMaxY - inMinY > (worldMaxY - worldMinY) * 0.25
    ) {
      const s = unshiftedPctx.worldScale;
      const sx0 = Math.floor((worldMinX - unshiftedPctx.tileOriginX) * s);
      const sx1 = Math.ceil((worldMaxX - unshiftedPctx.tileOriginX) * s);
      const sy0 = Math.floor((inMinY - unshiftedPctx.tileOriginY) * s);
      const sy1 = Math.ceil((inMaxY - unshiftedPctx.tileOriginY) * s);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath();
      ctx.rect(sx0, sy0, Math.max(0, sx1 - sx0), Math.max(0, sy1 - sy0));
      ctx.clip();
      const ok = drawContent(ctx, unshiftedPctx.tileOriginX, unshiftedPctx.tileOriginY, s);
      ctx.restore();
      if (!ok) return false;
      if (worldMinY < inMinY) {
        const topMaxY = unshiftedPctx.tileOriginY + sy0 / s;
        if (!paintMaskedRectSlice(ctx, masks, unshiftedPctx, worldMinX, worldMinY, worldMaxX, topMaxY, drawContent, alloc)) {
          return false;
        }
      }
      if (worldMaxY > inMaxY) {
        const botMinY = unshiftedPctx.tileOriginY + sy1 / s;
        if (!paintMaskedRectSlice(ctx, masks, unshiftedPctx, worldMinX, botMinY, worldMaxX, worldMaxY, drawContent, alloc)) {
          return false;
        }
      }
      return true;
    }
  }

  return paintMaskedRectSlice(ctx, masks, unshiftedPctx, worldMinX, worldMinY, worldMaxX, worldMaxY, drawContent, alloc);
}
