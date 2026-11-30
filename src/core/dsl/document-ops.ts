import { DEFAULT_CANVAS_BACKGROUND } from "./defaults";
import type {
  DesignDocument,
  Page,
  CanvasSpec,
  DesignElement,
  FrameElement,
  ComponentElement,
  InstanceElement,
  RectElement,
  VideoElement,
  HtmlEmbedElement,
  PolygonElement,
  StarElement
} from "./types";

export function isBorderRadiusHolder(
  el: DesignElement
): el is FrameElement | ComponentElement | InstanceElement | RectElement | VideoElement | HtmlEmbedElement {
  return (
    el.type === "rect" ||
    el.type === "frame" ||
    el.type === "component" ||
    el.type === "instance" ||
    el.type === "video" ||
    el.type === "html"
  );
}

export function hasCornerSmoothing(
  el: DesignElement
): el is FrameElement | RectElement | PolygonElement | StarElement | ComponentElement | InstanceElement {
  return (
    el.type === "rect" ||
    el.type === "frame" ||
    el.type === "polygon" ||
    el.type === "star" ||
    el.type === "component" ||
    el.type === "instance"
  );
}

export function getActivePage(doc: DesignDocument): Page {
  if (!doc.pages || doc.pages.length === 0) {
    return {
      id: "page_default",
      name: "Page 1",
      canvas: doc.canvas || { unit: "px", background: { type: "solid", color: DEFAULT_CANVAS_BACKGROUND } },
      children: []
    };
  }
  return doc.pages.find((p) => p.id === doc.activePageId) || doc.pages[0];
}

export function findPage(doc: DesignDocument, query: string): Page | undefined {
  const pages = doc.pages;
  if (!pages || pages.length === 0) return undefined;
  return pages.find((p) => p.id === query) ?? pages.find((p) => p.name === query);
}

export function withActivePage(doc: DesignDocument, pageId: string): DesignDocument {
  if (!doc.pages || !doc.pages.some((p) => p.id === pageId)) return doc;
  if (doc.activePageId === pageId) return doc;
  return { ...doc, activePageId: pageId };
}

export function updateActivePage(
  doc: DesignDocument,
  updater: (page: Page) => Partial<Page>
): DesignDocument {
  const activePage = getActivePage(doc);
  const activeId = activePage.id;
  const pages = doc.pages && doc.pages.length > 0 ? doc.pages : [activePage];
  const updatedPages = pages.map((p) => (p.id === activeId ? { ...p, ...updater(p) } : p));

  return {
    ...doc,
    pages: updatedPages,
    activePageId: activeId
  };
}

export function updateActivePageElements(
  doc: DesignDocument,
  elements: DesignElement[]
): DesignDocument {
  return updateActivePage(doc, () => ({ children: elements }));
}

export function updatePageCanvas(
  doc: DesignDocument,
  pageId: string,
  patch: Partial<CanvasSpec>
): DesignDocument {
  const pages = doc.pages && doc.pages.length > 0 ? doc.pages : [getActivePage(doc)];
  return {
    ...doc,
    pages: pages.map((p) =>
      p.id === pageId ? { ...p, canvas: { ...doc.canvas, ...p.canvas, ...patch } } : p
    )
  };
}

export function adoptTopLevelElements(doc: DesignDocument): DesignDocument {
  const raw = doc as DesignDocument & { elements?: unknown };
  if (!("elements" in raw)) return doc;
  const { elements: topLevel, ...rest } = raw;
  const clean = rest as DesignDocument;
  if (!Array.isArray(topLevel) || topLevel.length === 0) return clean;
  if (!Array.isArray(clean.pages) || clean.pages.length === 0) {
    return {
      ...clean,
      pages: [{ id: "page_1", name: "Page 1", canvas: clean.canvas, children: topLevel as DesignElement[] }],
      activePageId: "page_1"
    };
  }
  if (clean.pages.some((p) => p && Array.isArray(p.children) && p.children.length > 0)) return clean;
  const pages = clean.pages.slice();
  const first = pages[0] && typeof pages[0] === "object"
    ? pages[0]
    : { id: "page_1", name: "Page 1", canvas: clean.canvas };
  pages[0] = { ...first, children: topLevel as DesignElement[] };
  return { ...clean, pages };
}
