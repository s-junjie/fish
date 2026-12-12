import { describe, it, expect } from "vitest";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { getActivePage } from "../src/core/dsl/document-ops";
import { findElementById, findParentById, isContainer } from "../src/core/geometry/tree-query";
import { BOOLEAN_OPS } from "../src/core/dsl/schema-enums";
import type { BooleanElement } from "../src/core/dsl/types";

const baseDoc = (elements: unknown[]) => ({
  version: "0.1",
  canvas: { width: 800, height: 600, unit: "px" },
  elements
});

describe("WP-1: boolean DSL contract and normalizer", () => {
  it("normalizes all four booleanOp values and treats boolean as a container", () => {
    for (const op of BOOLEAN_OPS) {
      const { document, repairs } = normalizeDesignDocument(
        baseDoc([
          {
            id: `bool_${op}`,
            type: "boolean",
            booleanOp: op,
            x: 10,
            y: 20,
            width: 100,
            height: 80,
            borderRadius: 6,
            fills: [{ type: "solid", color: "#E8A33D" }],
            strokes: [{ color: "#FFFFFF", width: 2 }],
            children: [
              { id: `r1_${op}`, type: "rect", x: 0, y: 0, width: 60, height: 60, fills: [{ type: "solid", color: "#111111" }] },
              { id: `e1_${op}`, type: "ellipse", x: 40, y: 20, width: 60, height: 60, fills: [{ type: "solid", color: "#222222" }] }
            ]
          }
        ]) as never
      );
      expect(repairs).toEqual([]);
      const el = getActivePage(document).children[0] as BooleanElement;
      expect(el.type).toBe("boolean");
      expect(el.booleanOp).toBe(op);
      expect(el.borderRadius).toBe(6);
      expect(el.children).toHaveLength(2);
      expect(isContainer(el)).toBe(true);
      expect(findElementById(getActivePage(document).children, `r1_${op}`)?.id).toBe(`r1_${op}`);
      expect(findParentById(getActivePage(document).children, `e1_${op}`)?.id).toBe(`bool_${op}`);
    }
  });

  it("repairs invalid or missing booleanOp to union", () => {
    const missing = normalizeDesignDocument(
      baseDoc([{ id: "b1", type: "boolean", children: [] }]) as never
    );
    const el1 = getActivePage(missing.document).children[0] as BooleanElement;
    expect(el1.booleanOp).toBe("union");
    expect(missing.repairs.some((r) => r.path.endsWith("/booleanOp"))).toBe(true);

    const invalid = normalizeDesignDocument(
      baseDoc([{ id: "b2", type: "boolean", booleanOp: "xor", children: [] }]) as never
    );
    const el2 = getActivePage(invalid.document).children[0] as BooleanElement;
    expect(el2.booleanOp).toBe("union");
    expect(invalid.repairs.some((r) => r.path.endsWith("/booleanOp") && r.message.includes("xor"))).toBe(true);
  });

  it("infers type boolean when booleanOp is present without type", () => {
    const { document, repairs } = normalizeDesignDocument(
      baseDoc([
        {
          id: "b_inferred",
          booleanOp: "intersect",
          children: [{ id: "c1", type: "rect", width: 20, height: 20 }]
        }
      ]) as never
    );
    const el = getActivePage(document).children[0] as BooleanElement;
    expect(el.type).toBe("boolean");
    expect(el.booleanOp).toBe("intersect");
    expect(repairs.some((r) => r.kind === "type" && r.message.includes('"boolean"'))).toBe(true);
  });

  it("drops and reports display, autoLayout, overflow, scrollX/Y, layoutGuides, and slide", () => {
    const { document, repairs } = normalizeDesignDocument(
      baseDoc([
        {
          id: "b_bad",
          type: "boolean",
          booleanOp: "exclude",
          display: "flex",
          autoLayout: { mode: "flex" },
          overflow: "hidden",
          scrollX: 10,
          scrollY: 20,
          layoutGuides: [{ kind: "grid", size: 8 }],
          slide: { transition: "dissolve" },
          children: [{ id: "c1", type: "rect", width: 20, height: 20 }]
        }
      ]) as never
    );
    const el = getActivePage(document).children[0] as unknown as Record<string, unknown>;
    expect(el.display).toBeUndefined();
    expect(el.autoLayout).toBeUndefined();
    expect(el.overflow).toBeUndefined();
    expect(el.scrollX).toBeUndefined();
    expect(el.scrollY).toBeUndefined();
    expect(el.layoutGuides).toBeUndefined();
    expect(el.slide).toBeUndefined();
    const repairPaths = repairs.map((r) => r.path);
    expect(repairPaths.some((p) => p.endsWith("/display"))).toBe(true);
    expect(repairPaths.some((p) => p.endsWith("/autoLayout"))).toBe(true);
    expect(repairPaths.some((p) => p.endsWith("/overflow"))).toBe(true);
    expect(repairPaths.some((p) => p.endsWith("/scrollX"))).toBe(true);
    expect(repairPaths.some((p) => p.endsWith("/scrollY"))).toBe(true);
    expect(repairPaths.some((p) => p.endsWith("/layoutGuides"))).toBe(true);
    expect(repairPaths.some((p) => p.endsWith("/slide"))).toBe(true);
  });

  it("normalizes nested boolean elements recursively", () => {
    const { document, repairs } = normalizeDesignDocument(
      baseDoc([
        {
          id: "outer",
          type: "boolean",
          booleanOp: "union",
          children: [
            {
              id: "inner",
              type: "boolean",
              booleanOp: "subtract",
              children: [
                { id: "a", type: "rect", x: 0, y: 0, width: 40, height: 40, fills: [{ type: "solid", color: "#111111" }] },
                { id: "b", type: "ellipse", x: 10, y: 10, width: 20, height: 20, fills: [{ type: "solid", color: "#222222" }] }
              ]
            },
            { id: "c", type: "rect", x: 30, y: 0, width: 40, height: 40, fills: [{ type: "solid", color: "#333333" }] }
          ]
        }
      ]) as never
    );
    expect(repairs).toEqual([]);
    const outer = getActivePage(document).children[0] as BooleanElement;
    expect(outer.children[0].type).toBe("boolean");
    expect((outer.children[0] as BooleanElement).booleanOp).toBe("subtract");
    expect((outer.children[0] as BooleanElement).children).toHaveLength(2);
  });
});
