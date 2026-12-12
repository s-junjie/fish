import { BooleanElement, BooleanOp, DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { createId } from "../id";
import { DEFAULT_ELEMENT_COLOR } from "../dsl/defaults";
import { elementRotatedAABB } from "./element-bounds";
import { findParentById, isContainer, mapElements } from "./tree-ops";
import {
  compileBooleanElement,
  elementToMultiPolygon,
  elementToRings,
  flattenBooleanElement,
  syncBooleanBounds
} from "./boolean-compile";

export {
  rectRing,
  ellipseRing,
  polygonRing,
  pathRing,
  pathModelRing,
  booleanRings,
  booleanPolygons,
  booleanMultiPolygons,
  ringsToPathData
} from "./boolean-rings";
export type { RingPathData, Ring, Polygon, MultiPolygon } from "./boolean-rings";
export {
  compileBooleanElement,
  elementToRings,
  elementToMultiPolygon,
  flattenBooleanElement,
  syncBooleanBounds
};
export type { BooleanOp };

const round2 = (n: number): number => Math.round(n * 100) / 100;

function isBooleanOperand(el: DesignElement): boolean {
  if (el.type === "boolean") return true;
  if (el.type === "rect" || el.type === "ellipse" || el.type === "polygon" || el.type === "star" || el.type === "path") {
    return elementToRings(el).length > 0;
  }
  if (el.type === "text" && el.outline?.d) {
    return elementToRings(el).length > 0;
  }
  return false;
}

export function performBooleanOperation(
  doc: DesignDocument,
  selectedIds: Set<string>,
  op: BooleanOp
): { doc: DesignDocument; newElementId: string | null } {
  const roots = getActivePage(doc).children;
  const selected: DesignElement[] = [];
  const collect = (list: DesignElement[]) => {
    for (const el of list) {
      if (selectedIds.has(el.id)) selected.push(el);
      if (isContainer(el)) collect(el.children || []);
    }
  };
  collect(roots);
  if (selected.length < 2) return { doc, newElementId: null };

  const parentIds = new Set(
    selected.map((el) => {
      const parent = findParentById(roots, el.id);
      return parent ? parent.id : null;
    })
  );
  if (parentIds.size !== 1) return { doc, newElementId: null };
  const parentId = [...parentIds][0] as string | null;

  if (!selected.every(isBooleanOperand)) return { doc, newElementId: null };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of selected) {
    const b = elementRotatedAABB(el);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }

  const originX = round2(minX);
  const originY = round2(minY);
  const localChildren = selected.map((el) => ({
    ...el,
    x: round2(el.x - originX),
    y: round2(el.y - originY)
  }));

  const baseOperand = selected[0] as DesignElement & { fills?: BooleanElement["fills"]; strokes?: BooleanElement["strokes"] };
  const hasVisibleFill = (baseOperand.fills ?? []).some((f) => f && f.enabled !== false);
  const fills = hasVisibleFill
    ? baseOperand.fills
    : [{ type: "solid" as const, color: DEFAULT_ELEMENT_COLOR }];

  const newId = createId("bool");
  const rawBoolean: BooleanElement = {
    id: newId,
    type: "boolean",
    booleanOp: op,
    name: op.charAt(0).toUpperCase() + op.slice(1),
    x: originX,
    y: originY,
    width: Math.max(1, round2(maxX - originX)),
    height: Math.max(1, round2(maxY - originY)),
    fills,
    ...(baseOperand.strokes ? { strokes: baseOperand.strokes } : {}),
    children: localChildren
  };
  const boolEl = syncBooleanBounds(rawBoolean);

  const operandIds = new Set(selected.map((el) => el.id));
  const replaceInLevel = (list: DesignElement[]): DesignElement[] => {
    const out: DesignElement[] = [];
    let inserted = false;
    for (const el of list) {
      if (operandIds.has(el.id)) {
        if (!inserted) {
          out.push(boolEl);
          inserted = true;
        }
      } else {
        out.push(el);
      }
    }
    return out;
  };

  const next =
    parentId === null
      ? replaceInLevel(roots)
      : mapElements(roots, (el) =>
          el.id === parentId && isContainer(el)
            ? { ...el, children: replaceInLevel(el.children || []) }
            : el
        );

  return { doc: updateActivePageElements(doc, next), newElementId: newId };
}
