import type { CodeElement, DesignDocument, DesignElement } from "../dsl/types";
import { findCodeModule } from "../interactions/code-loader";
import { codeElementSnapshotSig, getCodeDomSnapshot } from "../code/dom-snapshot-registry";
import { captureCodeSnapshotHeadless } from "../code/headless-snapshot";
import { getActivePage, pageBackgroundOf, updateActivePageElements } from "../dsl/document-ops";
import { resolvePageExportBounds } from "../geometry/page-bounds";
import { embedRasterUri } from "../export-code-embed";
import { BitmapCache } from "./bitmap-cache";
import { extractNodeEffects, paintBackdropBlur } from "./canvas2d-effects";
import { paintNodeList } from "./canvas2d-group";
import { findLiquidGlassEffect, paintLiquidGlassBackdrop } from "./canvas2d-liquid-glass";
import { applyClipChain, resolvePath2D } from "./canvas2d-painter";
import { renderShaderToDataUrl } from "./canvas2d-shader";
import { compileRenderScene, type RenderNode, type RenderScene } from "./scene-graph";
import type { ExportBounds, ExportOptions } from "../export";

function nodeRequiresSvgFallback(node: RenderNode): boolean {
  const el = node.el;
  if (el.visible === false) return false;
  return el.type === "video";
}

export function selectExportIndices(
  scene: RenderScene,
  allowedElementIds?: ReadonlySet<string>
): number[] {
  const n = scene.nodes.length;
  if (!allowedElementIds || allowedElementIds.size === 0) {
    const all = new Array<number>(n);
    for (let i = 0; i < n; i++) all[i] = i;
    return all;
  }
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const node = scene.nodes[i];
    if (!allowedElementIds.has(node.id)) continue;
    const end = node.subtreeEndIndex;
    for (let k = i; k <= end; k++) indices.push(k);
    i = end;
  }
  return indices;
}

export function sceneRequiresSvgExportFallback(
  scene: RenderScene,
  indices: readonly number[]
): boolean {
  for (let i = 0; i < indices.length; i++) {
    const node = scene.nodes[indices[i]];
    if (node && nodeRequiresSvgFallback(node)) return true;
  }
  return false;
}

export function canExportDocumentWithCanvas2D(
  doc: DesignDocument,
  options?: ExportOptions
): boolean {
  if (typeof document === "undefined") return false;
  const activePage = getActivePage(doc);
  const scene = compileRenderScene(doc, activePage.children);
  const indices = selectExportIndices(scene, options?.allowedElementIds);
  return !sceneRequiresSvgExportFallback(scene, indices);
}

export async function bakeCodeEmbedsForExport(
  doc: DesignDocument,
  scale: number,
  allowedElementIds?: ReadonlySet<string>
): Promise<{ doc: DesignDocument; bakedUris: Map<string, string> }> {
  const bakedUris = new Map<string, string>();
  const activePage = getActivePage(doc);
  const scene = compileRenderScene(doc, activePage.children);
  const indices = selectExportIndices(scene, allowedElementIds);
  const codeEls: CodeElement[] = [];
  for (let i = 0; i < indices.length; i++) {
    const node = scene.nodes[indices[i]];
    if (node && node.el.visible !== false && node.el.type === "code") {
      codeEls.push(node.el as CodeElement);
    }
  }
  if (codeEls.length === 0) return { doc, bakedUris };

  await Promise.all(
    codeEls.map(async (el) => {
      const mod = findCodeModule(doc, el.codeId);
      const poster = (doc.assets || []).find((a) => a.id === el.posterAssetId);
      if (!mod) {
        if (poster?.uri) bakedUris.set(el.id, poster.uri);
        return;
      }
      const sig = codeElementSnapshotSig(el, mod, doc.activeTheme, doc.activeNumberMode);
      const domSnap = getCodeDomSnapshot(el.id, sig);
      if (domSnap) {
        const uri = await embedRasterUri(el, doc, scale, domSnap);
        if (uri) {
          bakedUris.set(el.id, uri);
          return;
        }
      }
      const captured = await captureCodeSnapshotHeadless(el, mod, doc);
      if (captured.canvasDataUrl) {
        bakedUris.set(el.id, captured.canvasDataUrl);
        return;
      }
      if (captured.domHtml) {
        const uri = await embedRasterUri(el, doc, scale, captured.domHtml);
        if (uri) {
          bakedUris.set(el.id, uri);
          return;
        }
      }
      if (poster?.uri) {
        bakedUris.set(el.id, poster.uri);
        return;
      }
      if (mod.lang === "html" && mod.source.trim()) {
        const uri = await embedRasterUri(el, doc, scale, mod.source);
        if (uri) bakedUris.set(el.id, uri);
      }
    })
  );
  if (bakedUris.size === 0) return { doc, bakedUris };

  const extraAssets = [...(doc.assets || [])];
  for (const [id, uri] of bakedUris) {
    extraAssets.push({ id: `__baked_code_${id}`, name: `baked-code-${id}.png`, uri });
  }
  const patchList = (list: DesignElement[]): DesignElement[] =>
    list.map((el) => {
      let next: DesignElement = el;
      if (el.type === "code" && bakedUris.has(el.id)) {
        next = { ...el, posterAssetId: `__baked_code_${el.id}` };
      }
      if ("children" in next && Array.isArray(next.children)) {
        next = { ...next, children: patchList(next.children) } as DesignElement;
      }
      return next;
    });

  const nextDoc = {
    ...updateActivePageElements(doc, patchList(activePage.children)),
    assets: extraAssets
  };
  return { doc: nextDoc, bakedUris };
}

export async function bakeBackdropsForSvgExport(
  doc: DesignDocument,
  options?: ExportOptions
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (typeof document === "undefined") return result;
  const scale = options?.scale || 1;
  const activePage = getActivePage(doc);
  const bounds: ExportBounds =
    options?.bounds || resolvePageExportBounds(doc, activePage, { includeEffects: true });
  const scene = compileRenderScene(doc, activePage.children);
  const indices = selectExportIndices(scene, options?.allowedElementIds);

  const backdropNodes: RenderNode[] = [];
  for (let i = 0; i < indices.length; i++) {
    const node = scene.nodes[indices[i]];
    if (!node || !node.shapePathD) continue;
    const fx = extractNodeEffects(node.effects);
    const glass = findLiquidGlassEffect(node);
    if (fx.backdropBlur || glass) backdropNodes.push(node);
  }
  if (backdropNodes.length === 0) return result;

  const width = Math.max(1, Math.round(bounds.width * scale));
  const height = Math.max(1, Math.round(bounds.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return result;

  const bitmaps = new BitmapCache();
  try {
    await preloadSceneAssets(scene, bitmaps, scale);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const pageBg = pageBackgroundOf(activePage, doc);
    if (pageBg?.type === "solid" && pageBg.color) {
      ctx.fillStyle = pageBg.color;
      ctx.fillRect(0, 0, width, height);
    }

    let paintedCursor = 0;
    for (const target of backdropNodes) {
      const prior: number[] = [];
      while (paintedCursor < indices.length && indices[paintedCursor] < target.index) {
        prior.push(indices[paintedCursor]);
        paintedCursor += 1;
      }
      if (prior.length > 0) {
        paintNodeList(ctx, prior, {
          scene,
          bitmaps,
          targetCanvas: canvas,
          tileOriginX: bounds.x,
          tileOriginY: bounds.y,
          worldScale: scale,
          skipSubpixelCull: true,
          disableLowLodDegrade: true
        });
      }

      const path = target.shapePathD ? resolvePath2D(target.shapePathD) : null;
      if (!path) continue;
      const bw = Math.max(1, Math.ceil(target.width * scale));
      const bh = Math.max(1, Math.ceil(target.height * scale));
      const patchCanvas = document.createElement("canvas");
      patchCanvas.width = bw;
      patchCanvas.height = bh;
      const pctx2 = patchCanvas.getContext("2d");
      if (!pctx2) continue;

      const fullBackdrop = document.createElement("canvas");
      fullBackdrop.width = width;
      fullBackdrop.height = height;
      const fctx = fullBackdrop.getContext("2d");
      if (!fctx) continue;
      fctx.drawImage(canvas, 0, 0);

      const fx = extractNodeEffects(target.effects);
      const glass = findLiquidGlassEffect(target);
      const m = target.worldMatrix;
      fctx.save();
      applyClipChain(fctx, target, {
        scene,
        bitmaps,
        targetCanvas: fullBackdrop,
        tileOriginX: bounds.x,
        tileOriginY: bounds.y,
        worldScale: scale
      });
      fctx.setTransform(
        m.a * scale,
        m.b * scale,
        m.c * scale,
        m.d * scale,
        (m.e - bounds.x) * scale,
        (m.f - bounds.y) * scale
      );
      if (glass) {
        paintLiquidGlassBackdrop(fctx, canvas, target, path, glass, scale, bounds.x, bounds.y);
      } else if (fx.backdropBlur) {
        paintBackdropBlur(
          fctx,
          canvas,
          path,
          target.fillRule,
          fx.backdropBlur.blur,
          scale,
          bounds.x,
          bounds.y,
          target.minX,
          target.minY,
          target.maxX,
          target.maxY
        );
      }
      fctx.restore();

      const sx = Math.max(0, Math.floor((target.minX - bounds.x) * scale));
      const sy = Math.max(0, Math.floor((target.minY - bounds.y) * scale));
      const sw = Math.max(1, Math.min(width - sx, Math.ceil((target.maxX - target.minX) * scale)));
      const sh = Math.max(1, Math.min(height - sy, Math.ceil((target.maxY - target.minY) * scale)));
      pctx2.drawImage(fullBackdrop, sx, sy, sw, sh, 0, 0, bw, bh);
      try {
        result.set(target.id, patchCanvas.toDataURL("image/png"));
      } catch {}
    }
    return result;
  } finally {
    bitmaps.clear();
  }
}

export function bakeShadersForSvgExport(
  doc: DesignDocument,
  options?: ExportOptions
): Map<string, string> {
  const result = new Map<string, string>();
  if (typeof document === "undefined") return result;
  const scale = options?.scale || 1;
  const activePage = getActivePage(doc);
  const scene = compileRenderScene(doc, activePage.children);
  const indices = selectExportIndices(scene, options?.allowedElementIds);

  for (let i = 0; i < indices.length; i++) {
    const node = scene.nodes[indices[i]];
    if (!node || !node.shapePathD) continue;
    for (let fi = 0; fi < node.fills.length; fi++) {
      const fill = node.fills[fi];
      if (!fill || fill.enabled === false || fill.type !== "shader") continue;
      const dataUrl = renderShaderToDataUrl(
        fill,
        Math.max(1, Math.round(node.width * scale)),
        Math.max(1, Math.round(node.height * scale)),
        scene.shaders
      );
      if (dataUrl) result.set(`${node.id}:${fi}`, dataUrl);
    }
  }
  return result;
}

async function preloadSceneAssets(
  scene: RenderScene,
  bitmaps: BitmapCache,
  scale: number
): Promise<void> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }
  const jobs: Promise<void>[] = [];
  for (const [uri, rects] of scene.assetRectsByUri) {
    let maxEdge = 256;
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const w = (r.maxX - r.minX) * scale;
      const h = (r.maxY - r.minY) * scale;
      if (w > maxEdge) maxEdge = w;
      if (h > maxEdge) maxEdge = h;
    }
    jobs.push(bitmaps.preload(uri, maxEdge));
  }
  if (jobs.length > 0) await Promise.all(jobs);
}

export async function renderDocumentToCanvas2D(
  doc: DesignDocument,
  options?: ExportOptions
): Promise<HTMLCanvasElement | null> {
  if (typeof document === "undefined") return null;
  const scale = options?.scale || 1;
  const baked = await bakeCodeEmbedsForExport(doc, scale, options?.allowedElementIds);
  const activePage = getActivePage(baked.doc);
  const bounds: ExportBounds =
    options?.bounds || resolvePageExportBounds(baked.doc, activePage, { includeEffects: true });
  const scene = compileRenderScene(baked.doc, activePage.children);
  const indices = selectExportIndices(scene, options?.allowedElementIds);
  if (sceneRequiresSvgExportFallback(scene, indices)) return null;

  const width = Math.max(1, Math.round(bounds.width * scale));
  const height = Math.max(1, Math.round(bounds.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const bitmaps = new BitmapCache();
  try {
    await preloadSceneAssets(scene, bitmaps, scale);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    paintNodeList(ctx, indices, {
      scene,
      bitmaps,
      targetCanvas: canvas,
      tileOriginX: bounds.x,
      tileOriginY: bounds.y,
      worldScale: scale,
      skipSubpixelCull: true,
      disableLowLodDegrade: true
    });
    return canvas;
  } finally {
    bitmaps.clear();
  }
}

export function renderElementThumbnailToCanvas2D(
  doc: DesignDocument,
  el: DesignElement,
  canvas: HTMLCanvasElement,
  dpr = 1,
  onAsyncReady?: () => void
): () => void {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, rect.width || canvas.clientWidth || 96);
  const cssH = Math.max(1, rect.height || canvas.clientHeight || 72);
  const safeDpr = Math.max(1, Math.min(3, dpr || 1));
  const pw = Math.max(1, Math.round(cssW * safeDpr));
  const ph = Math.max(1, Math.round(cssH * safeDpr));
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;

  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};

  const bw = Math.max(1, el.width || 1);
  const bh = Math.max(1, el.height || 1);
  const fitScale = Math.min(pw / bw, ph / bh);
  const drawW = bw * fitScale;
  const drawH = bh * fitScale;
  const offsetX = (pw - drawW) / 2;
  const offsetY = (ph - drawH) / 2;
  const originX = (el.x || 0) - offsetX / fitScale;
  const originY = (el.y || 0) - offsetY / fitScale;

  const scene = compileRenderScene(doc, [el]);
  const indices = selectExportIndices(scene);
  const bitmaps = new BitmapCache();

  const draw = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    paintNodeList(ctx, indices, {
      scene,
      bitmaps,
      targetCanvas: canvas,
      tileOriginX: originX,
      tileOriginY: originY,
      worldScale: fitScale,
      skipSubpixelCull: true,
      disableLowLodDegrade: true
    });
  };

  let disposed = false;
  const unsub = bitmaps.onReady(() => {
    if (disposed) return;
    draw();
    onAsyncReady?.();
  });

  draw();

  return () => {
    disposed = true;
    unsub();
    bitmaps.clear();
  };
}
