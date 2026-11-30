import type { AutoLayoutFields, DesignElement, TextElement } from "../dsl/types";
import { isInFlow, layoutOf } from "../dsl/layout-flat";
import { findParentById } from "../geometry/tree-ops";
import { resolveTextSizing } from "./text-sizing";

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function isTextInAutoLayout(elements: DesignElement[], el: DesignElement): boolean {
  const parent = findParentById(elements, el.id);
  return Boolean(parent && layoutOf(parent as AutoLayoutFields) && isInFlow(el));
}

export function anchorTextBoxRightEdge(prev: TextElement, next: TextElement): TextElement {
  if (next.onPath?.pathId || next.style?.align !== "right") return next;
  const dw = prev.width - next.width;
  const dh = prev.height - next.height;
  if (dw === 0 && (!next.rotation || dh === 0)) return next;
  const rot = next.rotation || 0;
  if (!rot) {
    const x = round2(prev.x + prev.width - next.width);
    return x === next.x ? next : { ...next, x };
  }
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const x = round2(prev.x + (dw * (1 + cos) + dh * sin) / 2);
  const y = round2(prev.y + (dw * sin + dh * (1 - cos)) / 2);
  return x === next.x && y === next.y ? next : { ...next, x, y };
}

export function resolveTextEditBox(
  prev: TextElement,
  next: TextElement,
  inAutoLayout: boolean
): TextElement {
  if (inAutoLayout || next.onPath?.pathId) return next;
  return anchorTextBoxRightEdge(prev, resolveTextSizing(next, null));
}
