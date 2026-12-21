import { DesignDocument } from "./dsl/types";
import { findPage, getActivePage, withActivePage } from "./dsl/document-ops";
import { resolvePageExportBounds } from "./geometry/page-bounds";
import { convertForeignObjectsToSvg } from "./export-text";
import { EXPORT_CHROME_SELECTOR } from "./chrome-markers";
import { bakeTiltedElements } from "./export-tilt";
import { injectFontFaces, pruneUnusedDefs } from "./export-defs";
import { inlineExternalImages } from "./export-images";
import { bakeHtmlEmbeds } from "./export-html-embed";
import { restoreSourceUris } from "./assets/render-uri";
import { materializeDocument } from "./assets/asset-source";
import { wrapLinkedElements } from "./export-links";
import { INTERACTION_ATTRIBUTE } from "./dsl/interactions";
import {
  allowedIdsForBucket,
  BackdropPlan,
  BackdropTarget,
  deviceMatrix,
  extractBackdropTargets,
  insertBakedBackdrops,
  planBackdropLayers,
  scaledCanvasFilter,
  supportsCanvasFilter,
  targetClipPath
} from "./export-backdrop";

export { convertForeignObjectsToSvg };

export interface ExportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExportOptions {
  scale?: number;
  bounds?: ExportBounds;
  allowedElementIds?: Set<string>;
  pageId?: string;
}

export function resolveExportDocument(doc: DesignDocument, pageId?: string): DesignDocument | null {
  if (!pageId) return doc;
  const page = findPage(doc, pageId);
  return page ? withActivePage(doc, page.id) : null;
}

export interface BakedBackdrop {
  uri: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreparedSvg {
  svg: SVGSVGElement;
  plan: BackdropPlan | null;
}

export interface RasterizedExport {
  canvas: HTMLCanvasElement;
  backdrops: Map<string, BakedBackdrop>;
}

export async function prepareSvgForExport(
  sourceSvg: SVGSVGElement,
  doc: DesignDocument,
  bounds: ExportBounds,
  scale: number = 1,
  allowedElementIds?: Set<string>
): Promise<PreparedSvg> {
  const clone = sourceSvg.cloneNode(true) as SVGSVGElement;
  restoreSourceUris(clone, doc);
  clone.removeAttribute("style");
  for (const stage of Array.from(clone.querySelectorAll("[data-stage-transform='true']"))) {
    stage.replaceWith(...Array.from(stage.childNodes));
  }
  clone.removeAttribute("class");
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(bounds.width * scale));
  clone.setAttribute("height", String(bounds.height * scale));
  clone.setAttribute("viewBox", `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`);

  const overlays = clone.querySelectorAll(EXPORT_CHROME_SELECTOR);
  overlays.forEach((el) => el.remove());

  if (allowedElementIds && allowedElementIds.size > 0) {
    retainSelection(clone, allowedElementIds);
  }

  for (const g of Array.from(clone.querySelectorAll("[data-shadow-chain]"))) {
    const chain = g.getAttribute("data-shadow-chain");
    if (chain) g.setAttribute("filter", chain);
  }

  const targets = extractBackdropTargets(clone);
  injectFontFaces(clone, doc);

  convertForeignObjectsToSvg(clone, doc);
  pruneUnusedDefs(clone);

  await bakeHtmlEmbeds(clone, doc, scale);

  await inlineExternalImages(clone, doc);

  await bakeTiltedElements(clone, doc, scale);

  const plan = targets.length > 0 ? planBackdropLayers(clone, targets) : null;
  wrapLinkedElements(clone);
  return { svg: clone, plan: plan && supportsCanvasFilter() ? plan : null };
}

const SELF_PAINT_ATTRS = ["filter", "opacity", "mask", "style", "data-shadow-chain", "data-shadow-reach"];

interface LayerScope {
  buckets: Map<string, number>;
  layer: number;
}

function retainSelection(
  clone: SVGSVGElement,
  allowedElementIds: Set<string>,
  scope?: LayerScope
): void {
  const isKept = (el: Element): boolean => {
    const id = el.getAttribute("data-element-id");
    if (!id) return false;
    return scope ? scope.buckets.get(id) === scope.layer : allowedElementIds.has(id);
  };

  const survives = (el: Element): boolean => {
    if (scope) {
      for (let node: Element | null = el; node; node = node.parentElement) {
        if (node.hasAttribute("data-element-id")) return isKept(node);
      }
      return false;
    }
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (isKept(node)) return true;
    }
    return false;
  };

  const holdsSurvivor = (el: Element): boolean =>
    survives(el) || Array.from(el.querySelectorAll("[data-element-id]")).some(isKept);

  const stripPaint = (el: Element): void => {
    for (const child of Array.from(el.children)) {
      if (survives(child)) continue;
      if (!holdsSurvivor(child)) {
        child.remove();
        continue;
      }
      if (child.hasAttribute("data-element-id")) {
        for (const name of SELF_PAINT_ATTRS) child.removeAttribute(name);
      }
      stripPaint(child);
    }
  };

  for (const g of Array.from(clone.querySelectorAll("[data-element-id]"))) {
    if (survives(g)) continue;
    if (!holdsSurvivor(g)) {
      g.remove();
      continue;
    }
    for (const name of SELF_PAINT_ATTRS) g.removeAttribute(name);
    stripPaint(g);
    g.removeAttribute("data-element-id");
    g.removeAttribute(INTERACTION_ATTRIBUTE);
  }
}

export async function rasterizeSvg(
  svg: SVGSVGElement,
  bounds: ExportBounds,
  scale: number
): Promise<HTMLCanvasElement> {
  const serializer = new XMLSerializer();
  const svgStr = serializer.serializeToString(svg);
  const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const blobUrl = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (e) => reject(e);
      img.src = blobUrl;
    });

    const canvas = makeCanvas(bounds, scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to get 2D canvas context");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return canvas;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export async function renderSvgToCanvas(
  prepared: PreparedSvg,
  bounds: ExportBounds,
  scale: number
): Promise<RasterizedExport> {
  if (!prepared.plan) {
    return { canvas: await rasterizeSvg(prepared.svg, bounds, scale), backdrops: new Map() };
  }
  return await rasterizeLayered(prepared, bounds, scale, prepared.plan);
}

async function rasterizeLayered(
  prepared: PreparedSvg,
  bounds: ExportBounds,
  scale: number,
  plan: BackdropPlan
): Promise<RasterizedExport> {
  const width = Math.round(bounds.width * scale);
  const height = Math.round(bounds.height * scale);
  const acc = makeCanvas(bounds, scale);
  const ctx = acc.getContext("2d");
  if (!ctx) throw new Error("Failed to get 2D canvas context");
  const backdrops = new Map<string, BakedBackdrop>();

  ctx.drawImage(await rasterizeSvg(await layerSvg(prepared.svg, plan, 0), bounds, scale), 0, 0);

  for (let i = 0; i < plan.targets.length; i++) {
    const target = plan.targets[i];
    paintBackdrop(ctx, acc, target, bounds, scale);
    backdrops.set(target.id, captureBackdrop(ctx, target, bounds, scale));
    ctx.drawImage(
      await rasterizeSvg(await layerSvg(prepared.svg, plan, i + 1), bounds, scale),
      0,
      0
    );
  }

  return { canvas: acc, backdrops };
}

async function layerSvg(
  base: SVGSVGElement,
  plan: BackdropPlan,
  layer: number
): Promise<SVGSVGElement> {
  const clone = base.cloneNode(true) as SVGSVGElement;
  retainSelection(clone, allowedIdsForBucket(plan, layer), { buckets: plan.buckets, layer });
  return clone;
}

function paintBackdrop(
  ctx: CanvasRenderingContext2D,
  acc: HTMLCanvasElement,
  target: BackdropTarget,
  bounds: ExportBounds,
  scale: number
): void {
  const width = acc.width;
  const height = acc.height;

  const temp = makeCanvas(bounds, scale);
  const tctx = temp.getContext("2d");
  if (!tctx) return;
  tctx.filter = scaledCanvasFilter(target.filter, scale);
  tctx.drawImage(acc, 0, 0);
  tctx.filter = "none";

  const matrix = deviceMatrix(target, bounds.x, bounds.y, scale);
  const path = targetClipPath(target);

  ctx.save();
  ctx.setTransform(matrix);
  ctx.clip(path);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(temp, 0, 0);
  ctx.restore();
}

function captureBackdrop(
  ctx: CanvasRenderingContext2D,
  target: BackdropTarget,
  bounds: ExportBounds,
  scale: number
): BakedBackdrop {
  const matrix = deviceMatrix(target, bounds.x, bounds.y, 1);
  const corners = [
    [0, 0],
    [target.width, 0],
    [target.width, target.height],
    [0, target.height]
  ].map(([x, y]) => ({
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f
  }));
  const minX = Math.min(...corners.map((p) => p.x));
  const minY = Math.min(...corners.map((p) => p.y));
  const boxW = Math.max(1, Math.max(...corners.map((p) => p.x)) - minX);
  const boxH = Math.max(1, Math.max(...corners.map((p) => p.y)) - minY);

  const out = document.createElement("canvas");
  out.width = Math.ceil(boxW);
  out.height = Math.ceil(boxH);
  const octx = out.getContext("2d");
  if (!octx) return { uri: "", x: minX, y: minY, width: boxW, height: boxH };
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = "high";
  octx.drawImage(
    ctx.canvas,
    minX * scale,
    minY * scale,
    boxW * scale,
    boxH * scale,
    0,
    0,
    out.width,
    out.height
  );

  return { uri: out.toDataURL("image/png"), x: minX, y: minY, width: boxW, height: boxH };
}

function makeCanvas(bounds: ExportBounds, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bounds.width * scale));
  canvas.height = Math.max(1, Math.round(bounds.height * scale));
  return canvas;
}

interface PreparedExport {
  prepared: PreparedSvg;
  bounds: ExportBounds;
  scale: number;
}

async function prepareExport(
  doc: DesignDocument,
  container: HTMLElement | null,
  options?: ExportOptions
): Promise<PreparedExport> {
  doc = await materializeDocument(doc);
  if (!container) throw new Error("Canvas container element is required");
  const svgEl = container.querySelector("svg");
  if (!svgEl) throw new Error("SVG element not found in canvas container");

  const scale = options?.scale || 1;
  const activePage = getActivePage(doc);
  const bounds: ExportBounds =
    options?.bounds || resolvePageExportBounds(doc, activePage, { includeEffects: true });

  const prepared = await prepareSvgForExport(svgEl, doc, bounds, scale, options?.allowedElementIds);
  return {
    prepared,
    bounds,
    scale
  };
}

export async function exportCanvasAsDataUrl(
  doc: DesignDocument,
  container: HTMLElement | null,
  options?: ExportOptions
): Promise<string> {
  const { prepared, bounds, scale } = await prepareExport(doc, container, options);
  const { canvas } = await renderSvgToCanvas(prepared, bounds, scale);
  return canvas.toDataURL("image/png");
}

export async function exportCanvasAsSvgString(
  doc: DesignDocument,
  container: HTMLElement | null,
  options?: ExportOptions
): Promise<string> {
  const { prepared, bounds, scale } = await prepareExport(doc, container, options);
  if (prepared.plan) {
    const { backdrops } = await renderSvgToCanvas(prepared, bounds, scale);
    insertBakedBackdrops(prepared.svg, prepared.plan, backdrops, bounds.x, bounds.y);
  }
  return new XMLSerializer().serializeToString(prepared.svg);
}

export async function exportCanvasAsSvgBlob(
  doc: DesignDocument,
  container: HTMLElement | null,
  options?: ExportOptions
): Promise<Blob> {
  const markup = await exportCanvasAsSvgString(doc, container, options);
  return new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
}

export async function exportCanvasAsBlob(
  doc: DesignDocument,
  container: HTMLElement | null,
  options?: ExportOptions,
  mimeType: string = "image/png",
  quality: number = 1.0
): Promise<Blob> {
  const { prepared, bounds, scale } = await prepareExport(doc, container, options);
  const { canvas } = await renderSvgToCanvas(prepared, bounds, scale);

  let target = canvas;
  if (mimeType === "image/jpeg") {
    const matted = document.createElement("canvas");
    matted.width = canvas.width;
    matted.height = canvas.height;
    const ctx = matted.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, matted.width, matted.height);
      ctx.drawImage(canvas, 0, 0);
      target = matted;
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    target.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas toBlob produced null"));
      },
      mimeType,
      quality
    );
  });
}

export async function withPngDensity(blob: Blob, scale: number): Promise<Blob> {
  if (scale <= 1) return blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const isPng =
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  if (!isPng) return blob;

  let off = 8;
  const chunks: { type: string; start: number; end: number }[] = [];
  let ihdrEnd = -1;
  let existingPhys = -1;
  while (off + 8 <= bytes.length) {
    const len = ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    const end = off + 8 + len + 4;
    if (type === "IHDR") ihdrEnd = end;
    if (type === "pHYs") existingPhys = off;
    chunks.push({ type, start: off, end });
    if (type === "IEND" || end > bytes.length) break;
    off = end;
  }
  if (ihdrEnd < 0) return blob;

  const ppu = Math.round(2835 * scale);
  const data = new Uint8Array(9);
  data[0] = (ppu >>> 24) & 0xff;
  data[1] = (ppu >>> 16) & 0xff;
  data[2] = (ppu >>> 8) & 0xff;
  data[3] = ppu & 0xff;
  data[4] = (ppu >>> 24) & 0xff;
  data[5] = (ppu >>> 16) & 0xff;
  data[6] = (ppu >>> 8) & 0xff;
  data[7] = ppu & 0xff;
  data[8] = 1;

  const chunk = new Uint8Array(21);
  chunk[0] = 0; chunk[1] = 0; chunk[2] = 0; chunk[3] = 9;
  chunk[4] = 0x70; chunk[5] = 0x48; chunk[6] = 0x59; chunk[7] = 0x73;
  chunk.set(data, 8);
  const crc = pngCrc32(chunk.subarray(4, 17));
  chunk[17] = (crc >>> 24) & 0xff;
  chunk[18] = (crc >>> 16) & 0xff;
  chunk[19] = (crc >>> 8) & 0xff;
  chunk[20] = crc & 0xff;

  const parts: Uint8Array[] = [bytes.subarray(0, 8), bytes.subarray(8, ihdrEnd), chunk];
  for (const c of chunks) {
    if (c.type === "IHDR" || c.start === existingPhys) continue;
    parts.push(bytes.subarray(c.start, c.end));
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return new Blob([out], { type: "image/png" });
}

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function pngCrc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = PNG_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
