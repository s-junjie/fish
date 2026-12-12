
import { DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import {
  DEFAULT_CANVAS_BACKGROUND,
  DEFAULT_SECTION_FILL_ON_DARK,
  DEFAULT_SECTION_FILL_ON_LIGHT,
  DEFAULT_TEXT_INK_ON_DARK,
  DEFAULT_TEXT_INK_ON_LIGHT
} from "../dsl/defaults";
import { topPaint } from "../dsl/paint-stack";
import { contrastRatio, parseColorAlpha } from "./color-utils";
import { elementAABB } from "./element-bounds";
import { identityMatrix, invert, multiply, transformPoint, translation, type Matrix2D } from "./matrix";
import { isContainer } from "./tree-query";
import { elementPivot, elementTransformMatrix } from "./transforms";

export function inkForBackground(background: string): string {
  return contrastRatio(background, DEFAULT_TEXT_INK_ON_DARK) > contrastRatio(background, DEFAULT_TEXT_INK_ON_LIGHT)
    ? DEFAULT_TEXT_INK_ON_DARK
    : DEFAULT_TEXT_INK_ON_LIGHT;
}

function opaqueFillOf(el: DesignElement): string | null {
  if (el.fillEnabled === false) return null;
  const paint = topPaint(el.fills);
  if (!paint || paint.type !== "solid") return null;
  if (paint.opacity !== undefined && paint.opacity < 1) return null;
  return parseColorAlpha(paint.color).alphaPct >= 100 ? paint.color : null;
}

function backgroundAt(elements: DesignElement[], point: { x: number; y: number }): string | null {
  function search(list: DesignElement[], parentM: Matrix2D): string | null {
    for (let i = list.length - 1; i >= 0; i--) {
      const el = list[i];
      if (el.visible === false) continue;
      const pivot = elementPivot(el);
      const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
      if (isContainer(el) && el.children && el.children.length > 0) {
        const childBackground = search(el.children, multiply(worldM, translation(el.x, el.y)));
        if (childBackground) return childBackground;
      }
      const local = invert(worldM);
      if (!local) continue;
      const p = transformPoint(local, point);
      const b = elementAABB(el);
      if (p.x < b.x || p.x > b.x + b.width || p.y < b.y || p.y > b.y + b.height) continue;
      const fill = opaqueFillOf(el);
      if (fill) return fill;
    }
    return null;
  }
  return search(elements, identityMatrix());
}

export function newTextInkAt(doc: DesignDocument, point: { x: number; y: number }): string {
  const page = getActivePage(doc);
  const canvas = page?.canvas ?? doc.canvas;
  const pageBackground =
    canvas?.background?.type === "solid" ? canvas.background.color : DEFAULT_CANVAS_BACKGROUND;
  return inkForBackground(backgroundAt(page?.children ?? [], point) ?? pageBackground);
}

export const newStrokeInkAt = newTextInkAt;

export function newSectionFill(doc: DesignDocument): string {
  const canvas = getActivePage(doc)?.canvas ?? doc.canvas;
  const background =
    canvas?.background?.type === "solid" ? canvas.background.color : DEFAULT_CANVAS_BACKGROUND;
  return inkForBackground(background) === DEFAULT_TEXT_INK_ON_DARK
    ? DEFAULT_SECTION_FILL_ON_DARK
    : DEFAULT_SECTION_FILL_ON_LIGHT;
}
