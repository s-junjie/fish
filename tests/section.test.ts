import { describe, it, expect } from "vitest";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import { isSectionElement } from "../src/core/geometry/tree-ops";
import { reparentRefusal } from "../src/core/geometry/tree-reparent";
import { commitCreatedShape } from "../src/ui/hooks/canvas-gestures/shape-creation";
import { isSlideHost } from "../src/core/dsl/slide";
import {
  deckEdgeIndex,
  deckStepIndex,
  isSkippedSlide,
  isTopLevelSection,
  isTopLevelSlideHost,
  nextSlideOf,
  overlayFrameById,
  overlayFrames,
  presentationFrameIdOf,
  presentationFrames
} from "../src/core/presentation/frames";
import { findThumbnailTargetFrame } from "../src/core/thumbnail-target";
import type { DesignDocument, DesignElement } from "../src/core/dsl/types";

const canvas = {
  width: 1200,
  height: 800,
  unit: "px" as const,
  background: { type: "solid" as const, color: "#101010" }
};

function read(children: unknown[]) {
  return normalizeDesignDocument(
    {
      version: LATEST_DOCUMENT_VERSION,
      canvas,
      pages: [{ id: "p", name: "P", canvas, children }],
      activePageId: "p"
    },
    { preserveUnknown: true }
  );
}

const box = { x: 0, y: 0, width: 400, height: 300 };

describe("the flag survives a load", () => {
  it("keeps `section` on a frame and reports nothing", () => {
    const { document, repairs } = read([
      { id: "s", type: "frame", name: "Onboarding", section: true, ...box }
    ]);
    const el = document.pages[0].children[0];
    expect(el).toMatchObject({ type: "frame", section: true, name: "Onboarding" });
    expect(repairs).toEqual([]);
  });

  it("is a frame in every structural sense, children in its own coordinates", () => {
    const { document } = read([
      {
        id: "s",
        type: "frame",
        name: "Onboarding",
        section: true,
        ...box,
        children: [{ id: "card", type: "rect", x: 24, y: 40, width: 120, height: 80 }]
      }
    ]);
    const el = document.pages[0].children[0];
    expect(el.type).toBe("frame");
    expect((el as any).children[0]).toMatchObject({ id: "card", x: 24, y: 40 });
  });
});

describe("a section is a region, not a screen", () => {
  it("drops auto layout with a repair", () => {
    const { document, repairs } = read([
      { id: "s", type: "frame", section: true, display: "flex", "flex-direction": "column", gap: 8, ...box }
    ]);
    const el = document.pages[0].children[0] as any;
    expect(el.display).toBeUndefined();
    expect(el.gap).toBeUndefined();
    expect(repairs.some((r) => /no auto layout/.test(r.message))).toBe(true);
  });

  it("drops clipping with a repair", () => {
    const { document, repairs } = read([
      { id: "s", type: "frame", section: true, overflow: "hidden", ...box }
    ]);
    const el = document.pages[0].children[0] as any;
    expect(el.overflow).toBeUndefined();
    expect(repairs.some((r) => /never clips/.test(r.message))).toBe(true);
  });

  it("drops a slide with a repair, and never presents as one", () => {
    const { document, repairs } = read([
      { id: "s", type: "frame", section: true, slide: { transition: "dissolve" }, ...box },
      { id: "board", type: "frame", name: "Board", ...box }
    ]);
    const section = document.pages[0].children[0] as any;
    expect(section.slide).toBeUndefined();
    expect(repairs.some((r) => /does not present/.test(r.message))).toBe(true);
    expect(presentationFrames(document).map((f) => f.id)).toEqual(["board"]);
  });

  it("is not a slide host even when it carries a slide", () => {
    const section = { type: "frame", section: true } as DesignElement;
    expect(isSectionElement(section)).toBe(true);
    expect(isSlideHost(section)).toBe(false);
    expect(isSlideHost({ type: "frame" } as DesignElement)).toBe(true);
  });
});

describe("only a frame has a region to name", () => {
  it("refuses the flag on a shape and says why", () => {
    const { document, repairs } = read([{ id: "r", type: "rect", section: true, ...box }]);
    expect((document.pages[0].children[0] as any).section).toBeUndefined();
    expect(repairs.some((r) => /only a frame can be a section/.test(r.message))).toBe(true);
  });

  it("refuses it on a component, which paints a definition rather than a region", () => {
    const { document, repairs } = read([{ id: "c", type: "component", section: true, ...box }]);
    expect((document.pages[0].children[0] as any).section).toBeUndefined();
    expect(repairs.some((r) => /only a frame can be a section/.test(r.message))).toBe(true);
  });
});

describe("what a document without sections says", () => {
  it("writes no `section` key back, so an untouched file round-trips byte-identical", () => {
    const { document } = read([{ id: "f", type: "frame", ...box }]);
    expect((document.pages[0].children[0] as any).section).toBeUndefined();
  });
});

describe("the tree keeps a section on the page", () => {
  const tree = [
    {
      id: "s",
      type: "frame",
      section: true,
      ...box,
      children: []
    },
    { id: "f", type: "frame", x: 500, y: 0, width: 300, height: 300, children: [] }
  ] as DesignElement[];

  it("refuses to drop it inside a frame, and says which rule refused", () => {
    expect(reparentRefusal(tree, "s", "f")).toBe("section-in-frame");
  });

  it("allows it to stay on the page, where every region belongs", () => {
    expect(reparentRefusal(tree, "s", null)).toBeNull();
  });

  it("leaves an ordinary frame free to nest", () => {
    expect(reparentRefusal(tree, "f", "s")).toBeNull();
  });
});

describe("the document cover is a screen, not a region", () => {
  it("falls back past a section to the first real frame", () => {
    const { document } = read([
      { id: "s", type: "frame", section: true, ...box },
      { id: "board", type: "frame", name: "Board", x: 600, y: 0, width: 300, height: 300 }
    ]);
    expect(findThumbnailTargetFrame(document)?.id).toBe("board");
  });
});

describe("drawing one around what is already there", () => {
  it("takes the screens it covers, re-bases them, and stays on the page", () => {
    const doc = read([
      { id: "a", type: "frame", name: "A", x: 100, y: 100, width: 120, height: 200, children: [] },
      { id: "b", type: "frame", name: "B", x: 260, y: 100, width: 120, height: 200, children: [] },
      { id: "outside", type: "frame", name: "C", x: 900, y: 100, width: 120, height: 200, children: [] }
    ]).document;

    const commits: DesignDocument[] = [];
    commitCreatedShape({
      finalGeom: { kind: "box", tool: "section", x: 60, y: 60, width: 400, height: 300 },
      dist: 120,
      docRef: { current: doc },
      commitSnapshot: (next) => commits.push(next),
      setSelectedIds: () => { },
      setActiveTool: () => { },
      startCanvasTextEdit: () => { }
    });

    expect(commits).toHaveLength(1);
    const page = commits[0].pages[0];
    const section = page.children.find((el) => isSectionElement(el)) as any;
    expect(section).toBeTruthy();
    expect(section).toMatchObject({ x: 60, y: 60, width: 400, height: 300, borderRadius: 12 });
    expect(section.children.map((c: any) => c.id).sort()).toEqual(["a", "b"]);
    // Local coordinates: the children travelled with the region.
    expect(section.children.find((c: any) => c.id === "a")).toMatchObject({ x: 40, y: 40 });
    expect(page.children.map((el) => el.id)).toContain("outside");
  });

  it("leaves another section where it is — a region never swallows a region", () => {
    const doc = read([
      { id: "old", type: "frame", section: true, name: "Old", x: 100, y: 100, width: 200, height: 200, children: [] },
      { id: "board", type: "frame", name: "Board", x: 320, y: 100, width: 120, height: 200, children: [] }
    ]).document;

    const commits: DesignDocument[] = [];
    commitCreatedShape({
      finalGeom: { kind: "box", tool: "section", x: 60, y: 60, width: 420, height: 300 },
      dist: 120,
      docRef: { current: doc },
      commitSnapshot: (next) => commits.push(next),
      setSelectedIds: () => { },
      setActiveTool: () => { },
      startCanvasTextEdit: () => { }
    });

    const page = commits[0].pages[0];
    const created = page.children.find((el) => isSectionElement(el) && el.id !== "old") as any;
    expect(created.children.map((c: any) => c.id)).toEqual(["board"]);
    expect(page.children.map((el) => el.id)).toContain("old");
    expect(isSectionElement(page.children.find((el) => el.id === "old")!)).toBe(true);
  });
});

describe("presentation plays top-level frames inside a section, never the section", () => {
  it("collects top-level frames inside a section in world-space reading order", () => {
    const { document } = read([
      {
        id: "s1",
        type: "frame",
        section: true,
        name: "Flow A",
        x: 500,
        y: 0,
        width: 500,
        height: 400,
        children: [
          {
            id: "f2",
            type: "frame",
            name: "Second",
            x: 20,
            y: 40,
            width: 200,
            height: 300,
            children: [
              { id: "nested", type: "frame", name: "Nested", x: 10, y: 10, width: 80, height: 80, children: [] }
            ]
          },
          { id: "loose_rect", type: "rect", x: 250, y: 40, width: 50, height: 50 }
        ]
      },
      { id: "f1", type: "frame", name: "First", x: 50, y: 20, width: 200, height: 300, children: [] }
    ]);

    const frames = presentationFrames(document);
    expect(frames.map((f) => f.id)).toEqual(["f1", "f2"]);
    expect(frames[1].bounds).toEqual({ x: 520, y: 40, width: 200, height: 300 });
    expect(frames[1].elements[0]).toMatchObject({ id: "f2", x: 520, y: 40 });

    const pageChildren = document.pages[0].children;
    expect(overlayFrames(pageChildren).map((f) => f.id)).toEqual(["f1", "f2"]);
    expect(overlayFrameById(pageChildren, "s1")).toBeNull();
    expect(overlayFrameById(pageChildren, "f2")?.bounds).toEqual({ x: 520, y: 40, width: 200, height: 300 });
    expect(overlayFrameById(pageChildren, "nested")).toBeNull();
    expect(presentationFrameIdOf(frames, document, "nested")).toBe("f2");
  });

  it("ignores frames inside a hidden section", () => {
    const { document } = read([
      {
        id: "s1",
        type: "frame",
        section: true,
        visible: false,
        x: 100,
        y: 100,
        width: 400,
        height: 400,
        children: [{ id: "hidden_child", type: "frame", x: 20, y: 20, width: 200, height: 200 }]
      },
      { id: "board", type: "frame", x: 600, y: 100, width: 200, height: 200 }
    ]);

    expect(presentationFrames(document).map((f) => f.id)).toEqual(["board"]);
    expect(overlayFrameById(document.pages[0].children, "hidden_child")).toBeNull();
  });

  it("identifies top-level slide hosts on the page or directly inside a section", () => {
    const { document } = read([
      {
        id: "s1",
        type: "frame",
        section: true,
        ...box,
        children: [
          {
            id: "f_in_s",
            type: "frame",
            x: 10,
            y: 10,
            width: 100,
            height: 100,
            children: [{ id: "f_nested", type: "frame", x: 0, y: 0, width: 50, height: 50 }]
          }
        ]
      },
      { id: "f_page", type: "frame", x: 500, y: 0, width: 100, height: 100 }
    ]);

    const pageChildren = document.pages[0].children;
    const section = pageChildren[0] as any;
    const fInSection = section.children[0];
    const fNested = fInSection.children[0];
    const fOnPage = pageChildren[1];

    expect(isTopLevelSlideHost(pageChildren, section)).toBe(false);
    expect(isTopLevelSlideHost(pageChildren, fInSection)).toBe(true);
    expect(isTopLevelSlideHost(pageChildren, fNested)).toBe(false);
    expect(isTopLevelSlideHost(pageChildren, fOnPage)).toBe(true);
    expect(isTopLevelSection(pageChildren, section)).toBe(true);
    expect(isTopLevelSection(pageChildren, fOnPage)).toBe(false);
  });

  it("keeps slide.skip on a section without repair while still dropping transition keys", () => {
    const { document, repairs } = read([
      { id: "s1", type: "frame", section: true, slide: { skip: true }, ...box },
      {
        id: "s2",
        type: "frame",
        section: true,
        slide: { skip: true, transition: "dissolve" },
        ...box
      }
    ]);
    expect(repairs.filter((r) => r.path.startsWith("/pages/0/children/0"))).toEqual([]);
    expect((document.pages[0].children[0] as any).slide).toEqual({ skip: true });
    expect((document.pages[0].children[1] as any).slide).toEqual({ skip: true });
    expect(repairs.some((r) => r.path === "/pages/0/children/1/slide")).toBe(true);
  });

  it("propagates section skip to top-level frames inside it while the section never presents", () => {
    const { document } = read([
      { id: "f1", type: "frame", x: 0, y: 0, width: 200, height: 200 },
      {
        id: "s1",
        type: "frame",
        section: true,
        slide: { skip: true },
        x: 300,
        y: 0,
        width: 500,
        height: 400,
        children: [
          { id: "f2", type: "frame", x: 20, y: 20, width: 150, height: 150 },
          {
            id: "s2",
            type: "frame",
            section: true,
            x: 200,
            y: 20,
            width: 220,
            height: 220,
            children: [{ id: "f3", type: "frame", x: 10, y: 10, width: 150, height: 150 }]
          }
        ]
      },
      { id: "f4", type: "frame", x: 900, y: 0, width: 200, height: 200 }
    ]);

    const frames = presentationFrames(document);
    expect(frames.map((f) => f.id)).toEqual(["f1", "f2", "f3", "f4"]);
    expect(isSkippedSlide(frames[0])).toBe(false);
    expect(isSkippedSlide(frames[1])).toBe(true);
    expect(isSkippedSlide(frames[2])).toBe(true);
    expect(isSkippedSlide(frames[3])).toBe(false);
    expect(deckStepIndex(frames, 0, 1)).toBe(3);
    expect(deckStepIndex(frames, 3, -1)).toBe(0);
    expect(deckEdgeIndex(frames, 1)).toBe(0);
    expect(deckEdgeIndex(frames, -1)).toBe(3);
    expect(nextSlideOf(frames, "f1")?.id).toBe("f4");
  });
});
