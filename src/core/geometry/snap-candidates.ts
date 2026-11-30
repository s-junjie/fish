import type { DesignElement } from "../dsl/types";
import { findParentById, isContainer } from "./tree-query";
import { elementWorldAABB } from "./tree-hit";
import { isElementInViewport, type ViewportBox } from "./cull";

export function snapCandidates(
  page: DesignElement[],
  draggedIds: ReadonlySet<string>,
  excludedIds: ReadonlySet<string>,
  viewport: ViewportBox | null
): DesignElement[] {
  const out: DesignElement[] = [];

  const allowedParents = new Set<string>();
  for (const id of draggedIds) {
    let parent = findParentById(page, id);
    while (parent) {
      allowedParents.add(parent.id);
      parent = findParentById(page, parent.id);
    }
  }

  const walk = (list: DesignElement[], parentId: string | null, ox: number, oy: number) => {
    if (parentId !== null && !allowedParents.has(parentId)) return;
    for (const el of list) {
      if (el.visible === false) continue;
      if (draggedIds.has(el.id) || excludedIds.has(el.id)) continue;
      const box = elementWorldAABB(el, ox, oy);
      if (viewport && !isElementInViewport(box, viewport)) continue;
      const line = el as DesignElement & { dx?: number; dy?: number };
      out.push({
        id: el.id,
        type: el.type,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        dx: line.dx,
        dy: line.dy
      } as unknown as DesignElement);
      if (isContainer(el)) walk(el.children || [], el.id, ox + el.x, oy + el.y);
    }
  };

  walk(page, null, 0, 0);
  return out;
}
