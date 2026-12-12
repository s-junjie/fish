import type { DesignElement } from "../dsl/types";
import { transformBoundsToAABB, type Rect } from "./bounds";
import { elementAABB } from "./element-bounds";
import { multiply } from "./matrix";
import { tiltProjectedAABB } from "./projection";
import { computeParentWorldMatrix } from "./tree-coords";
import { isContainer } from "./tree-query";
import { elementPivot, elementTransformMatrix } from "./transforms";

export interface MarqueeBand {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const overlaps = (box: Rect, band: MarqueeBand): boolean =>
  box.x < band.maxX &&
  box.x + box.width > band.minX &&
  box.y < band.maxY &&
  box.y + box.height > band.minY;

const contains = (band: MarqueeBand, box: Rect): boolean =>
  box.x >= band.minX &&
  box.y >= band.minY &&
  box.x + box.width <= band.maxX &&
  box.y + box.height <= band.maxY;

function worldBox(elements: DesignElement[], el: DesignElement): Rect {
  const pivot = elementPivot(el);
  const matrix = multiply(
    computeParentWorldMatrix(elements, el.id),
    elementTransformMatrix(el, pivot.x, pivot.y)
  );
  const local = tiltProjectedAABB(el) ?? elementAABB(el);
  return transformBoundsToAABB(local, matrix) ?? local;
}

export function marqueeSelection(elements: DesignElement[], band: MarqueeBand): Set<string> {
  const hits = new Set<string>();
  const visit = (list: readonly DesignElement[]) => {
    for (const el of list) {
      if (el.locked || el.visible === false) continue;
      const box = worldBox(elements, el);
      if (!overlaps(box, band)) continue;
      if (isContainer(el) && el.type !== "boolean" && !contains(band, box)) {
        visit(el.children ?? []);
        continue;
      }
      hits.add(el.id);
    }
  };
  visit(elements);
  return hits;
}
