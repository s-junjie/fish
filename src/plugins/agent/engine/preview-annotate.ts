import type { DesignDocument, DesignElement, Page } from "../../../core/dsl/types";
import { findElementById, measureElement } from "../../_host";

export interface PreviewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreviewAnnotationBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreviewAnnotationResult {
  dataUrl: string;
  applied: boolean;
}

const MAX_ANNOTATIONS = 24;
const DEFAULT_ANNOTATION_DEPTH = 1;
const MAX_ANNOTATION_DEPTH = 4;
const BOX_EDGE = "rgba(27, 114, 255, 0.85)";
const PILL_FILL = "rgba(30, 30, 30, 0.88)";
const PILL_EDGE = "rgba(27, 114, 255, 0.9)";
const PILL_INK = "#E0E0E0";

function isVisibleElement(el: DesignElement): boolean {
  return (el as { visible?: boolean }).visible !== false && el.width > 0 && el.height > 0;
}

function directChildrenOf(el: DesignElement | undefined): DesignElement[] {
  const children = (el as { children?: DesignElement[] } | undefined)?.children;
  return Array.isArray(children) ? children : [];
}

export function collectPreviewAnnotationBoxes(
  doc: DesignDocument,
  exportPage: Page,
  bounds: PreviewBounds,
  elementId?: string,
  depth = DEFAULT_ANNOTATION_DEPTH
): PreviewAnnotationBox[] {
  const maxDepth = Math.max(0, Math.min(MAX_ANNOTATION_DEPTH, Math.trunc(depth)));
  const out: PreviewAnnotationBox[] = [];
  const seen = new Set<string>();
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;

  const add = (el: DesignElement): boolean => {
    if (out.length >= MAX_ANNOTATIONS) return false;
    if (!el.id || seen.has(el.id)) return true;
    seen.add(el.id);
    const measured = measureElement(doc, el.id) ?? {
      x: el.x,
      y: el.y,
      width: el.width,
      height: el.height
    };
    if (measured.width <= 0 || measured.height <= 0) return true;
    if (
      measured.x + measured.width < bounds.x ||
      measured.y + measured.height < bounds.y ||
      measured.x > right ||
      measured.y > bottom
    ) {
      return true;
    }
    out.push({
      id: el.id,
      x: measured.x,
      y: measured.y,
      width: measured.width,
      height: measured.height
    });
    return out.length < MAX_ANNOTATIONS;
  };

  const walk = (el: DesignElement, level: number, cap: number): void => {
    if (!add(el)) return;
    if (level >= cap) return;
    for (const child of directChildrenOf(el).filter(isVisibleElement)) {
      if (out.length >= MAX_ANNOTATIONS) return;
      walk(child, level + 1, cap);
    }
  };

  if (elementId) {
    const target = findElementById(exportPage.children ?? [], elementId);
    if (target) {
      const kids = directChildrenOf(target).filter(isVisibleElement);
      if (kids.length === 0) add(target);
      else {
        for (const kid of kids) {
          if (out.length >= MAX_ANNOTATIONS) break;
          walk(kid, 1, maxDepth);
        }
      }
    }
    return out;
  }

  const top = (exportPage.children ?? []).filter(isVisibleElement);
  if (top.length === 1) {
    walk(top[0], 0, maxDepth);
    return out;
  }
  for (const el of top) {
    if (out.length >= MAX_ANNOTATIONS) break;
    walk(el, 0, Math.max(0, maxDepth - 1));
  }
  return out;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function intersects(a: PixelRect, b: PixelRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export async function annotatePreviewDataUrl(
  dataUrl: string,
  boxes: readonly PreviewAnnotationBox[],
  bounds: PreviewBounds,
  scale: number
): Promise<PreviewAnnotationResult> {
  const unchanged: PreviewAnnotationResult = { dataUrl, applied: false };
  if (boxes.length === 0 || typeof document === "undefined" || typeof Image === "undefined") {
    return unchanged;
  }
  const img = await loadImage(dataUrl);
  if (!img || !img.width || !img.height) return unchanged;
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return unchanged;

  ctx.drawImage(img, 0, 0);
  const effScaleX = bounds.width > 0 ? img.width / bounds.width : scale;
  const effScaleY = bounds.height > 0 ? img.height / bounds.height : scale;
  const fontSize = Math.max(10, Math.min(13, Math.round(Math.min(img.width, img.height) * 0.018)));
  const pillH = fontSize + 6;
  const padX = 5;
  ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textBaseline = "middle";

  const pixelBoxes = boxes.map((box) => ({
    id: box.id,
    px: Math.round((box.x - bounds.x) * effScaleX),
    py: Math.round((box.y - bounds.y) * effScaleY),
    pw: Math.max(1, Math.round(box.width * effScaleX)),
    ph: Math.max(1, Math.round(box.height * effScaleY))
  }));
  const boxRects: PixelRect[] = pixelBoxes.map((b) => ({ x: b.px, y: b.py, w: b.pw, h: b.ph }));
  const placed: PixelRect[] = [];
  const clampX = (v: number, w: number) => Math.max(2, Math.min(Math.max(2, img.width - w - 2), v));
  const clampY = (v: number) => Math.max(2, Math.min(Math.max(2, img.height - pillH - 2), v));

  for (let i = 0; i < pixelBoxes.length; i += 1) {
    const { id, px, py, pw, ph } = pixelBoxes[i];

    ctx.save();
    ctx.strokeStyle = BOX_EDGE;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 2]);
    ctx.strokeRect(px + 0.5, py + 0.5, Math.max(0, pw - 1), Math.max(0, ph - 1));
    ctx.restore();

    const label = `#${id.length > 24 ? `${id.slice(0, 23)}…` : id}`;
    const pillW = Math.ceil(ctx.measureText(label).width) + padX * 2;
    const candidates: PixelRect[] = [
      { x: clampX(px, pillW), y: clampY(py - pillH - 2), w: pillW, h: pillH },
      { x: clampX(px, pillW), y: clampY(py + ph + 2), w: pillW, h: pillH },
      { x: clampX(px + 2, pillW), y: clampY(py + 2), w: pillW, h: pillH }
    ];
    const otherBoxes = boxRects.filter((_, idx) => idx !== i);
    const clearOfPills = (rect: PixelRect) => !placed.some((p) => intersects(rect, p));
    const clearOfContent = (rect: PixelRect) =>
      !intersects(rect, boxRects[i]) && !otherBoxes.some((b) => intersects(rect, b));
    const chosen =
      candidates.find((rect) => clearOfPills(rect) && clearOfContent(rect)) ??
      candidates.find(clearOfPills) ??
      candidates[candidates.length - 1];
    placed.push(chosen);

    ctx.fillStyle = PILL_FILL;
    ctx.fillRect(chosen.x, chosen.y, pillW, pillH);
    ctx.strokeStyle = PILL_EDGE;
    ctx.lineWidth = 1;
    ctx.strokeRect(chosen.x + 0.5, chosen.y + 0.5, pillW - 1, pillH - 1);
    ctx.fillStyle = PILL_INK;
    ctx.fillText(label, chosen.x + padX, chosen.y + pillH / 2);
  }

  const webp = canvas.toDataURL("image/webp", 0.85);
  if (webp.startsWith("data:image/webp")) {
    return { dataUrl: webp, applied: true };
  }
  return { dataUrl: canvas.toDataURL("image/png"), applied: true };
}
