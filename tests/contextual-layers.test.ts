import { describe, expect, it } from "vitest";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import type { ComponentElement, DesignDocument, DesignElement, FrameElement, InstanceElement } from "../src/core/dsl/types";
import { ancestorChain } from "../src/core/interactions/component-swap";
import { collectContextualLayerRows } from "../src/ui/canvas-hud/ContextualLayersSection";

const rect = (id: string, name = id): DesignElement =>
  ({ id, name, type: "rect", x: 0, y: 0, width: 10, height: 10 }) as DesignElement;

const frame = (
  id: string,
  children: DesignElement[] = [],
  extra: Partial<FrameElement> = {}
): FrameElement => ({
  id,
  name: id,
  type: "frame",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  children,
  ...extra
});

const makeDoc = (children: DesignElement[]): DesignDocument => {
  const canvas = { background: { type: "solid" as const, color: "#FFFFFF" }, unit: "px" as const };
  return {
    id: "doc_1",
    version: LATEST_DOCUMENT_VERSION,
    name: "Test",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas,
    activePageId: "page_1",
    pages: [{ id: "page_1", name: "Page 1", canvas, children }]
  };
};

describe("collectContextualLayerRows", () => {
  it("returns only the current leaf layer when it has no children", () => {
    const leaf = rect("leaf");
    const doc = makeDoc([rect("sibling"), leaf]);
    const rows = collectContextualLayerRows(doc, leaf, new Set([leaf.id]));

    expect(rows.map((r) => ({ id: r.el.id, depth: r.depth, hasChildren: r.hasChildren, isExpanded: r.isExpanded }))).toEqual([
      { id: "leaf", depth: 0, hasChildren: false, isExpanded: false }
    ]);
  });

  it("includes only the current layer and its descendants, excluding parent and siblings", () => {
    const grandChild = rect("grand");
    const childA = frame("childA", [grandChild]);
    const childB = rect("childB");
    const target = frame("target", [childA, childB]);
    const parent = frame("parent", [rect("sibling"), target]);
    const doc = makeDoc([parent, rect("outside")]);

    const rows = collectContextualLayerRows(doc, target, new Set([target.id]));
    expect(rows.map((r) => [r.el.id, r.depth, r.hasChildren, r.isExpanded])).toEqual([
      ["target", 0, true, true],
      ["childB", 1, false, false],
      ["childA", 1, true, false]
    ]);

    const expanded = collectContextualLayerRows(doc, target, new Set([target.id, childA.id]));
    expect(expanded.map((r) => [r.el.id, r.depth])).toEqual([
      ["target", 0],
      ["childB", 1],
      ["childA", 1],
      ["grand", 2]
    ]);
  });

  it("uses flow order for auto-layout containers and z-order otherwise", () => {
    const flowParent = frame("flow", [rect("first"), rect("second")], {
      display: "flex",
      "flex-direction": "row"
    });
    const zParent = frame("free", [rect("first"), rect("second")]);
    const doc = makeDoc([flowParent, zParent]);

    expect(collectContextualLayerRows(doc, flowParent, new Set([flowParent.id])).map((r) => r.el.id)).toEqual([
      "flow",
      "first",
      "second"
    ]);
    expect(collectContextualLayerRows(doc, zParent, new Set([zParent.id])).map((r) => r.el.id)).toEqual([
      "free",
      "second",
      "first"
    ]);
  });

  it("collapses children when root is not in expandedIds", () => {
    const target = frame("target", [rect("child")]);
    const doc = makeDoc([target]);
    const rows = collectContextualLayerRows(doc, target, new Set());
    expect(rows.map((r) => [r.el.id, r.hasChildren, r.isExpanded])).toEqual([
      ["target", true, false]
    ]);
  });

  it("includes derived children for component instances", () => {
    const master: ComponentElement = {
      id: "comp_1",
      name: "Card",
      type: "component",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [rect("title"), rect("body")]
    };
    const instance: InstanceElement = {
      id: "inst_1",
      name: "Card Instance",
      type: "instance",
      componentId: "comp_1",
      x: 0,
      y: 0,
      width: 100,
      height: 100
    };
    const doc = makeDoc([master, instance]);
    const rows = collectContextualLayerRows(doc, instance, new Set([instance.id]));

    expect(rows).toHaveLength(3);
    expect(rows[0].el.id).toBe("inst_1");
    expect(rows[1].depth).toBe(1);
    expect(rows[2].depth).toBe(1);
    expect(rows.slice(1).map((r) => r.el.name)).toEqual(["body", "title"]);
  });

  it("resolves ancestorChain for normal children and derived instance children so root stays pinned", () => {
    const grand = rect("grand");
    const child = frame("child", [grand]);
    const master: ComponentElement = {
      id: "comp_1",
      name: "Card",
      type: "component",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [rect("title")]
    };
    const instance: InstanceElement = {
      id: "inst_1",
      name: "Card Instance",
      type: "instance",
      componentId: "comp_1",
      x: 0,
      y: 0,
      width: 100,
      height: 100
    };
    const root = frame("root", [child, instance]);
    const doc = makeDoc([master, root]);

    expect(ancestorChain(doc, "root").at(-1)?.id).toBe("root");
    expect(ancestorChain(doc, "child").some((el) => el.id === "root")).toBe(true);
    expect(ancestorChain(doc, "grand").some((el) => el.id === "root")).toBe(true);
    const derivedId = collectContextualLayerRows(doc, instance, new Set([instance.id]))[1].el.id;
    expect(ancestorChain(doc, derivedId).some((el) => el.id === "root")).toBe(true);
  });
});
