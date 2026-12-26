import { DesignDocument } from "./dsl/types";
import { findPage, getActivePage, withActivePage } from "./dsl/document-ops";
import { resolvePageExportBounds } from "./geometry/page-bounds";
import { materializeDocument } from "./assets/asset-source";
import {
  bakeBackdropsForSvgExport,
  bakeHtmlEmbedsForExport,
  bakeShadersForSvgExport,
  canExportDocumentWithCanvas2D,
  renderDocumentToCanvas2D
} from "./engine/canvas2d-export";
import { serializeDocumentToSvgString } from "./export-svg-serialize";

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
  mimeType?: "image/png" | "image/webp" | "image/jpeg";
  quality?: number;
}

export function resolveExportDocument(doc: DesignDocument, pageId?: string): DesignDocument | null {
  if (!pageId) return doc;
  const page = findPage(doc, pageId);
  return page ? withActivePage(doc, page.id) : null;
}

function makeCanvas(bounds: ExportBounds, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bounds.width * scale));
  canvas.height = Math.max(1, Math.round(bounds.height * scale));
  return canvas;
}

async function rasterizeSvgString(
  svgStr: string,
  bounds: ExportBounds,
  scale: number
): Promise<HTMLCanvasElement> {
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
    if (!ctx) throw new Error("Failed to get 2D canvas context");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

async function renderExportCanvas(
  doc: DesignDocument,
  options?: ExportOptions
): Promise<HTMLCanvasElement> {
  const direct = await renderDocumentToCanvas2D(doc, options);
  if (direct) return direct;
  const scale = options?.scale || 1;
  const bounds = options?.bounds || resolvePageExportBounds(doc, getActivePage(doc), { includeEffects: true });
  const bakedShaders = bakeShadersForSvgExport(doc, { ...options, bounds, scale });
  const svgStr = serializeDocumentToSvgString(doc, { ...options, bounds, scale }, { bakedShaders });
  return rasterizeSvgString(svgStr, bounds, scale);
}

export { canExportDocumentWithCanvas2D };

export async function exportCanvasAsDataUrl(
  doc: DesignDocument,
  _container: HTMLElement | null = null,
  options?: ExportOptions
): Promise<string> {
  const materialized = await materializeDocument(doc);
  const canvas = await renderExportCanvas(materialized, options);
  const mime = options?.mimeType ?? "image/png";
  if (mime === "image/webp") {
    const webp = canvas.toDataURL("image/webp", options?.quality ?? 0.85);
    if (webp.startsWith("data:image/webp")) return webp;
    return canvas.toDataURL("image/png");
  }
  if (mime === "image/jpeg") {
    return canvas.toDataURL("image/jpeg", options?.quality ?? 0.85);
  }
  return canvas.toDataURL("image/png");
}

export async function exportCanvasAsSvgString(
  doc: DesignDocument,
  _container: HTMLElement | null = null,
  options?: ExportOptions
): Promise<string> {
  const materialized = await materializeDocument(doc);
  const scale = options?.scale || 1;
  const [bakedHtml, bakedBackdrops] = await Promise.all([
    bakeHtmlEmbedsForExport(materialized, scale, options?.allowedElementIds),
    bakeBackdropsForSvgExport(materialized, options)
  ]);
  const bakedShaders = bakeShadersForSvgExport(materialized, options);
  return serializeDocumentToSvgString(bakedHtml.doc, options, {
    bakedBackdrops,
    bakedHtmlEmbeds: bakedHtml.bakedUris,
    bakedShaders
  });
}

export async function exportCanvasAsSvgBlob(
  doc: DesignDocument,
  _container: HTMLElement | null = null,
  options?: ExportOptions
): Promise<Blob> {
  const markup = await exportCanvasAsSvgString(doc, null, options);
  return new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
}

export async function exportCanvasAsBlob(
  doc: DesignDocument,
  _container: HTMLElement | null = null,
  options?: ExportOptions,
  mimeType: string = "image/png",
  quality: number = 1.0
): Promise<Blob> {
  const materialized = await materializeDocument(doc);
  const canvas = await renderExportCanvas(materialized, options);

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
