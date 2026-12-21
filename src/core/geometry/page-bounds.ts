import type { DesignDocument, DesignElement, Effect, InstanceElement, Page } from "../dsl/types";
import { transformBoundsToAABB, type Rect } from "./bounds";
import { contentBounds, elementAABB, isLineElement } from "./element-bounds";
import { identityMatrix, multiply, transformPoint, translation, type Matrix2D } from "./matrix";
import { tiltProjectedAABB } from "./projection";
import { dropShadowReach } from "./shadow-reach";
import { elementPivot, elementTransformMatrix } from "./transforms";
import { isContainer } from "./tree-ops";
import { findMasterComponent } from "../interactions/component-inventory";
import { resolveInstanceBox } from "../interactions/instance-inherit";

export const EMPTY_CANVAS_FALLBACK = { width: 1280, height: 720 } as const;

export interface PageExportBoundsOptions {
  emptyFallback?: { width: number; height: number };
  padding?: number;
  includeEffects?: boolean;
}

export function hasExplicitCanvasSize(
  canvas: { width?: number; height?: number } | undefined
): canvas is { width: number; height: number } {
  return (
    typeof canvas?.width === "number" &&
    Number.isFinite(canvas.width) &&
    canvas.width > 0 &&
    typeof canvas?.height === "number" &&
    Number.isFinite(canvas.height) &&
    canvas.height > 0
  );
}

export function formatCanvasSizeLabel(
  canvas: { width?: number; height?: number } | undefined
): string {
  return hasExplicitCanvasSize(canvas) ? `canvas ${canvas.width}×${canvas.height}` : "canvas infinite";
}

function paintedEffects(doc: DesignDocument, el: DesignElement): Effect[] {
  if (el.type !== "instance") return el.effects ?? [];
  const master = el.componentId ? findMasterComponent(doc, el.componentId) : null;
  return master ? resolveInstanceBox(el as InstanceElement, master).effects : el.effects ?? [];
}

export function effectsReach(doc: DesignDocument, el: DesignElement): number {
  let reach = 0;
  for (const ef of paintedEffects(doc, el)) {
    if (!ef || ef.enabled === false) continue;
    if (ef.type === "drop-shadow") {
      reach = Math.max(reach, dropShadowReach(ef));
    } else if (ef.type === "layer-blur") {
      reach = Math.max(reach, Math.max(0, ef.blur ?? 0) * 3);
    }
  }
  return reach;
}

function unionRect(a: Rect | null, b: Rect): Rect {
  if (!a) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y
  };
}

function contentBoundsWithEffects(
  doc: DesignDocument,
  elements: readonly DesignElement[]
): Rect | null {
  const walk = (list: readonly DesignElement[], parentM: Matrix2D, box: Rect | null): Rect | null => {
    for (const el of list) {
      if (el.visible === false) continue;
      const pivot = elementPivot(el);
      const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
      let own: Rect;
      if (isLineElement(el)) {
        const p = transformPoint(worldM, { x: el.x, y: el.y });
        const q = transformPoint(worldM, { x: el.x + el.dx, y: el.y + el.dy });
        own = {
          x: Math.min(p.x, q.x),
          y: Math.min(p.y, q.y),
          width: Math.abs(q.x - p.x),
          height: Math.abs(q.y - p.y)
        };
      } else {
        own = transformBoundsToAABB(elementAABB(el), worldM)!;
      }
      const reach = effectsReach(doc, el);
      if (reach > 0) {
        own = {
          x: own.x - reach,
          y: own.y - reach,
          width: own.width + reach * 2,
          height: own.height + reach * 2
        };
      }
      if (!isLineElement(el) && (el.rotateX || el.rotateY)) {
        const tilt = tiltProjectedAABB(el);
        if (tilt) {
          const worldTilt = transformBoundsToAABB(tilt, worldM);
          if (worldTilt) own = unionRect(own, worldTilt);
        }
      }
      box = unionRect(box, own);
      if (isContainer(el)) {
        box = walk(el.children || [], multiply(worldM, translation(el.x, el.y)), box);
      }
    }
    return box;
  };
  return walk(elements, identityMatrix(), null);
}

export function resolvePageExportBounds(
  doc: DesignDocument,
  page: Page,
  options?: PageExportBoundsOptions
): Rect {
  if (hasExplicitCanvasSize(page.canvas)) {
    return { x: 0, y: 0, width: page.canvas.width, height: page.canvas.height };
  }
  if (hasExplicitCanvasSize(doc.canvas)) {
    return { x: 0, y: 0, width: doc.canvas.width, height: doc.canvas.height };
  }

  const elements = page.children || [];
  const box = options?.includeEffects
    ? contentBoundsWithEffects(doc, elements)
    : contentBounds(elements);

  if (!box) {
    const fallback = options?.emptyFallback ?? EMPTY_CANVAS_FALLBACK;
    return { x: 0, y: 0, width: Math.max(1, fallback.width), height: Math.max(1, fallback.height) };
  }

  const padding = options?.padding;
  if (typeof padding === "number" && Number.isFinite(padding) && padding > 0) {
    const minX = Math.floor(box.x - padding);
    const minY = Math.floor(box.y - padding);
    const maxX = Math.ceil(box.x + box.width + padding);
    const maxY = Math.ceil(box.y + box.height + padding);
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY)
    };
  }

  return {
    x: box.x,
    y: box.y,
    width: Math.max(1, box.width),
    height: Math.max(1, box.height)
  };
}
