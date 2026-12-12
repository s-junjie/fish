import { describe, it, expect } from "vitest";
import { h } from "preact";
import { renderNodeList, SvgNodeRenderer } from "../src/ui/canvas/SvgElementRenderer";
import { CanvasDefs, ElementDefs } from "../src/ui/canvas/CanvasDefs";
import { maskClipDef, maskLayerDef } from "../src/ui/canvas/mask-defs";
import { BooleanChildOverlay } from "../src/ui/canvas/BooleanOverlay";
import type { NodeRenderContext } from "../src/ui/canvas/NodeRenderContext";
import { getShapeLocalPath } from "../src/core/geometry/gradient-utils";
import { createEmptyDocument } from "../src/core/data-bridge";
import { updateActivePageElements } from "../src/core/dsl/document-ops";
import type {
  BooleanElement,
  ComponentElement,
  DesignDocument,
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

const makeCtx = (doc: DesignDocument, overrides: Partial<NodeRenderContext> = {}): NodeRenderContext => ({
  selectedIds: new Set(),
  setSelectedIds: () => {},
  docRef: { current: doc },
  zoom: 1,
  rasterScale: 1,
  activeTool: "select",
  worldBounds: new Map(),
  dragOverFrameId: null,
  editingCanvasTextId: null,
  canvasTextDraft: "",
  setCanvasTextDraft: () => {},
  canvasTextInputRef: { current: null },
  onElementMouseDown: () => {},
  onStartCanvasTextEdit: () => {},
  onCommitCanvasText: () => {},
  onCancelCanvasText: () => {},
  frameTitles: false,
  ...overrides
});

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
  it("renders only the compiled evenodd boolean silhouette and never paints children separately", () => {
    const boolEl = subtractBool();
    const doc = updateActivePageElements(createEmptyDocument(), [boolEl]);
    const nodes = collect(
      SvgNodeRenderer({
        el: boolEl,
        isSelected: false,
        isDragOver: false,
        isEditingText: false,
        isEditingPath: false,
        isMaskStencil: false,
        ctx: makeCtx(doc)
      })
    );

    expect(nodes.some((n) => n.props?.["data-element-id"] === "child_outer")).toBe(false);
    expect(nodes.some((n) => n.props?.["data-element-id"] === "child_hole")).toBe(false);

    const paths = nodes.filter((n) => n.type === "path");
    expect(paths.some((p) => p.props?.fill === "#E8A33D" && p.props?.fillRule === "evenodd")).toBe(true);
    expect(paths.some((p) => p.props?.fill === "#112233" || p.props?.fill === "#445566")).toBe(false);
    expect(getShapeLocalPath(boolEl)).toContain("M ");
  });

  it("renders an empty hit placeholder rect when boolean result is empty", () => {
    const emptyBool: BooleanElement = {
      id: "empty_b",
      type: "boolean",
      booleanOp: "intersect",
      x: 0,
      y: 0,
      width: 120,
      height: 40,
      fills: [{ type: "solid", color: "#E8A33D" }],
      children: [rect("a", 0, 0, 30, 40), rect("b", 90, 0, 30, 40)]
    };
    const doc = updateActivePageElements(createEmptyDocument(), [emptyBool]);
    const nodes = collect(
      SvgNodeRenderer({
        el: emptyBool,
        isSelected: false,
        isDragOver: false,
        isEditingText: false,
        isEditingPath: false,
        isMaskStencil: false,
        ctx: makeCtx(doc)
      })
    );
    const hitRect = nodes.find((n) => n.type === "rect" && n.props?.["data-hit"] === "true");
    expect(hitRect).toBeTruthy();
    expect(hitRect.props.width).toBe(120);
    expect(hitRect.props.height).toBe(40);
  });

  it("exports compiled evenodd path in maskClipDef and maskLayerDef", () => {
    const boolMask: BooleanElement = {
      ...subtractBool("mask_b"),
      isMask: true
    };
    const clip = maskClipDef(boolMask, null);
    const clipPaths = collect(clip).filter((n) => n.type === "path");
    expect(clipPaths).toHaveLength(1);
    expect(clipPaths[0].props.clipRule).toBe("evenodd");

    const layer = maskLayerDef({ ...boolMask, opacity: 0.5 }, { box: null, fills: boolMask.fills ?? [] });
    const layerPaths = collect(layer).filter((n) => n.type === "path");
    expect(layerPaths).toHaveLength(1);
    expect(layerPaths[0].props.fillRule).toBe("evenodd");
  });

  it("emits defs for boolean gradients and skips unrendered internal child defs", () => {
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
    const defs = CanvasDefs({
      allElements: [boolWithGrad],
      selectedIds: new Set(),
      docRef: { current: doc }
    });
    const nodes = collect(defs);
    expect(nodes.some((n) => n.props?.id === "grad_fill_bool_grad_0")).toBe(true);
    expect(nodes.some((n) => n.props?.id === "grad_fill_child_grad_0")).toBe(false);
  });

  it("renders BooleanElement inside component instances and applies fill/visibility overrides", () => {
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
    const nodes = collect(
      SvgNodeRenderer({
        el: inst,
        isSelected: false,
        isDragOver: false,
        isEditingText: false,
        isEditingPath: false,
        isMaskStencil: false,
        ctx: makeCtx(doc)
      })
    );
    const paths = nodes.filter((n) => n.type === "path");
    expect(paths.some((p) => p.props?.fill === "#1B72FF" && p.props?.fillRule === "evenodd")).toBe(true);
    const hitPath = paths.find((p) => p.props?.["data-hit"] === "true" && p.props?.fillRule === "evenodd");
    expect((hitPath.props.d.match(/M/g) || []).length).toBe(1);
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
