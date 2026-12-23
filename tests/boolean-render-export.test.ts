import { describe, it, expect } from "vitest";
import { BooleanChildOverlay } from "../src/ui/canvas/BooleanOverlay";
import { getShapeLocalPath } from "../src/core/geometry/gradient-utils";
import { createEmptyDocument } from "../src/core/data-bridge";
import { updateActivePageElements } from "../src/core/dsl/document-ops";
import { compileRenderScene } from "../src/core/engine/scene-graph";
import { serializeDocumentToSvgString } from "../src/core/export-svg-serialize";
import type {
  BooleanElement,
  ComponentElement,
  DesignElement,
  InstanceElement,
  RectElement
} from "../src/core/dsl/types";

const collect = (vnode: any, out: any[] = []): any[] => {
  if (vnode == null || typeof vnode !== "object") return out;
  if (Array.isArray(vnode)) {
    for (const item of vnode) collect(item, out);
    return out;
  }
  if (typeof vnode.type === "string") {
    out.push(vnode);
  } else if (typeof vnode.type === "function") {
    const inner = vnode.type.prototype?.render
      ? new vnode.type(vnode.props).render()
      : vnode.type(vnode.props);
    collect(inner, out);
    return out;
  }
  const children = vnode.props?.children;
  for (const c of Array.isArray(children) ? children : [children]) collect(c, out);
  return out;
};

const rect = (id: string, x: number, y: number, width: number, height: number, color = "#FF0000"): RectElement => ({
  id,
  type: "rect",
  x,
  y,
  width,
  height,
  fills: [{ type: "solid", color }]
});

const subtractBool = (id = "bool1"): BooleanElement => ({
  id,
  type: "boolean",
  booleanOp: "subtract",
  x: 10,
  y: 20,
  width: 100,
  height: 100,
  fills: [{ type: "solid", color: "#E8A33D" }],
  strokes: [{ color: "#FFFFFF", width: 2 }],
  children: [
    rect("child_outer", 0, 0, 100, 100, "#112233"),
    rect("child_hole", 25, 25, 50, 50, "#445566")
  ]
});

describe("WP-3: boolean rendering, masks, defs, overlay, and instance overrides", () => {
  it("compiles only the evenodd boolean silhouette and never paints children separately", () => {
    const boolEl = subtractBool();
    const doc = updateActivePageElements(createEmptyDocument(), [boolEl]);
    const scene = compileRenderScene(doc, [boolEl]);

    expect(scene.byId.has("child_outer")).toBe(false);
    expect(scene.byId.has("child_hole")).toBe(false);
    const node = scene.byId.get("bool1")!;
    expect(node.fillRule).toBe("evenodd");
    expect(node.shapePathD).toContain("M ");
    expect(getShapeLocalPath(boolEl)).toContain("M ");

    const svg = serializeDocumentToSvgString(doc);
    expect(svg).toContain('fill="#E8A33D"');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).not.toContain("#112233");
    expect(svg).not.toContain("#445566");
  });

  it("emits SVG defs for boolean gradients and skips unrendered internal child defs", () => {
    const boolWithGrad: BooleanElement = {
      id: "bool_grad",
      type: "boolean",
      booleanOp: "union",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fills: [{ type: "linear-gradient", from: "#FF0000", to: "#0000FF", angle: 90 }],
      children: [
        {
          id: "child_grad",
          type: "rect",
          x: 0,
          y: 0,
          width: 60,
          height: 60,
          fills: [{ type: "linear-gradient", from: "#00FF00", to: "#FFFFFF", angle: 0 }]
        },
        rect("child_r2", 40, 0, 60, 60)
      ]
    };
    const doc = updateActivePageElements(createEmptyDocument(), [boolWithGrad]);
    const svg = serializeDocumentToSvgString(doc);
    expect(svg).toContain("#FF0000");
    expect(svg).toContain("#0000FF");
    expect(svg).not.toContain("#00FF00");
  });

  it("compiles BooleanElement inside component instances and applies fill/visibility overrides", () => {
    const masterBool = subtractBool("m_bool");
    const master: ComponentElement = {
      id: "comp_bool",
      type: "component",
      x: 0,
      y: 0,
      width: 120,
      height: 120,
      children: [masterBool]
    };
    const inst: InstanceElement = {
      id: "inst_bool",
      type: "instance",
      x: 200,
      y: 50,
      width: 120,
      height: 120,
      componentId: "comp_bool",
      overrides: [
        { targetId: "m_bool", property: "fills", value: [{ type: "solid", color: "#1B72FF" }] },
        { targetId: "child_hole", property: "visible", value: false }
      ]
    };
    const elements: DesignElement[] = [master, inst];
    const doc = updateActivePageElements(createEmptyDocument(), elements);
    const scene = compileRenderScene(doc, [inst]);
    const boolNode = scene.nodes.find((n) => n.type === "boolean")!;
    expect(boolNode).toBeTruthy();
    expect(boolNode.fillRule).toBe("evenodd");
    expect((boolNode.fills[0] as { color?: string })?.color).toBe("#1B72FF");
    expect((boolNode.shapePathD.match(/M/g) || []).length).toBe(1);
  });

  it("renders wireframe contour and parent dashed box when a boolean child is selected", () => {
    const boolEl = subtractBool("parent_b");
    const doc = updateActivePageElements(createEmptyDocument(), [boolEl]);
    const overlay = BooleanChildOverlay({
      doc,
      elements: [boolEl.children[1]],
      zoom: 1
    });
    const nodes = collect(overlay);
    const parentOutline = nodes.find((n) => n.props?.["data-boolean-parent-outline"] === "parent_b");
    const childWire = nodes.find((n) => n.props?.["data-boolean-child-wireframe"] === "child_hole");
    expect(parentOutline).toBeTruthy();
    expect(childWire).toBeTruthy();
    expect(childWire.props.d).toContain("M 0 0");
  });
});
