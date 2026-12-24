import { describe, it, expect } from "vitest";
import type { DesignDocument, Page } from "../src/core/dsl/types";
import {
  appendPage,
  enterPage,
  insertPageCopy,
  pageViewportOf,
  removePage
} from "../src/core/interactions/page-ops";

const camera = { x: 120, y: -40, zoom: 0.35 };

function canvas() {
  return {
    width: 100,
    height: 100,
    unit: "px" as const,
    background: { type: "solid" as const, color: "#000" }
  };
}

function makePage(id: string, viewport?: { x: number; y: number; zoom: number }): Page {
  return {
    id,
    name: id,
    canvas: canvas(),
    children: [],
    ...(viewport ? { metadata: { viewport } } : {})
  };
}

function makeDoc(pages: Page[], activePageId = pages[0].id): DesignDocument {
  return {
    version: "0.1",
    id: "doc_pages",
    name: "Pages",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    canvas: canvas(),
    pages,
    activePageId
  } as unknown as DesignDocument;
}

describe("enterPage", () => {
  it("files the camera under the page being left and hands back the one to restore", () => {
    const doc = makeDoc([makePage("page_1"), makePage("page_2", { x: 8, y: 9, zoom: 2 })]);
    const entry = enterPage(doc, "page_2", camera)!;

    expect(entry.viewport).toEqual({ x: 8, y: 9, zoom: 2 });
    expect(entry.page.id).toBe("page_2");
    expect(entry.doc.pages[0].metadata?.viewport).toEqual(camera);
    expect(entry.doc.pages[1].metadata?.viewport).toEqual({ x: 8, y: 9, zoom: 2 });
  });

  it("reports no camera for a page that never had one, so the view is left alone", () => {
    const doc = makeDoc([makePage("page_1"), makePage("page_2")]);
    const entry = enterPage(doc, "page_2", camera)!;

    expect(entry.viewport).toBeUndefined();
    expect(entry.doc.pages[0].metadata?.viewport).toEqual(camera);
    expect(entry.doc.pages[1].metadata).toBeUndefined();
  });

  it("refuses a page that is not in the document", () => {
    expect(enterPage(makeDoc([makePage("page_1")]), "page_missing", camera)).toBeNull();
  });
});

describe("appendPage", () => {
  it("starts the new page at the camera it was created from", () => {
    const doc = makeDoc([makePage("page_1"), makePage("page_2", { x: 0, y: 0, zoom: 1 })], "page_2");
    const { doc: next, page: created } = appendPage(doc, camera);

    expect(next.pages).toHaveLength(3);
    expect(next.activePageId).toBe(created.id);
    expect(created.metadata?.viewport).toEqual(camera);
    expect(next.pages[1].metadata?.viewport).toEqual(camera);
  });

  it("carries the page canvas forward and leaves layers empty", () => {
    const doc = makeDoc([makePage("page_1")]);
    const { page: created } = appendPage(doc, camera);

    expect(created.canvas).toEqual({ width: 100, height: 100 });
    expect(created.background).toEqual({ type: "solid", color: "#000" });
    expect(created.children).toEqual([]);
  });

  it("never stores a broken camera", () => {
    const { doc: next, page: created } = appendPage(makeDoc([makePage("page_1")]), {
      x: Number.NaN,
      y: 0,
      zoom: 1
    });

    expect(created.metadata).toBeUndefined();
    expect(next.pages[0].metadata).toBeUndefined();
  });
});

describe("insertPageCopy", () => {
  it("lands the copy right after its source, at the camera it was made from", () => {
    const doc = makeDoc(
      [makePage("page_1", { x: 5, y: 6, zoom: 3 }), makePage("page_2")],
      "page_1"
    );
    const { doc: next, page: copy } = insertPageCopy(doc, "page_1", camera)!;

    expect(next.pages.map((p) => p.id)).toEqual(["page_1", copy.id, "page_2"]);
    expect(next.activePageId).toBe(copy.id);
    expect(copy.metadata?.viewport).toEqual(camera);
  });

  it("refuses a source that is not in the document", () => {
    expect(insertPageCopy(makeDoc([makePage("page_1")]), "page_missing", camera)).toBeNull();
  });
});

describe("removePage", () => {
  it("activates the surviving page so its own camera can be restored", () => {
    const doc = makeDoc(
      [makePage("page_1", { x: 1, y: 2, zoom: 0.5 }), makePage("page_2")],
      "page_2"
    );
    const removal = removePage(doc, "page_2")!;

    expect(removal.activated.id).toBe("page_1");
    expect(pageViewportOf(removal.activated)).toEqual({ x: 1, y: 2, zoom: 0.5 });
    expect(removal.doc.activePageId).toBe("page_1");
  });

  it("keeps the active page when another one is deleted", () => {
    const doc = makeDoc([makePage("page_1"), makePage("page_2")], "page_2");
    const removal = removePage(doc, "page_1")!;

    expect(removal.activated.id).toBe("page_2");
    expect(removal.doc.activePageId).toBe("page_2");
  });

  it("refuses to delete the last page or a page that does not exist", () => {
    expect(removePage(makeDoc([makePage("page_1")]), "page_1")).toBeNull();
    expect(removePage(makeDoc([makePage("page_1"), makePage("page_2")]), "page_missing")).toBeNull();
  });
});
