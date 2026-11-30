import type { DesignDocument } from "../core/dsl/types";
import { findThumbnailTargetFrame } from "../core/thumbnail-target";
import { buildThumbnailArt, type ThumbnailArt } from "./thumbnail-svg";

const THUMBNAIL_MAX_EDGE = 1600;
const THUMBNAIL_QUALITY = 0.8;
const THUMBNAIL_FORMATS = ["image/webp", "image/avif"] as const;

export interface ThumbnailSnapshot {
  uri: string;
  width: number;
  height: number;
}

interface CacheEntry extends ThumbnailSnapshot {
  frame: unknown;
  assets: unknown;
}

let cache: CacheEntry | null = null;
let chain: Promise<void> = Promise.resolve();

export function cachedThumbnailSnapshot(doc: DesignDocument): ThumbnailSnapshot | null {
  if (!cache) return null;
  const frame = findThumbnailTargetFrame(doc);
  if (!frame || frame !== cache.frame) return null;
  if (doc.assets !== cache.assets) return null;
  return { uri: cache.uri, width: cache.width, height: cache.height };
}

export function ensureThumbnailSnapshot(doc: DesignDocument): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  if (cachedThumbnailSnapshot(doc)) return Promise.resolve();
  const run = chain.then(() => (cachedThumbnailSnapshot(doc) ? undefined : encodeIntoCache(doc)));
  chain = run.catch(() => {});
  return run;
}

async function encodeIntoCache(doc: DesignDocument): Promise<void> {
  try {
    const art = await buildThumbnailArt(doc);
    if (!art) return;
    const uri = await rasterize(art);
    const frame = findThumbnailTargetFrame(doc);
    if (uri && frame) cache = { uri, width: art.width, height: art.height, frame, assets: doc.assets };
  } catch (err) {
    console.warn("FISH: thumbnail snapshot failed:", err);
  }
}

async function rasterize(art: ThumbnailArt): Promise<string | null> {
  const scale = Math.min(2, THUMBNAIL_MAX_EDGE / Math.max(art.width, art.height));
  const pixelWidth = Math.max(1, Math.round(art.width * scale));
  const pixelHeight = Math.max(1, Math.round(art.height * scale));

  const sized = withPixelSize(art.svg, pixelWidth, pixelHeight);
  const url = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = await decodeSvg(url);
    if (!image) return null;
    const canvas = document.createElement("canvas");
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, pixelWidth, pixelHeight);

    for (const type of THUMBNAIL_FORMATS) {
      const blob = await encode(canvas, type);
      if (blob && blob.type === type) return await blobToDataUri(blob);
    }

    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = art.background;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);
    ctx.restore();
    const jpeg = await encode(canvas, "image/jpeg");
    return jpeg && jpeg.type === "image/jpeg" ? await blobToDataUri(jpeg) : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, THUMBNAIL_QUALITY));
}

function decodeSvg(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok ? image : null);
    };
    image.onload = () => done(true);
    image.onerror = () => done(false);
    image.src = url;
    if (typeof image.decode === "function") {
      try {
        image.decode().then(
          () => done(true),
          () => done(false)
        );
      } catch {
      }
    }
  });
}

function withPixelSize(markup: string, width: number, height: number): string {
  return markup.replace(/<svg\b[^>]*>/, (tag) => {
    const attrs = tag
      .slice(4, -1)
      .replace(/\sstyle="[^"]*"/, "")
      .replace(/\swidth="[^"]*"/, "")
      .replace(/\sheight="[^"]*"/, "");
    return `<svg${attrs} width="${width}" height="${height}" style="display:block">`;
  });
}

async function blobToDataUri(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}
