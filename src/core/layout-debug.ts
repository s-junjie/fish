import { type ContainerElement, type DesignDocument, type DesignElement } from "./dsl/types";
import { getActivePage } from "./dsl/document-ops";
import { elementAABB } from "./geometry/element-bounds";
import { measureDocument, type MeasuredNode } from "./measure";
import type { Rect } from "./geometry/bounds";
import { resolveContentInsets } from "./layout/box";
import { layoutOf } from "./dsl/layout-flat";
import { scrollsAxis, type OverflowFields } from "./dsl/overflow";

export interface LayoutDebugEntry {
  id: string;
  name: string;
  type: DesignElement["type"];
  x: number;
  y: number;
  width: number;
  height: number;
  mode: "flex" | "grid";
  direction?: string;
  childCount: number;
  content: Rect;
  contentBoxHeight: number;
  delta: number;
  overflow: boolean;
}

const isInFlow = (el: DesignElement): boolean =>
  el.visible !== false && el.position !== "absolute";

function unionOf(boxes: Rect[]): Rect | null {
  if (boxes.length === 0) return null;
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.width));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function collect(
  list: readonly DesignElement[],
  originX: number,
  originY: number,
  boxes: Map<string, MeasuredNode>,
  out: LayoutDebugEntry[]
): void {
  for (const el of list) {
    const local = elementAABB(el);
    const x = local.x + originX;
    const y = local.y + originY;
    const stack = el.type === "frame" || el.type === "component" ? el : null;
    const mode = stack ? layoutOf(stack)?.mode : undefined;

    if (stack && (mode === "flex" || mode === "grid")) {
      const children = (stack.children ?? []).filter(isInFlow);
      const content = unionOf(
        children.map((c) => {
          const m = boxes.get(c.id);
          const b = m ? { x: m.x, y: m.y, width: m.width, height: m.height } : elementAABB(c);
          return { x: b.x + originX, y: b.y + originY, width: b.width, height: b.height };
        })
      );
      if (content) {
        const [padTop, , padBottom] = resolveContentInsets(stack, layoutOf(stack)?.padding);
        const contentBoxHeight = local.height - padTop - padBottom;
        const delta = content.height - contentBoxHeight;
        const scrollsY = scrollsAxis(stack as unknown as OverflowFields, "y");
        out.push({
          id: el.id,
          name: el.name || el.id,
          type: el.type,
          x,
          y,
          width: local.width,
          height: local.height,
          mode,
          direction: layoutOf(stack)?.direction,
          childCount: children.length,
          content,
          contentBoxHeight,
          delta: Math.round(delta * 100) / 100,
          overflow: delta > 2 && !scrollsY
        });
      }
    }

    if (el.type === "frame" || el.type === "component" || el.type === "componentSet") {
      collect((el as ContainerElement).children ?? [], x, y, boxes, out);
    }
  }
}

export function layoutDebug(doc: DesignDocument, options?: { pageId?: string }): LayoutDebugEntry[] {
  const boxes = new Map(measureDocument(doc).map((m) => [m.id, m]));
  const out: LayoutDebugEntry[] = [];
  const pages = doc.pages && doc.pages.length > 0 ? doc.pages : [getActivePage(doc)];
  const pageId = options?.pageId;
  for (const page of pages) {
    if (pageId && page.id !== pageId) continue;
    collect(page.children || [], 0, 0, boxes, out);
  }
  return out;
}

export function layoutDefects(doc: DesignDocument, options?: { pageId?: string }): LayoutDebugEntry[] {
  return layoutDebug(doc, options).filter((e) => e.overflow);
}
