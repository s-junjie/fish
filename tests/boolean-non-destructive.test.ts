import { describe, it, expect } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage, updateActivePageElements } from "../src/core/dsl/document-ops";
import type { BooleanElement, DesignElement, PathElement, RectElement } from "../src/core/dsl/types";
import {
  compileBooleanElement,
  flattenBooleanElement,
  performBooleanOperation,
  syncBooleanBounds
} from "../src/core/geometry/boolean-ops";
import { flattenElement } from "../src/core/geometry/path-ops";
import { findActiveBooleanChildAtPoint, pointHitsElement } from "../src/core/geometry/boolean-hit";
import { scaleElement, scaleElementGeometry } from "../src/core/geometry/scale-geometry";
import { relayoutDocumentTree } from "../src/core/layout/auto-layout";
import { transformPoint } from "../src/core/geometry/matrix";
import { elementPivot, elementTransformMatrix } from "../src/core/geometry/transforms";
import { validateDocument } from "../src/core/validate";

const rect = (id: string, x: number, y: number, width: number, height: number, extra: Partial<RectElement> = {}): RectElement => ({
  id,
  type: "rect",
  x,
  y,
  width,
  height,
  fills: [{ type: "solid", color: "#E8A33D" }],
  ...extra
});

const ringArea = (rings: Array<[number, number][]>): number => {
  let total = 0;
  for (const ring of rings) {
    let area = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    }
    total += Math.abs(area) * 0.5;
  }
  return total;
};

describe("WP-2: non-destructive boolean compiler, sync, flatten, and scaling", () => {
  it("supports all 4 operations non-destructively and preserves child geometry", () => {
    const base = updateActivePageElements(createEmptyDocument(), [
      rect("a", 0, 0, 100, 100),
      rect("b", 50, 0, 100, 100)
    ]);

    const u = performBooleanOperation(base, new Set(["a", "b"]), "union");
    const uEl = getActivePage(u.doc).children[0] as BooleanElement;
    expect(uEl.width).toBe(150);
    expect(uEl.height).toBe(100);
    expect(uEl.children.map((c) => c.id)).toEqual(["a", "b"]);

    const sub = compileBooleanElement({ ...uEl, booleanOp: "subtract" });
    expect(sub.bounds.maxX - sub.bounds.minX).toBe(50);

    const inter = compileBooleanElement({ ...uEl, booleanOp: "intersect" });
    expect(inter.bounds.maxX - inter.bounds.minX).toBe(50);
    expect(inter.bounds.minX).toBe(50);

    const excl = compileBooleanElement({ ...uEl, booleanOp: "exclude" });
    expect(excl.rings).toHaveLength(2);
    expect(excl.fillRule).toBe("evenodd");
  });

  it("recomputes and preserves identity when child position/size changes via relayoutDocumentTree", () => {
    const doc = updateActivePageElements(createEmptyDocument(), [
      rect("a", 0, 0, 100, 100),
      rect("b", 50, 0, 100, 100)
    ]);
    const { doc: created } = performBooleanOperation(doc, new Set(["a", "b"]), "union");
    const boolEl = getActivePage(created).children[0] as BooleanElement;

    expect(syncBooleanBounds(boolEl)).toBe(boolEl);

    const moved: BooleanElement = {
      ...boolEl,
      children: boolEl.children.map((c, idx) => (idx === 1 ? { ...c, x: 100, width: 80 } : c))
    };
    const [laidOut] = relayoutDocumentTree([moved]) as BooleanElement[];
    expect(laidOut).not.toBe(moved);
    expect(laidOut.width).toBe(180);
    expect(compileBooleanElement(laidOut).d).toContain("180");
    expect(relayoutDocumentTree([laidOut])[0]).toBe(laidOut);
  });

  it("skips hidden children without deleting them and flips subtract when reordering", () => {
    const el: BooleanElement = {
      id: "bool_1",
      type: "boolean",
      booleanOp: "subtract",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [
        rect("big", 0, 0, 100, 100),
        rect("small", 25, 25, 50, 50)
      ]
    };

    const withHole = compileBooleanElement(el);
    expect(withHole.rings).toHaveLength(2);

    const hiddenSmall: BooleanElement = {
      ...el,
      children: [el.children[0], { ...el.children[1], visible: false }]
    };
    const noHole = compileBooleanElement(hiddenSmall);
    expect(noHole.rings).toHaveLength(1);
    expect(hiddenSmall.children).toHaveLength(2);

    const reordered: BooleanElement = {
      ...el,
      children: [el.children[1], el.children[0]]
    };
    const reversed = compileBooleanElement(reordered);
    expect(reversed.isEmpty).toBe(true);
    expect(reversed.d).toBe("");
  });

  it("supports recursive nested booleans Union(Subtract(A, B), C)", () => {
    const inner: BooleanElement = {
      id: "inner",
      type: "boolean",
      booleanOp: "subtract",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [rect("a", 0, 0, 100, 100), rect("b", 25, 25, 50, 50)]
    };
    const outer: BooleanElement = {
      id: "outer",
      type: "boolean",
      booleanOp: "union",
      x: 10,
      y: 20,
      width: 150,
      height: 100,
      children: [inner, rect("c", 80, 0, 70, 100)]
    };

    const synced = syncBooleanBounds(outer);
    const compiled = compileBooleanElement(synced);
    expect(compiled.isEmpty).toBe(false);
    expect(compiled.rings).toHaveLength(2);
    expect(synced.width).toBe(150);
    expect(ringArea(compiled.rings)).toBeGreaterThan(100 * 100);
  });

  it("compensates world pivot under rotation and flipX so child world positions have zero drift", () => {
    const boolEl: BooleanElement = {
      id: "rot_bool",
      type: "boolean",
      booleanOp: "union",
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      rotation: 37,
      flipX: true,
      children: [
        rect("c1", 20, 10, 40, 50),
        rect("c2", 40, 20, 40, 50)
      ]
    };

    const worldOfChildCorner = (parent: BooleanElement, child: DesignElement) => {
      const pivot = elementPivot(parent);
      const m = elementTransformMatrix(parent, pivot.x, pivot.y);
      return transformPoint(m, { x: parent.x + child.x, y: parent.y + child.y });
    };

    const beforeC1 = worldOfChildCorner(boolEl, boolEl.children[0]);
    const beforeC2 = worldOfChildCorner(boolEl, boolEl.children[1]);

    const synced = syncBooleanBounds(boolEl);
    expect(synced.width).toBe(60);
    expect(synced.height).toBe(60);

    const afterC1 = worldOfChildCorner(synced, synced.children[0]);
    const afterC2 = worldOfChildCorner(synced, synced.children[1]);

    expect(afterC1.x).toBeCloseTo(beforeC1.x, 1);
    expect(afterC1.y).toBeCloseTo(beforeC1.y, 1);
    expect(afterC2.x).toBeCloseTo(beforeC2.x, 1);
    expect(afterC2.y).toBeCloseTo(beforeC2.y, 1);
  });

  it("keeps empty intersect container with fallback children AABB without deleting anything", () => {
    const disjoint: BooleanElement = {
      id: "empty_inter",
      type: "boolean",
      booleanOp: "intersect",
      x: 10,
      y: 20,
      width: 10,
      height: 10,
      children: [
        rect("left", 0, 0, 40, 40),
        rect("right", 100, 10, 50, 30)
      ]
    };

    const compiled = compileBooleanElement(disjoint);
    expect(compiled.isEmpty).toBe(true);
    expect(compiled.d).toBe("");

    const synced = syncBooleanBounds(disjoint);
    expect(synced.children).toHaveLength(2);
    expect(synced.width).toBe(150);
    expect(synced.height).toBe(40);

    const doc = updateActivePageElements(createEmptyDocument(), [synced]);
    const diags = validateDocument(doc);
    expect(diags.filter((d) => d.level === "error")).toEqual([]);
    expect(diags.some((d) => d.level === "info" && d.elementId === "empty_inter")).toBe(true);
  });

  it("applies uniform borderRadius via VectorNetwork corner-radius and preview skips curve-fitting", () => {
    const el: BooleanElement = {
      id: "rounded_bool",
      type: "boolean",
      booleanOp: "union",
      x: 0,
      y: 0,
      width: 120,
      height: 80,
      borderRadius: 10,
      children: [
        rect("r1", 0, 0, 80, 80),
        rect("r2", 40, 0, 80, 80)
      ]
    };

    const full = compileBooleanElement(el);
    expect(full.isEmpty).toBe(false);
    expect(full.d).toContain("C ");

    const preview = compileBooleanElement(el, { preview: true });
    expect(preview.d).not.toContain("C ");
    expect(preview.d).toContain("L ");
  });

  it("bakes BooleanElement to PathElement via flattenBooleanElement and flattenElement", () => {
    const el: BooleanElement = {
      id: "bake_me",
      type: "boolean",
      booleanOp: "subtract",
      name: "Cutout",
      x: 20,
      y: 30,
      width: 100,
      height: 100,
      rotation: 15,
      opacity: 0.75,
      fills: [{ type: "solid", color: "#1B72FF" }],
      strokes: [{ color: "#FFFFFF", width: 2 }],
      isMask: true,
      children: [
        rect("outer", 0, 0, 100, 100),
        rect("hole", 25, 25, 50, 50)
      ]
    };

    const baked = flattenBooleanElement(el);
    expect(baked.type).toBe("path");
    expect(baked.name).toBe("Cutout");
    expect(baked.x).toBe(20);
    expect(baked.y).toBe(30);
    expect(baked.rotation).toBe(15);
    expect(baked.opacity).toBe(0.75);
    expect(baked.isMask).toBe(true);
    expect(baked.fillRule).toBe("evenodd");
    expect(baked.network?.vertices.length).toBeGreaterThanOrEqual(8);
    expect(baked.network?.regions?.[0]?.loops).toHaveLength(2);
    expect(flattenElement(el).type).toBe("path");
  });

  it("scales BooleanElement children, nested boolean, and borderRadius cleanly", () => {
    const nested: BooleanElement = {
      id: "inner_b",
      type: "boolean",
      booleanOp: "union",
      x: 10,
      y: 10,
      width: 60,
      height: 40,
      borderRadius: 4,
      children: [rect("r1", 0, 0, 40, 40), rect("r2", 20, 0, 40, 40)]
    };
    const outer: BooleanElement = {
      id: "outer_b",
      type: "boolean",
      booleanOp: "union",
      x: 0,
      y: 0,
      width: 100,
      height: 80,
      borderRadius: 8,
      children: [nested, rect("r3", 40, 20, 60, 60)]
    };

    const geomScaled = scaleElementGeometry(outer, 2, 2);
    const innerScaled = geomScaled.children[0] as BooleanElement;
    expect(innerScaled.x).toBe(20);
    expect(innerScaled.y).toBe(20);
    expect(innerScaled.width).toBe(120);
    expect(innerScaled.height).toBe(80);
    expect(innerScaled.borderRadius).toBe(8);
    expect(innerScaled.children[0].width).toBe(80);

    const fullScaled = scaleElement(outer, 2, 2);
    expect(fullScaled.borderRadius).toBe(16);
    expect((fullScaled.children[0] as BooleanElement).width).toBe(120);
  });

  it("hit-tests exact geometry for non-rect shapes and rotated nested booleans", () => {
    const circle: DesignElement = {
      id: "c1",
      type: "ellipse",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fills: [{ type: "solid", color: "#3B82F6" }]
    };
    const rotInner: BooleanElement = {
      id: "rot_inner",
      type: "boolean",
      booleanOp: "union",
      x: 200,
      y: 100,
      width: 100,
      height: 20,
      rotation: 90,
      children: [rect("ri1", 0, 0, 60, 20), rect("ri2", 40, 0, 60, 20)]
    };
    const doc = updateActivePageElements(createEmptyDocument(), [circle, rotInner]);

    expect(pointHitsElement(doc, circle, 50, 50)).toBe(true);
    expect(pointHitsElement(doc, circle, 3, 3)).toBe(false);

    expect(pointHitsElement(doc, rotInner, 250, 145)).toBe(true);
    expect(pointHitsElement(doc, rotInner, 295, 110)).toBe(false);
  });

  it("only drills into a selected BooleanElement's hole when allowDrillIntoSelected is true, but allows single-click sibling switching once drilled in", () => {
    const sub: BooleanElement = {
      id: "sub_hole",
      type: "boolean",
      booleanOp: "subtract",
      x: 0,
      y: 0,
      width: 140,
      height: 140,
      children: [rect("outer", 0, 0, 140, 140), rect("hole", 40, 40, 60, 60)]
    };
    const doc = updateActivePageElements(createEmptyDocument(), [sub]);

    expect(findActiveBooleanChildAtPoint(doc, new Set(["sub_hole"]), 70, 70, false)).toBeNull();
    expect(findActiveBooleanChildAtPoint(doc, new Set(["sub_hole"]), 70, 70, true)?.id).toBe("hole");
    expect(findActiveBooleanChildAtPoint(doc, new Set(["outer"]), 70, 70, false)?.id).toBe("hole");
  });

  it("propagates inner boolean borderRadius into outer nested boolean compilation", () => {
    const innerSharp: BooleanElement = {
      id: "in_s",
      type: "boolean",
      booleanOp: "union",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [rect("a", 0, 0, 100, 100), rect("b", 20, 20, 60, 60)]
    };
    const innerRounded: BooleanElement = { ...innerSharp, id: "in_r", borderRadius: 24 };
    const outerSharp: BooleanElement = {
      id: "out_s",
      type: "boolean",
      booleanOp: "union",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [innerSharp, rect("c", 40, 40, 20, 20)]
    };
    const outerRounded: BooleanElement = {
      ...outerSharp,
      id: "out_r",
      children: [innerRounded, rect("c", 40, 40, 20, 20)]
    };

    const areaSharp = ringArea(compileBooleanElement(outerSharp).rings);
    const areaRounded = ringArea(compileBooleanElement(outerRounded).rings);
    expect(areaRounded).toBeLessThan(areaSharp - 200);
  });
});
