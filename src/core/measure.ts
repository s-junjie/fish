import { ComponentElement, DesignDocument, DesignElement, Page } from "./dsl/types";
import { getActivePage } from "./dsl/document-ops";
import { elementAABB, subtreeBounds } from "./geometry/element-bounds";
import { isElementInViewport, type ViewportBox } from "./geometry/cull";
import { flattenElements, isContainer } from "./geometry/tree-ops";
import { resolveInstanceChildren } from "./interactions/instance-resolve";
import { elementTransformMatrix, elementPivot } from "./geometry/transforms";
import { identityMatrix, multiply, translation, type Matrix2D } from "./geometry/matrix";
import type { Rect } from "./geometry/bounds";
import { transformBoundsToAABB } from "./geometry/bounds";

export interface MeasuredNode extends Rect {
  id: string;
  name: string;
  type: DesignElement["type"];
  local: Rect;
  derived: boolean;
  instanceId: string | null;
  rendered: boolean;
}

function pagesOf(doc: DesignDocument): Page[] {
  return doc.pages && doc.pages.length > 0 ? doc.pages : [getActivePage(doc)];
}

function componentIndex(doc: DesignDocument): Map<string, ComponentElement> {
  const index = new Map<string, ComponentElement>();
  for (const page of pagesOf(doc)) {
    for (const el of flattenElements(page.children || [])) {
      if (el.type === "component") index.set(el.id, el);
    }
  }
  return index;
}

function collect(
  list: readonly DesignElement[],
  parentM: Matrix2D,
  rendered: boolean,
  instanceId: string | null,
  masters: Map<string, ComponentElement>,
  out: MeasuredNode[],
  viewport?: ViewportBox,
  want?: string
): boolean {
  for (const el of list) {
    const local = elementAABB(el);
    const pivot = elementPivot(el);
    const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
    const world = transformBoundsToAABB(local, worldM)!;
    const x = world.x;
    const y = world.y;
    const painted = rendered && (!viewport || isElementInViewport(subtreeBounds(el), viewport));
    out.push({
      id: el.id,
      name: el.name || "",
      type: el.type,
      x,
      y,
      width: world.width,
      height: world.height,
      local,
      derived: instanceId !== null,
      instanceId,
      rendered: painted
    });

    if (want !== undefined && el.id === want) return true;

    const childM = multiply(worldM, translation(el.x, el.y));

    if (el.type === "instance") {
      const master = el.componentId ? masters.get(el.componentId) : null;
      const couldHold = want === undefined || want.startsWith(`${el.id}_`);
      if (master && couldHold && collect(resolveInstanceChildren(el, master), childM, rendered, el.id, masters, out, viewport, want)) {
        return true;
      }
      continue;
    }
    if (isContainer(el) && collect(el.children || [], childM, rendered, null, masters, out, viewport, want)) {
      return true;
    }
  }
  return false;
}

export function measureDocument(doc: DesignDocument, viewport?: ViewportBox): MeasuredNode[] {
  const active = getActivePage(doc);
  const masters = componentIndex(doc);
  const out: MeasuredNode[] = [];
  for (const page of pagesOf(doc)) {
    collect(page.children || [], identityMatrix(), page.id === active.id, null, masters, out, viewport);
  }
  return out;
}

export function measureElement(doc: DesignDocument, id: string, viewport?: ViewportBox): MeasuredNode | null {
  const active = getActivePage(doc);
  const masters = componentIndex(doc);
  const out: MeasuredNode[] = [];
  for (const page of pagesOf(doc)) {
    const found = collect(
      page.children || [],
      identityMatrix(),
      page.id === active.id,
      null,
      masters,
      out,
      viewport,
      id
    );
    if (found) return out[out.length - 1] ?? null;
  }
  return null;
}
