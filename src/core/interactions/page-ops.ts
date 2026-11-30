import type { DesignDocument, DesignElement, InstanceElement, Page } from "../dsl/types";
import { updateActivePage } from "../dsl/document-ops";
import { createId } from "../id";
import { isContainer } from "../geometry/tree-ops";
import { normalizePageViewport, type PageViewport } from "../geometry/viewport";
import { stripDerivedMarkers } from "./instance-resolve";

export function duplicatePageElements(elements: readonly DesignElement[]): DesignElement[] {
  const copies = elements.map((el) => stripDerivedMarkers(structuredCopy(el)));
  const idMap = new Map<string, string>();

  const reid = (node: DesignElement) => {
    const fresh = createId(node.type);
    idMap.set(node.id, fresh);
    node.id = fresh;
    if (isContainer(node)) (node.children || []).forEach(reid);
  };
  copies.forEach(reid);

  const rebind = (node: DesignElement) => {
    if (node.type === "instance") {
      const mapped = idMap.get((node as InstanceElement).componentId);
      if (mapped) (node as InstanceElement).componentId = mapped;
    }
    const onPath = (node as unknown as { onPath?: { pathId?: string } }).onPath;
    if (onPath && typeof onPath.pathId === "string") {
      const mapped = idMap.get(onPath.pathId);
      if (mapped) onPath.pathId = mapped;
    }
    if (isContainer(node)) (node.children || []).forEach(rebind);
  };
  copies.forEach(rebind);

  return copies;
}

function structuredCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export function withActivePageViewport(doc: DesignDocument, viewport: PageViewport): DesignDocument {
  const stored = normalizePageViewport(viewport);
  if (!stored) return doc;
  return updateActivePage(doc, (p) => ({ metadata: { ...(p.metadata ?? {}), viewport: stored } }));
}

export function duplicatePage(page: Page): Page {
  return {
    id: createId("page"),
    name: `${page.name} Copy`,
    canvas: { ...page.canvas },
    children: duplicatePageElements(page.children),
    ...(page.metadata ? { metadata: { ...page.metadata } } : {})
  };
}
