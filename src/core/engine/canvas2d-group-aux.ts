import type { TearEffect } from "../dsl/types";
import { edgeFor } from "../geometry/edge";
import { hexToRgb, isValidHex } from "../geometry/color-utils";
import { createCanvasSurface, extractNodeEffects, type Any2DContext } from "./canvas2d-effects";
import { type LayerAcquireFn, type LayerReleaseFn } from "./canvas2d-group-effects";
import { findLiquidGlassEffect } from "./canvas2d-liquid-glass";
import { applyClipChain, paintRenderNode, resolvePath2D, type PaintContext } from "./canvas2d-painter";
import type { MaskBinding, RenderNode } from "./scene-graph";

const MAX_MASKED_CACHE_DIM = 2048;
const MAX_MASKED_CACHE_BYTES = 16 * 1024 * 1024;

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

export function paintTearEdges(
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

export function paintMaskedNode(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext,
  applyMasks: (
    layer: { canvas: any; ctx: Any2DContext },
    masks: readonly MaskBinding[],
    subCtx: PaintContext,
    lw: number,
    lh: number
  ) => void,
  acquire: LayerAcquireFn,
  release: LayerReleaseFn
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
      bufW <= MAX_MASKED_CACHE_DIM &&
      bufH <= MAX_MASKED_CACHE_DIM &&
      bufW * bufH * 4 <= MAX_MASKED_CACHE_BYTES
    ) {
      const contentKey = `m|${node.contentSig}`;
      const sig = `${contentKey}|${bufW}x${bufH}|${s.toFixed(4)}`;
      let cached = pctx.blurCacheReadOnly
        ? pctx.blurCache.getReusable(node.id, contentKey, s)
        : pctx.blurCache.get(node.id, sig);
      if (!cached && !pctx.blurCacheReadOnly) {
        const outSurf = createCanvasSurface(bufW, bufH, MAX_MASKED_CACHE_DIM);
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
          applyMasks(outSurf, node.masks, subCtx, bufW, bufH);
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

  const contentLayer = acquire(lw, lh);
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

  applyMasks(contentLayer, node.masks, subCtx, lw, lh);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(contentLayer.canvas as CanvasImageSource, 0, 0, lw, lh, px0, py0, lw, lh);
  ctx.restore();
  release(contentLayer);
}
