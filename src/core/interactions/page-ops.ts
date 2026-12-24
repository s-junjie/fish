import type { DesignDocument, DesignElement, InstanceElement, Page } from "../dsl/types";
import {
  getActivePage,
  pageBackgroundOf,
  pagePresentBackdropOf,
  pagePresentBackgroundOf,
  updateActivePage
} from "../dsl/document-ops";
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

export function pageViewportOf(page: Page | undefined): PageViewport | undefined {
  return normalizePageViewport(page?.metadata?.viewport);
}

export interface PageEntry {
  doc: DesignDocument;
  page: Page;
  viewport?: PageViewport;
}

export function enterPage(
  doc: DesignDocument,
  pageId: string,
  camera: PageViewport
): PageEntry | null {
  const page = doc.pages.find((p) => p.id === pageId);
  if (!page) return null;
  return {
    doc: withActivePageViewport(doc, camera),
    page,
    viewport: pageViewportOf(page)
  };
}

export interface PageInsertion {
  doc: DesignDocument;
  page: Page;
}

export function appendPage(doc: DesignDocument, camera: PageViewport): PageInsertion {
  const base = withActivePageViewport(doc, camera);
  const viewport = normalizePageViewport(camera);
  const active = getActivePage(base);
  const bg = pageBackgroundOf(active, base);
  const presentBackground = pagePresentBackgroundOf(active, base);
  const presentBackdrop = pagePresentBackdropOf(active, base);
  const sourceCanvas = active.canvas ?? base.canvas;
  const boundedCanvas =
    sourceCanvas && (sourceCanvas.width !== undefined || sourceCanvas.height !== undefined)
      ? {
          ...(sourceCanvas.width !== undefined ? { width: sourceCanvas.width } : {}),
          ...(sourceCanvas.height !== undefined ? { height: sourceCanvas.height } : {})
        }
      : undefined;
  const page: Page = {
    id: createId("page"),
    name: `Page ${base.pages.length + 1}`,
    ...(bg ? { background: structuredCopy(bg) } : {}),
    ...(presentBackground ? { presentBackground } : {}),
    ...(presentBackdrop ? { presentBackdrop: structuredCopy(presentBackdrop) } : {}),
    ...(boundedCanvas ? { canvas: boundedCanvas } : {}),
    children: [],
    ...(viewport ? { metadata: { viewport } } : {})
  };
  return { doc: { ...base, pages: [...base.pages, page], activePageId: page.id }, page };
}

export function insertPageCopy(
  doc: DesignDocument,
  pageId: string,
  camera: PageViewport
): PageInsertion | null {
  const base = withActivePageViewport(doc, camera);
  const target = base.pages.find((p) => p.id === pageId);
  if (!target) return null;
  const page = duplicatePage(target);
  const pages = [...base.pages];
  pages.splice(base.pages.indexOf(target) + 1, 0, page);
  return { doc: { ...base, pages, activePageId: page.id }, page };
}

export interface PageRemoval {
  doc: DesignDocument;
  activated: Page;
}

export function removePage(doc: DesignDocument, pageId: string): PageRemoval | null {
  if (doc.pages.length <= 1) return null;
  const remaining = doc.pages.filter((p) => p.id !== pageId);
  if (remaining.length === doc.pages.length) return null;
  const nextId = doc.activePageId === pageId ? remaining[0].id : doc.activePageId;
  const activated = remaining.find((p) => p.id === nextId) || remaining[0];
  return { doc: { ...doc, pages: remaining, activePageId: activated.id }, activated };
}

export type PageDropPosition = "before" | "after";

export function movePage(pages: Page[], sourceId: string, targetId: string, position: PageDropPosition): Page[] {
  if (sourceId === targetId) return pages;
  const from = pages.findIndex((p) => p.id === sourceId);
  if (from < 0) return pages;
  const next = [...pages];
  const [moved] = next.splice(from, 1);
  const to = next.findIndex((p) => p.id === targetId);
  if (to < 0) return pages;
  next.splice(position === "after" ? to + 1 : to, 0, moved);
  for (let i = 0; i < pages.length; i++) {
    if (pages[i].id !== next[i].id) return next;
  }
  return pages;
}

export function duplicatePage(page: Page): Page {
  return {
    id: createId("page"),
    name: `${page.name} Copy`,
    ...(page.background ? { background: structuredCopy(page.background) } : {}),
    ...(page.presentBackground !== undefined ? { presentBackground: page.presentBackground } : {}),
    ...(page.presentBackdrop ? { presentBackdrop: structuredCopy(page.presentBackdrop) } : {}),
    ...(page.canvas ? { canvas: { ...page.canvas } } : {}),
    children: duplicatePageElements(page.children),
    ...(page.metadata ? { metadata: { ...page.metadata } } : {})
  };
}
