import { DEFAULT_CANVAS_BACKGROUND } from "./defaults";
import type {
  DesignDocument,
  Page,
  Paint,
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

export function pageBackgroundOf(page: Page | undefined, doc?: DesignDocument): Paint | undefined {
  return page?.background ?? page?.canvas?.background ?? doc?.canvas?.background;
}

export function pagePresentBackgroundOf(page: Page | undefined, doc?: DesignDocument): boolean | undefined {
  return page?.presentBackground ?? page?.canvas?.presentBackground ?? doc?.canvas?.presentBackground;
}

export function pagePresentBackdropOf(page: Page | undefined, doc?: DesignDocument): Paint | undefined {
  return page?.presentBackdrop ?? page?.canvas?.presentBackdrop ?? doc?.canvas?.presentBackdrop;
}

export function getActivePage(doc: DesignDocument): Page {
  if (!doc.pages || doc.pages.length === 0) {
    const bg = doc.canvas?.background ?? { type: "solid", color: DEFAULT_CANVAS_BACKGROUND };
    const size =
      doc.canvas?.width !== undefined && doc.canvas?.height !== undefined
        ? { width: doc.canvas.width, height: doc.canvas.height }
        : undefined;
    return {
      id: "page_default",
      name: "Page 1",
      background: bg,
      ...(doc.canvas?.presentBackground !== undefined ? { presentBackground: doc.canvas.presentBackground } : {}),
      ...(doc.canvas?.presentBackdrop ? { presentBackdrop: doc.canvas.presentBackdrop } : {}),
      ...(size ? { canvas: size } : {}),
      children: []
    };
  }
  return doc.pages.find((p) => p.id === doc.activePageId) || doc.pages[0];
}

export function findPage(doc: DesignDocument, query: string): Page | undefined {
  const pages = doc.pages;
  if (!pages || pages.length === 0) return undefined;
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();
  return (
    pages.find((p) => p.id === trimmed) ??
    pages.find((p) => p.name === trimmed) ??
    pages.find((p) => p.name.toLowerCase() === lower)
  );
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
    pages: pages.map((p) => {
      if (p.id !== pageId) return p;
      const next: Page = { ...p };
      if ("background" in patch) {
        if (patch.background === undefined) delete next.background;
        else next.background = patch.background;
      }
      if ("presentBackground" in patch) {
        if (patch.presentBackground === undefined) delete next.presentBackground;
        else next.presentBackground = patch.presentBackground;
      }
      if ("presentBackdrop" in patch) {
        if (patch.presentBackdrop === undefined) delete next.presentBackdrop;
        else next.presentBackdrop = patch.presentBackdrop;
      }
      const hasSizePatch = "width" in patch || "height" in patch;
      if (hasSizePatch) {
        const nextW = "width" in patch ? patch.width : p.canvas?.width;
        const nextH = "height" in patch ? patch.height : p.canvas?.height;
        if (nextW !== undefined && nextH !== undefined) {
          next.canvas = { width: nextW, height: nextH };
        } else {
          delete next.canvas;
        }
      } else if (next.canvas) {
        const { width, height } = next.canvas;
        if (width !== undefined && height !== undefined) {
          next.canvas = { width, height };
        } else {
          delete next.canvas;
        }
      }
      return next;
    })
  };
}

export function adoptTopLevelElements(doc: DesignDocument): DesignDocument {
  const raw = doc as DesignDocument & { elements?: unknown };
  if (!("elements" in raw)) return doc;
  const { elements: topLevel, ...rest } = raw;
  const clean = rest as DesignDocument;
  if (!Array.isArray(topLevel) || topLevel.length === 0) return clean;
  const fallbackBg = clean.canvas?.background ?? { type: "solid", color: DEFAULT_CANVAS_BACKGROUND };
  const fallbackSize =
    clean.canvas?.width !== undefined && clean.canvas?.height !== undefined
      ? { width: clean.canvas.width, height: clean.canvas.height }
      : undefined;
  const defaultPageBase = {
    id: "page_1",
    name: "Page 1",
    background: fallbackBg,
    ...(clean.canvas?.presentBackground !== undefined ? { presentBackground: clean.canvas.presentBackground } : {}),
    ...(clean.canvas?.presentBackdrop ? { presentBackdrop: clean.canvas.presentBackdrop } : {}),
    ...(fallbackSize ? { canvas: fallbackSize } : {})
  };
  if (!Array.isArray(clean.pages) || clean.pages.length === 0) {
    return {
      ...clean,
      pages: [{ ...defaultPageBase, children: topLevel as DesignElement[] }],
      activePageId: "page_1"
    };
  }
  if (clean.pages.some((p) => p && Array.isArray(p.children) && p.children.length > 0)) return clean;
  const pages = clean.pages.slice();
  const first = pages[0] && typeof pages[0] === "object" ? pages[0] : defaultPageBase;
  pages[0] = { ...first, children: topLevel as DesignElement[] };
  return { ...clean, pages };
}
