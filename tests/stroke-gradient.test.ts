import { describe, it, expect } from "vitest";
import { CanvasDefs } from "../src/ui/canvas/CanvasDefs";
import { GradientDef } from "../src/ui/canvas/GradientDef";
import { SvgLineArrowNode } from "../src/ui/canvas/SvgLineArrowNode";
import { InstanceNode } from "../src/ui/canvas/InstanceNode";
import type { ComponentElement, DesignDocument, DesignElement, InstanceElement, LineElement } from "../src/core/dsl/types";
import { defsMarkup } from "./support/defs";
import { resolveInstanceBox } from "../src/core/interactions/instance-inherit";

const linearGrad = {
  type: "linear-gradient" as const,
  angle: 90,
  from: "#FF0000",
  to: "#0000FF",
  stops: [
    { offset: 0, color: "#FF0000" },
    { offset: 1, color: "#0000FF" }
  ]
};

const radialGrad = {
  type: "radial-gradient" as const,
  from: "#FF0000",
  to: "#0000FF",
  center: { x: 0.5, y: 0.5 },
  rx: 0.5,
  ry: 0.5,
  stops: [
    { offset: 0, color: "#FF0000" },
    { offset: 1, color: "#0000FF" }
  ]
};

const makeDoc = (elements: DesignElement[]): DesignDocument =>
  ({
    version: "0.1",
    activePageId: "p1",
    pages: [{ id: "p1", name: "Page 1", width: 800, height: 600, children: elements }]
  }) as unknown as DesignDocument;

const collectNodes = (node: any, out: any[] = []): any[] => {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, out);
    return out;
  }
  if (typeof node !== "object") return out;
  if (node.type === GradientDef) {
    return collectNodes(GradientDef(node.props), out);
  }
  out.push(node);
  if (node.props?.children) collectNodes(node.props.children, out);
  return out;
};

describe("Stroke gradient rendering", () => {
  it("emits userSpaceOnUse gradients for horizontal and vertical lines", () => {
    const hLine: LineElement = {
      id: "h1",
      type: "line",
      name: "HLine",
      x: 50,
      y: 80,
      width: 200,
      height: 0,
      dx: 200,
      dy: 0,
      strokes: [{ width: 4, color: "#FF0000", paint: linearGrad }]
    };
    const vLine: LineElement = {
      id: "v1",
      type: "line",
      name: "VLine",
      x: 30,
      y: 20,
      width: 0,
      height: 150,
      dx: 0,
      dy: 150,
      strokes: [{ width: 4, color: "#FF0000", paint: radialGrad }]
    };
    const doc = makeDoc([hLine, vLine]);
    const nodes = collectNodes(
      defsMarkup(
        CanvasDefs({
          allElements: [hLine, vLine],
          selectedIds: new Set(),
          docRef: { current: doc }
        })
      )
    );

    const hGrad = nodes.find((n) => n.type === "linearGradient" && n.props?.id === "grad_stroke_h1_0");
    expect(hGrad).toBeTruthy();
    expect(hGrad.props.gradientUnits).toBe("userSpaceOnUse");
    expect(hGrad.props.x1).toBe(0);
    expect(hGrad.props.x2).toBe(200);

    const vGrad = nodes.find((n) => n.type === "radialGradient" && n.props?.id === "grad_stroke_v1_0");
    expect(vGrad).toBeTruthy();
    expect(vGrad.props.gradientUnits).toBe("userSpaceOnUse");
  });

  it("renders SvgLineArrowNode in local AABB coords with grad_stroke url", () => {
    const line: LineElement = {
      id: "l1",
      type: "line",
      name: "Line",
      x: 120,
      y: 80,
      width: 100,
      height: 0,
      dx: -100,
      dy: 0,
      strokes: [{ width: 4, color: "#FF0000", paint: linearGrad }]
    };
    const vnode = SvgLineArrowNode({
      el: line,
      isArrow: false,
      activeStrokes: line.strokes,
      strokeLayerIndex: (_s, i) => i,
      ctx: {
        docRef: { current: makeDoc([line]) },
        onElementMouseDown: () => {},
        defsPrefix: ""
      } as any,
      onDoubleClick: () => {}
    });

    expect(vnode.props.transform).toBe("translate(20, 80)");
    const lines = collectNodes(vnode).filter((n) => n.type === "line" && n.props?.stroke !== "transparent");
    expect(lines).toHaveLength(1);
    expect(lines[0].props.x1).toBe(100);
    expect(lines[0].props.x2).toBe(0);
    expect(lines[0].props.stroke).toBe("url(#grad_stroke_l1_0)");
  });

  it("emits and references grad_stroke for component instances inheriting master strokes", () => {
    const master: ComponentElement = {
      id: "comp1",
      type: "component",
      name: "Card",
      x: 0,
      y: 0,
      width: 120,
      height: 80,
      fills: [{ type: "solid", color: "#FFFFFF" }],
      strokes: [{ width: 3, color: "#FF0000", paint: linearGrad }],
      children: []
    };
    const inst: InstanceElement = {
      id: "inst1",
      type: "instance",
      name: "Card Inst",
      componentId: "comp1",
      x: 200,
      y: 40,
      width: 120,
      height: 80
    };
    const doc = makeDoc([master, inst]);
    const defNodes = collectNodes(
      defsMarkup(
        CanvasDefs({
          allElements: [master, inst],
          selectedIds: new Set(),
          docRef: { current: doc }
        })
      )
    );
    expect(defNodes.some((n) => n.props?.id === "grad_stroke_inst1_0")).toBe(true);

    const box = resolveInstanceBox(inst, master);
    const vnode = InstanceNode({
      el: inst,
      master,
      box,
      isSelected: false,
      isMaskStencil: false,
      ctx: {
        docRef: { current: doc },
        onElementMouseDown: () => {},
        defsPrefix: ""
      } as any,
      onDoubleClick: () => {},
      renderChildren: () => []
    });
    const strokePaths = collectNodes(vnode).filter(
      (n) => n.type === "path" && n.props?.stroke && n.props.stroke !== "transparent"
    );
    expect(strokePaths).toHaveLength(1);
    expect(strokePaths[0].props.stroke).toBe("url(#grad_stroke_inst1_0)");
  });
});
