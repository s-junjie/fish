import { describe, it, expect } from "vitest";
import { normalizeDesignDocument } from "../src/core/dsl/normalize/document";
import { applyCssSpelling } from "../src/core/dsl/css-spelling";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import {
  computeContainerScrollBounds,
  clampScrollOffset,
  canContainerScroll,
  findScrollableContainersAtPoint,
  isScrollableContainer,
  childScrollOffset
} from "../src/core/geometry/scroll-bounds";
import { computeParentOrigin, computeParentWorldMatrix } from "../src/core/geometry/tree-coords";
import {
  findElementAtPoint,
  findFrameAtPoint,
  findParentFrameForBox,
  reparentOnCanvasDrop
} from "../src/core/geometry/tree-hit";
import { findInstanceAtPoint } from "../src/core/interactions/component-inventory";
import { resolveInstanceBox } from "../src/core/interactions/instance-inherit";
import { resolveInstanceChildren } from "../src/core/interactions/instance-resolve";
import { worldMatrixOf, worldOriginOf } from "../src/core/interactions/component-swap";
import type {
  ComponentElement,
  DesignDocument,
  DesignElement,
  FrameElement,
  InstanceElement,
  RectElement
} from "../src/core/dsl/types";
import { clipsContent, overflowAxes } from "../src/core/dsl/overflow";

describe("frame scroll capabilities", () => {
  describe("normalization & persistence", () => {
    it("normalizes every CSS spelling onto the three stored values", () => {
      const doc = normalizeDesignDocument({
        version: LATEST_DOCUMENT_VERSION,
        name: "Scroll Test",
        elements: [
          { id: "f1", type: "frame", x: 0, y: 0, width: 200, height: 200, overflow: "scroll" },
          { id: "f2", type: "frame", x: 0, y: 0, width: 200, height: 200, overflow: "hidden auto" },
          { id: "f3", type: "frame", x: 0, y: 0, width: 200, height: 200, overflowX: "auto", overflowY: "hidden" }
        ]
      }).document;

      const [f1, f2, f3] = doc.pages[0].children as FrameElement[];
      // `scroll` is CSS's "a bar is always there". We paint none, so it is `auto`.
      expect(f1.overflow).toBe("auto");
      expect(f1.overflowX).toBeUndefined();

      // Two values are read x then y, and a differing pair is stored as longhands.
      expect(overflowAxes(f2)).toEqual({ x: "hidden", y: "auto" });
      expect(f2.overflow).toBeUndefined();

      expect(overflowAxes(f3)).toEqual({ x: "auto", y: "hidden" });
    });

    it("normalizes scroll offsets and alias spellings", () => {
      const doc = normalizeDesignDocument({
        version: LATEST_DOCUMENT_VERSION,
        name: "Scroll Offsets",
        elements: [
          {
            id: "f1",
            type: "frame",
            x: 0,
            y: 0,
            width: 200,
            height: 200,
            overflow: "auto",
            "scroll-x": 42,
            "scroll-y": 84
          },
          {
            id: "f2",
            type: "frame",
            x: 0,
            y: 0,
            width: 200,
            height: 200,
            overflowX: "hidden",
            overflowY: "auto",
            scrollX: -10,
            scrollY: 100
          }
        ]
      }).document;

      const [f1, f2] = doc.pages[0].children as FrameElement[];
      expect(f1.scrollX).toBe(42);
      expect(f1.scrollY).toBe(84);

      // Negative offset clamped to 0 (omitted from output)
      expect(f2.scrollX).toBeUndefined();
      expect(f2.scrollY).toBe(100);
    });

    it("round-trips CSS spelling with applyCssSpelling", () => {
      const frame: FrameElement = {
        id: "f1",
        type: "frame",
        x: 0,
        y: 0,
        width: 300,
        height: 300,
        overflowX: "hidden",
        overflowY: "auto",
        scrollX: 0,
        scrollY: 150,
        children: []
      };

      const doc = { pages: [{ id: "p1", children: [frame] }] };
      const spelledDoc = applyCssSpelling(doc as any) as any;
      const spelled = spelledDoc.pages[0].children[0];
      // A pair that differs is written as two longhands, with no shorthand to
      // contradict them; `auto` replaces CSS's `scroll` because we paint no bar.
      expect(spelled.overflow).toBeUndefined();
      expect(spelled["overflow-x"]).toBe("hidden");
      expect(spelled["overflow-y"]).toBe("auto");
      expect(spelled["scroll-y"]).toBe("150px");
      expect(spelled["scroll-x"]).toBeUndefined();

      // Normalizing the spelled object round-trips correctly
      const roundTripDoc = normalizeDesignDocument({
        version: LATEST_DOCUMENT_VERSION,
        name: "Round-trip",
        elements: [spelled]
      }).document;

      const roundTripEl = roundTripDoc.pages[0].children[0] as FrameElement;
      expect(overflowAxes(roundTripEl)).toEqual({ x: "hidden", y: "auto" });
      expect(roundTripEl.scrollY).toBe(150);
    });
  });

  describe("computeContainerScrollBounds & clampScrollOffset", () => {
    it("computes maximum scroll extents from child bounding boxes", () => {
      const container: FrameElement = {
        id: "c",
        type: "frame",
        x: 0,
        y: 0,
        width: 300,
        height: 200,
        padding: [10, 20, 30, 40], // top, right, bottom, left
        overflow: "auto",
        children: [
          { id: "r1", type: "rect", x: 0, y: 0, width: 400, height: 100 },
          { id: "r2", type: "rect", x: 100, y: 150, width: 100, height: 250 }
        ]
      };

      // child maxX = 400 (r1: 0+400, r2: 100+100=200). With padding right 20: 420. container.width = 300.
      // maxScrollX = 420 - 300 = 120.
      // child maxY = 400 (r1: 100, r2: 150+250=400). With padding bottom 30: 430. container.height = 200.
      // maxScrollY = 430 - 200 = 230.
      const bounds = computeContainerScrollBounds(container);
      expect(bounds.maxScrollX).toBe(120);
      expect(bounds.maxScrollY).toBe(230);
    });

    it("clamps scroll offsets according to the axes", () => {
      const container: FrameElement = {
        id: "c",
        type: "frame",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        overflowX: "hidden",
        overflowY: "auto",
        children: [{ id: "r", type: "rect", x: 0, y: 0, width: 500, height: 500 }]
      };

      // vertical mode ignores horizontal scroll
      const clamped = clampScrollOffset(container, 100, 150);
      expect(clamped.scrollX).toBe(0);
      expect(clamped.scrollY).toBe(150);

      // Clamps to maxScrollY (500 - 200 = 300)
      const clampedOver = clampScrollOffset(container, 0, 400);
      expect(clampedOver.scrollY).toBe(300);

      // Clamps negative to 0
      const clampedNegative = clampScrollOffset(container, 0, -50);
      expect(clampedNegative.scrollY).toBe(0);
    });

    it("canContainerScroll evaluates direction and boundary correctly", () => {
      const container: FrameElement = {
        id: "c",
        type: "frame",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        overflowX: "hidden",
        overflowY: "auto",
        scrollY: 100,
        children: [{ id: "r", type: "rect", x: 0, y: 0, width: 200, height: 400 }]
      };
      // maxScrollY = 400 - 200 = 200. Current scrollY = 100.
      expect(canContainerScroll(container, 0, 10)).toBe(true); // scrolling down
      expect(canContainerScroll(container, 0, -10)).toBe(true); // scrolling up
      expect(canContainerScroll(container, 10, 0)).toBe(false); // horizontal not supported

      // At bottom boundary:
      const atBottom = { ...container, scrollY: 200 };
      expect(canContainerScroll(atBottom, 0, 10)).toBe(false); // cannot scroll further down
      expect(canContainerScroll(atBottom, 0, -10)).toBe(true); // can scroll up
    });
  });

  describe("tree coordinates & hit-testing with scroll offsets", () => {
    it("offsets parent origin and world matrix by scrollX and scrollY", () => {
      const child: RectElement = { id: "child", type: "rect", x: 20, y: 30, width: 50, height: 50 };
      const frame: FrameElement = {
        id: "frame",
        type: "frame",
        x: 100,
        y: 100,
        width: 200,
        height: 200,
        overflow: "auto",
        scrollX: 40,
        scrollY: 60,
        children: [child]
      };

      const origin = computeParentOrigin([frame], "child");
      // origin should be frame.x - scrollX = 100 - 40 = 60, frame.y - scrollY = 100 - 60 = 40
      expect(origin.x).toBe(60);
      expect(origin.y).toBe(40);

      const worldM = computeParentWorldMatrix([frame], "child");
      expect(worldM.e).toBe(60);
      expect(worldM.f).toBe(40);
    });

    it("findElementAtPoint respects container scroll and clipping", () => {
      const child: RectElement = { id: "child", type: "rect", x: 50, y: 50, width: 100, height: 100 };
      const frame: FrameElement = {
        id: "frame",
        type: "frame",
        x: 100,
        y: 100,
        width: 200,
        height: 200,
        overflowX: "hidden",
        overflowY: "auto",
        scrollX: 0,
        scrollY: 30,
        children: [child]
      };

      // child world position:
      // x = 100 + 50 = 150 (width 100 => 150..250)
      // y = 100 + 50 - 30 = 120 (height 100 => 120..220)
      const hit = findElementAtPoint([frame], 160, 130);
      expect(hit?.id).toBe("child");

      // Point at y = 110 (which would be within child if not scrolled) now misses child
      const hitMiss = findElementAtPoint([frame], 160, 110);
      expect(hitMiss?.id).toBe("frame");

      // Overflow child clipped outside frame
      const overflowChild: RectElement = { id: "over", type: "rect", x: 0, y: 250, width: 100, height: 100 };
      const frameClipped: FrameElement = {
        ...frame,
        scrollY: 0,
        children: [overflowChild]
      };
      // Point (150, 360) is inside overflowChild local coordinates, but outside frame (frame height 200, y: 100..300)
      const clippedHit = findElementAtPoint([frameClipped], 150, 360);
      expect(clippedHit).toBeNull();
    });

    it("findScrollableContainersAtPoint finds scrollable containers under cursor", () => {
      const inner: FrameElement = {
        id: "inner",
        type: "frame",
        x: 20,
        y: 20,
        width: 150,
        height: 150,
        overflowX: "hidden",
        overflowY: "auto",
        children: [{ id: "btn", type: "rect", x: 10, y: 10, width: 50, height: 30 }]
      };
      const outer: FrameElement = {
        id: "outer",
        type: "frame",
        x: 50,
        y: 50,
        width: 300,
        height: 300,
        overflow: "auto",
        children: [inner]
      };

      // Point inside btn (world coords: 50 + 20 + 10 + 5 = 85, 50 + 20 + 10 + 5 = 85)
      const candidates = findScrollableContainersAtPoint([outer], 85, 85);
      expect(candidates.map((c) => c.id)).toEqual(["inner", "outer"]);
      expect(isScrollableContainer(inner)).toBe(true);
    });

    it("respects child constraints pins during scrolling (sticky header/footer)", () => {
      const header: RectElement = {
        id: "header",
        type: "rect",
        x: 0,
        y: 0,
        width: 200,
        height: 40,
        constraints: { vertical: "top" }
      };
      const footer: RectElement = {
        id: "footer",
        type: "rect",
        x: 0,
        y: 160,
        width: 200,
        height: 40,
        constraints: { vertical: "bottom" }
      };
      const content: RectElement = {
        id: "content",
        type: "rect",
        x: 10,
        y: 50,
        width: 180,
        height: 500
      };
      const frame: FrameElement = {
        id: "frame",
        type: "frame",
        x: 100,
        y: 100,
        width: 200,
        height: 200,
        overflowX: "hidden",
        overflowY: "auto",
        scrollY: 80,
        children: [content, header, footer]
      };

      // Header pinned to top: origin remains frame.x, frame.y (not shifted by -scrollY)
      const headerOrigin = computeParentOrigin([frame], "header");
      expect(headerOrigin.y).toBe(100);

      // Footer pinned to bottom: origin remains frame.x, frame.y (not shifted by -scrollY)
      const footerOrigin = computeParentOrigin([frame], "footer");
      expect(footerOrigin.y).toBe(100);

      // Content has no constraints: origin shifted by -scrollY (100 - 80 = 20)
      const contentOrigin = computeParentOrigin([frame], "content");
      expect(contentOrigin.y).toBe(20);

      // findElementAtPoint:
      // Point at (150, 110) hits header at its pinned position (100..140 in world space)
      const hitHeader = findElementAtPoint([frame], 150, 110);
      expect(hitHeader?.id).toBe("header");

      // Point at (150, 280) hits footer at its pinned position (260..300 in world space)
      const hitFooter = findElementAtPoint([frame], 150, 280);
      expect(hitFooter?.id).toBe("footer");

      // Hovering anywhere inside the scrollable container finds the container
      const candidates = findScrollableContainersAtPoint([frame], 150, 110);
      expect(candidates.length).toBe(1);
      expect(candidates[0].id).toBe("frame");
    });

    it("evaluates scrollBehavior fixed and sticky correctly", () => {
      const fixedHeader: RectElement = {
        id: "hdr",
        type: "rect",
        x: 0,
        y: 0,
        width: 100,
        height: 30,
        scrollBehavior: "fixed"
      };
      const stickySection: RectElement = {
        id: "sticky",
        type: "rect",
        x: 0,
        y: 100,
        width: 100,
        height: 30,
        scrollBehavior: "sticky"
      };
      const normalChild: RectElement = {
        id: "normal",
        type: "rect",
        x: 0,
        y: 200,
        width: 100,
        height: 30,
        scrollBehavior: "scroll"
      };
      const container: FrameElement = {
        id: "c",
        type: "frame",
        x: 0,
        y: 0,
        width: 100,
        height: 200,
        overflowX: "hidden",
        overflowY: "auto",
        children: [fixedHeader, stickySection, normalChild]
      };

      // 1. When scrollY = 0
      expect(childScrollOffset(fixedHeader, container, 0, 0)).toEqual({ offsetX: 0, offsetY: 0 });
      expect(childScrollOffset(stickySection, container, 0, 0)).toEqual({ offsetX: 0, offsetY: 0 });
      expect(childScrollOffset(normalChild, container, 0, 0)).toEqual({ offsetX: 0, offsetY: 0 });

      // 2. When scrollY = 50 (sticky hasn't reached top yet: child.y - scrollY = 100 - 50 = 50 > 0)
      expect(childScrollOffset(fixedHeader, container, 0, 50)).toEqual({ offsetX: 0, offsetY: 0 });
      expect(childScrollOffset(stickySection, container, 0, 50)).toEqual({ offsetX: -0, offsetY: -50 });
      expect(childScrollOffset(normalChild, container, 0, 50)).toEqual({ offsetX: -0, offsetY: -50 });

      // 3. When scrollY = 100 (sticky touches top edge: 100 - 100 = 0 <= 0 -> sticks at y = 0, offsetY = -100)
      expect(childScrollOffset(stickySection, container, 0, 100)).toEqual({ offsetX: -0, offsetY: -100 });

      // 4. When scrollY = 150 (sticky stays stuck at top edge: offsetY = -100)
      expect(childScrollOffset(fixedHeader, container, 0, 150)).toEqual({ offsetX: 0, offsetY: 0 });
      expect(childScrollOffset(stickySection, container, 0, 150)).toEqual({ offsetX: -0, offsetY: -100 });
      expect(childScrollOffset(normalChild, container, 0, 150)).toEqual({ offsetX: -0, offsetY: -150 });
    });

    it("sticks on the axis that can scroll, and only on that one", () => {
      // overflowX: auto / overflowY: hidden — the Y offset has nowhere to stick
      // to, so a child already above the top edge travels with the content
      // instead of being pinned there. The X half is the mirror case and sticks.
      const sticky: RectElement = {
        id: "sticky",
        type: "rect",
        x: -10,
        y: -20,
        width: 100,
        height: 30,
        scrollBehavior: "sticky"
      };
      const container: FrameElement = {
        id: "c",
        type: "frame",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        overflowX: "auto",
        overflowY: "hidden",
        children: [sticky]
      };

      expect(childScrollOffset(sticky, container, 40, 30)).toEqual({ offsetX: 10, offsetY: -30 });
    });

    it("leaves the children of an auto-layout container in the flow", () => {
      // A layout parent owns its children's boxes, so a constraint cannot pin one.
      // The test used to read a top-level `layout` object the document no longer
      // stores (layout is flat, `display: "flex"`), so EVERY parent read as a free
      // one and the child a flex column places first — at (0, 0), constraints
      // `top` — was treated as a fixed header and never scrolled.
      const first: RectElement = {
        id: "first",
        type: "rect",
        x: 0,
        y: 0,
        width: 100,
        height: 40,
        constraints: { vertical: "top", horizontal: "left" }
      };
      const stacked: FrameElement = {
        id: "stack",
        type: "frame",
        x: 0,
        y: 0,
        width: 100,
        height: 200,
        overflowX: "hidden",
        overflowY: "auto",
        display: "flex",
        "flex-direction": "column",
        children: [first]
      };

      expect(childScrollOffset(first, stacked, 0, 60)).toEqual({ offsetX: -0, offsetY: -60 });
      // An instance stores no layout of its own: the recipe is the master's.
      const master = { id: "m", type: "component", display: "flex", overflow: "hidden", children: [] };
      const instance = { id: "i", type: "instance", componentId: "m", x: 0, y: 0, width: 100, height: 200 };
      expect(childScrollOffset(first, instance as never, 0, 60, master)).toEqual({
        offsetX: -0,
        offsetY: -60
      });
    });

    it("reads a sticky child's axis off the master when the container is an instance", () => {
      // The axes are inherited: an instance that never overrode them carries no
      // `overflow` of its own, so asking the instance said "vertical" for a
      // horizontal scroller and the child slid out of view instead of sticking.
      const sticky: RectElement = {
        id: "sticky",
        type: "rect",
        x: 0,
        y: 0,
        width: 40,
        height: 40,
        scrollBehavior: "sticky"
      };
      const master = {
        id: "m",
        type: "component",
        display: "flex",
        overflow: "auto",
        overflowY: "hidden",
        children: [sticky]
      } as unknown as ComponentElement;
      const instance = {
        id: "i",
        type: "instance",
        componentId: "m",
        x: 0,
        y: 0,
        width: 200,
        height: 200
      } as InstanceElement;

      expect(childScrollOffset(sticky, instance, 60, 0, master), "held at the left edge").toEqual({
        offsetX: -0,
        offsetY: -0
      });
      expect(
        childScrollOffset({ ...sticky, scrollBehavior: "scroll" } as RectElement, instance, 60, 0, master),
        "and one that scrolls still travels"
      ).toEqual({ offsetX: -60, offsetY: -0 });
    });
  });

  describe("instance scroll behavior", () => {
    const master: ComponentElement = {
      id: "master1",
      type: "component",
      name: "Card",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      overflowX: "hidden",
      overflowY: "auto",
      scrollX: 50,
      scrollY: 100,
      children: []
    };

    const doc: any = {
      pages: [
        {
          id: "p1",
          children: [master]
        }
      ]
    };

    it("instance inherits overflow from master, but does NOT inherit scroll position", () => {
      const inst: InstanceElement = {
        id: "inst1",
        type: "instance",
        componentId: "master1",
        x: 50,
        y: 50,
        width: 200,
        height: 200
      };
      const box = resolveInstanceBox(inst, master);
      expect(overflowAxes(box)).toEqual({ x: "hidden", y: "auto" });
      expect(box.scrollX).toBe(0);
      expect(box.scrollY).toBe(0);
    });

    it("instance preserves its own scroll position override", () => {
      const inst: InstanceElement = {
        id: "inst1",
        type: "instance",
        componentId: "master1",
        x: 50,
        y: 50,
        width: 200,
        height: 200,
        scrollX: 10,
        scrollY: 25
      };
      const box = resolveInstanceBox(inst, master);
      expect(overflowAxes(box)).toEqual({ x: "hidden", y: "auto" });
      expect(box.scrollX).toBe(10);
      expect(box.scrollY).toBe(25);
    });

    it("isScrollableContainer recognizes scrollable instances via master or override", () => {
      const instWithoutOverride: InstanceElement = {
        id: "inst1",
        type: "instance",
        componentId: "master1",
        x: 0,
        y: 0,
        width: 200,
        height: 200
      };
      expect(isScrollableContainer(instWithoutOverride, doc)).toBe(true);

      const instWithNoneOverride: InstanceElement = {
        ...instWithoutOverride,
        overflow: "hidden"
      };
      expect(isScrollableContainer(instWithNoneOverride, doc)).toBe(false);
    });

    it("findScrollableContainersAtPoint finds scrollable instance under cursor", () => {
      const inst: InstanceElement = {
        id: "inst1",
        type: "instance",
        componentId: "master1",
        x: 0,
        y: 0,
        width: 200,
        height: 200
      };
      const candidates = findScrollableContainersAtPoint([inst], 100, 100, doc);
      expect(candidates.map((c) => c.id)).toEqual(["inst1"]);
    });
  });

  describe("a clone's chrome sits where the clone is painted", () => {
    const header: RectElement = {
      id: "hdr",
      type: "rect",
      x: 0,
      y: 0,
      width: 200,
      height: 40,
      scrollBehavior: "fixed"
    };
    const body: RectElement = { id: "body", type: "rect", x: 0, y: 40, width: 200, height: 300 };
    const master: ComponentElement = {
      id: "cmp",
      type: "component",
      name: "Panel",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      overflowX: "hidden",
      overflowY: "auto",
      children: [header, body]
    };
    const instance: InstanceElement = {
      id: "inst",
      type: "instance",
      componentId: "cmp",
      x: 500,
      y: 300,
      width: 200,
      height: 200,
      scrollY: 100
    };
    const doc = {
      pages: [{ id: "p1", name: "P1", children: [master, instance] }]
    } as unknown as DesignDocument;
    const clone = (child: DesignElement): DesignElement => ({ ...child, id: `inst_${child.id}` });

    it("does not move a fixed clone with the scroll", () => {
      expect(worldOriginOf(doc, clone(header))).toEqual({ x: 500, y: 300 });
      const m = worldMatrixOf(doc, clone(header));
      expect([m.e, m.f]).toEqual([500, 300]);
    });

    it("does move a scrolling clone, by the same amount the renderer uses", () => {
      expect(worldOriginOf(doc, clone(body))).toEqual({ x: 500, y: 200 });
      const m = worldMatrixOf(doc, clone(body));
      expect([m.e, m.f]).toEqual([500, 200]);
    });

    it("leaves a pinned instance where it is pinned", () => {
      const frame: FrameElement = {
        id: "scroll",
        type: "frame",
        x: 10,
        y: 20,
        width: 400,
        height: 400,
        overflowX: "hidden",
        overflowY: "auto",
        scrollY: 60,
        children: [{ ...instance, x: 40, y: 30, scrollY: 0, scrollBehavior: "fixed" } as InstanceElement]
      };
      expect(computeParentOrigin([frame], "inst_hdr")).toEqual({ x: 50, y: 50 });

      const free = { ...frame, children: [{ ...instance, x: 40, y: 30, scrollY: 0 } as InstanceElement] };
      expect(computeParentOrigin([free], "inst_hdr"), "a free instance travels with the scroll").toEqual({
        x: 50,
        y: -10
      });
    });
  });

  describe("the extent a scaled instance may scroll to", () => {
    const tall: RectElement = { id: "tall", type: "rect", x: 0, y: 0, width: 100, height: 300 };
    const master: ComponentElement = {
      id: "cmp",
      type: "component",
      name: "List",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      padding: 10,
      overflowX: "hidden",
      overflowY: "auto",
      children: [tall]
    };
    const instance = (scale?: { x: number; y: number }): InstanceElement => ({
      id: "inst",
      type: "instance",
      componentId: "cmp",
      x: 0,
      y: 0,
      width: scale ? 200 : 100,
      height: scale ? 200 : 100,
      ...(scale ? { instanceScale: scale } : {})
    });
    const doc = (inst: InstanceElement) =>
      ({ pages: [{ id: "p1", name: "P1", children: [master, inst] }] }) as unknown as DesignDocument;

    it("scales the master's padding with the contents it bounds", () => {
      const inst = instance({ x: 2, y: 2 });
      // The tall layer resolves to 600 and the bottom padding to 20, against a
      // 200-tall box — the padding is a length of the SCALED box too.
      expect(computeContainerScrollBounds(inst, undefined, doc(inst)).maxScrollY).toBe(420);
      expect(
        computeContainerScrollBounds(inst, resolveInstanceChildren(inst, master), doc(inst)).maxScrollY,
        "the same answer when the caller brings the resolved children"
      ).toBe(420);
    });

    it("leaves an unscaled instance on the padding its master authored", () => {
      const inst = instance();
      expect(computeContainerScrollBounds(inst, undefined, doc(inst)).maxScrollY).toBe(210);
    });
  });

  describe("scroll-aware hit testing, reparenting, and instance lookup", () => {
    it("hits fixed and scrolled child frames accurately in findFrameAtPoint and findParentFrameForBox", () => {
      const fixedChild: FrameElement = {
        id: "fixed_bar",
        type: "frame",
        x: 0,
        y: 0,
        width: 200,
        height: 40,
        scrollBehavior: "fixed",
        children: []
      };
      const scrolledChild: FrameElement = {
        id: "scrolled_card",
        type: "frame",
        x: 10,
        y: 150,
        width: 180,
        height: 60,
        children: []
      };
      const container: FrameElement = {
        id: "scroller",
        type: "frame",
        x: 100,
        y: 100,
        width: 200,
        height: 200,
        overflowX: "hidden",
        overflowY: "auto",
        scrollY: 100,
        children: [scrolledChild, fixedChild]
      };

      expect(findFrameAtPoint([container], 150, 120)?.id).toBe("fixed_bar");
      expect(findFrameAtPoint([container], 150, 170)?.id).toBe("scrolled_card");

      expect(findParentFrameForBox([container], { x: 115, y: 155, width: 50, height: 20 })?.id).toBe(
        "scrolled_card"
      );
      expect(findParentFrameForBox([container], { x: 105, y: 105, width: 50, height: 20 })?.id).toBe(
        "fixed_bar"
      );
    });

    it("preserves visual world coordinates when reparenting into or out of a scrolled container", () => {
      const scroller: FrameElement = {
        id: "scroller",
        type: "frame",
        x: 100,
        y: 100,
        width: 200,
        height: 200,
        overflowX: "hidden",
        overflowY: "auto",
        scrollY: 80,
        children: []
      };
      const box: RectElement = { id: "box", type: "rect", x: 120, y: 140, width: 40, height: 40 };

      const into = reparentOnCanvasDrop([scroller, box], "box");
      expect(into.reparented).toBe(true);
      const inside = (into.elements[0] as FrameElement).children![0];
      expect(inside.x).toBe(20);
      expect(inside.y).toBe(120);

      const movedOut = into.elements.map((e) =>
        e.id === "scroller"
          ? { ...e, children: (e as FrameElement).children!.map((c) => ({ ...c, y: 500 })) }
          : e
      );
      const out = reparentOnCanvasDrop(movedOut, "box");
      expect(out.reparented).toBe(true);
      const rootBox = out.elements.find((e) => e.id === "box")!;
      expect(rootBox.x).toBe(120);
      expect(rootBox.y).toBe(520);
    });

    it("respects visibility, clipping, transforms, and scroll in findInstanceAtPoint", () => {
      const hiddenInst: InstanceElement = {
        id: "inst_hidden",
        type: "instance",
        componentId: "c1",
        x: 0,
        y: 0,
        width: 50,
        height: 50,
        visible: false
      };
      const clippedInst: InstanceElement = {
        id: "inst_clipped",
        type: "instance",
        componentId: "c1",
        x: 20,
        y: 150,
        width: 40,
        height: 40
      };
      const rotatedInst: InstanceElement = {
        id: "inst_rot",
        type: "instance",
        componentId: "c1",
        x: 200,
        y: 20,
        width: 100,
        height: 20,
        rotation: 90
      };
      const frame: FrameElement = {
        id: "clip_scroll",
        type: "frame",
        x: 10,
        y: 10,
        width: 100,
        height: 100,
        overflowX: "hidden",
        overflowY: "auto",
        scrollY: 100,
        children: [clippedInst]
      };

      expect(findInstanceAtPoint([hiddenInst], 25, 25)).toBeNull();
      expect(findInstanceAtPoint([frame], 40, 160)).toBeNull();
      expect(findInstanceAtPoint([frame], 40, 70)?.id).toBe("inst_clipped");
      expect(findInstanceAtPoint([rotatedInst], 250, 30)?.id).toBe("inst_rot");
      expect(findInstanceAtPoint([rotatedInst], 205, 30)).toBeNull();
    });
  });
});
