import { describe, expect, it } from "vitest";
import { Fragment } from "preact";
import type { ComponentElement, DesignDocument, DesignElement, InstanceElement, PathElement, RectElement } from "../src/core/dsl/types";
import { getShapeLocalPath } from "../src/core/geometry/gradient-utils";
import { scaleElementGeometry } from "../src/core/geometry/scale-geometry";
import { validateDocument } from "../src/core/validate";
import { performBooleanOperation } from "../src/core/geometry/boolean-ops";
import { convertShapeToPathElement, ensurePathNetwork } from "../src/core/geometry/path-convert";
import { flattenElement } from "../src/core/geometry/path-ops";
import { CanvasDefs } from "../src/ui/canvas/CanvasDefs";
import { VectorNetworkShape } from "../src/ui/canvas/VectorNetworkShape";
import { compileVectorNetwork } from "../src/core/geometry/vector-network";
import { resolveInstanceContent } from "../src/core/interactions/instance-resolve";
import { defById } from "./support/defs";

const twoCellNetwork = (): PathElement => ({
  id: "grid2",
  type: "path",
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  fills: [{ type: "solid", color: "#3366FF" }],
  strokes: [{ width: 2, color: "#111111" }],
  network: {
    vertices: [
      { x: 0, y: 0, cornerRadius: 4 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
      { x: 50, y: 50 },
      { x: 0, y: 50 }
    ],
    segments: [
      { start: 0, end: 1 },
      { start: 1, end: 2 },
      { start: 2, end: 3 },
      { start: 3, end: 4 },
      { start: 4, end: 5 },
      { start: 5, end: 0 },
      { start: 1, end: 4 }
    ],
    regions: [
      { windingRule: "nonzero", loops: [[0, 6, 4, 5]] },
      {
        windingRule: "nonzero",
        loops: [[1, 2, 3, 6]],
        fills: [{ type: "linear-gradient", from: "#FF0000", to: "#FFFF00", angle: 90 }]
      }
    ]
  }
});

const collectNodes = (vnode: any, out: any[] = []): any[] => {
  if (!vnode) return out;
  if (Array.isArray(vnode)) {
    for (const c of vnode) collectNodes(c, out);
    return out;
  }
  if (typeof vnode !== "object") return out;
  if (typeof vnode.type === "function") {
    collectNodes(vnode.type(vnode.props), out);
    return out;
  }
  if (vnode.type === Fragment) {
    collectNodes(vnode.props?.children, out);
    return out;
  }
  out.push(vnode);
  collectNodes(vnode.props?.children, out);
  return out;
};

describe("vector-network WP-3 integration", () => {
  it("resolves getShapeLocalPath and scaleElementGeometry for network paths", () => {
    const el = twoCellNetwork();
    const localD = getShapeLocalPath(el);
    expect(localD.length).toBeGreaterThan(10);
    expect(localD).toContain("C");

    const scaled = scaleElementGeometry(el, 2, 3);
    expect(scaled.network?.vertices[2]).toEqual({ x: 200, y: 0 });
    expect(scaled.network?.vertices[0].cornerRadius).toBe(8);
  });

  it("validates network bounds in validateDocument", () => {
    const overhang: PathElement = {
      ...twoCellNetwork(),
      width: 40,
      height: 40
    };
    const doc: DesignDocument = {
      version: "0.1",
      id: "doc1",
      name: "test",
      createdAt: "",
      updatedAt: "",
      canvas: { width: 400, height: 300, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      activePageId: "p1",
      pages: [{ id: "p1", name: "Page 1", canvas: { width: 400, height: 300, unit: "px", background: { type: "solid", color: "#FFFFFF" } }, children: [overhang] }]
    };
    const diags = validateDocument(doc);
    expect(diags.some((d) => d.level === "warning" && d.message.includes("Path data outside local box"))).toBe(true);
  });

  it("performs boolean union between a network path and a rect", () => {
    const netEl: PathElement = {
      id: "n1",
      type: "path",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      network: {
        vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
        segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }, { start: 2, end: 3 }, { start: 3, end: 0 }],
        regions: [{ windingRule: "nonzero", loops: [[0, 1, 2, 3]] }]
      }
    };
    const rectEl: RectElement = {
      id: "r1",
      type: "rect",
      x: 50,
      y: 0,
      width: 100,
      height: 100
    };
    const doc: DesignDocument = {
      version: "0.1",
      id: "doc2",
      name: "bool",
      createdAt: "",
      updatedAt: "",
      canvas: { width: 400, height: 300, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      activePageId: "p1",
      pages: [{ id: "p1", name: "Page 1", canvas: { width: 400, height: 300, unit: "px", background: { type: "solid", color: "#FFFFFF" } }, children: [netEl, rectEl] }]
    };
    const res = performBooleanOperation(doc, new Set(["n1", "r1"]), "union");
    expect(res.newElementId).toBeTruthy();
    const outEl = res.doc.pages[0].children[0] as PathElement;
    expect(outEl.width).toBeCloseTo(150, 0);
  });

  it("converts shapes with asNetwork and flattens curved networks", () => {
    const rect: RectElement = { id: "rc", type: "rect", x: 0, y: 0, width: 60, height: 40, borderRadius: 10 };
    const netPath = convertShapeToPathElement(rect, { asNetwork: true })!;
    expect(netPath.d).toBeUndefined();
    expect(netPath.network?.vertices.length).toBeGreaterThanOrEqual(4);
    expect(ensurePathNetwork(netPath)).toBe(netPath.network);

    const flat = flattenElement(netPath) as PathElement;
    expect(flat.network?.segments.every((s) => !s.tangentStart && !s.tangentEnd)).toBe(true);
    expect(flat.network?.regions?.length).toBe(1);
  });

  it("emits scoped region defs in CanvasDefs and renders multi-region fills and custom caps", () => {
    const el: PathElement = {
      ...twoCellNetwork(),
      network: {
        ...twoCellNetwork().network!,
        vertices: twoCellNetwork().network!.vertices.map((v, i) =>
          i === 0 ? { ...v, strokeCap: "round" } : v
        )
      }
    };
    const defs = CanvasDefs({ allElements: [el], selectedIds: new Set() });
    expect(defById(defs, "grad_rfill_grid2_1_0")).toBeTruthy();

    const compiled = compileVectorNetwork(el.network!);
    const tree = VectorNetworkShape({
      el,
      compiled,
      activeFills: el.fills ?? [],
      activeStrokes: el.strokes ?? [],
      fillLayerIndex: (f, fb) => (el.fills ?? []).indexOf(f) >= 0 ? (el.fills ?? []).indexOf(f) : fb,
      strokeLayerIndex: (s, fb) => (el.strokes ?? []).indexOf(s) >= 0 ? (el.strokes ?? []).indexOf(s) : fb,
      resolveAssetUri: () => undefined,
      isMaskStencil: false,
      hasGlass: false,
      ownsInterior: true,
      defsPrefix: "",
      onMouseDown: () => {},
      onDblClick: () => {}
    });
    const paths = collectNodes(tree).filter((n) => n.type === "path");
    expect(paths.some((p) => p.props.fill === "#3366FF")).toBe(true);
    expect(paths.some((p) => p.props.fill === "url(#grad_rfill_grid2_1_0)")).toBe(true);
  });

  it("applies instance fills overrides to network regions without custom fills", () => {
    const masterChild: PathElement = {
      id: "iconPath",
      type: "path",
      x: 0,
      y: 0,
      width: 24,
      height: 24,
      fills: [{ type: "solid", color: "#000000" }],
      network: {
        vertices: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 12, y: 24 }],
        segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }, { start: 2, end: 0 }],
        regions: [{ windingRule: "nonzero", loops: [[0, 1, 2]] }]
      }
    };
    const master: ComponentElement = {
      id: "comp1",
      type: "component",
      x: 0,
      y: 0,
      width: 24,
      height: 24,
      children: [masterChild]
    };
    const inst: InstanceElement = {
      id: "inst1",
      type: "instance",
      x: 50,
      y: 50,
      width: 24,
      height: 24,
      componentId: "comp1",
      overrides: [{ targetId: "iconPath", property: "fills", value: [{ type: "solid", color: "#E8A33D" }] }]
    };
    const resolved = resolveInstanceContent(inst, master);
    const clonedPath = resolved.children[0] as PathElement;
    expect(clonedPath.fills).toEqual([{ type: "solid", color: "#E8A33D" }]);
    const compiled = compileVectorNetwork(clonedPath.network!);
    const tree = VectorNetworkShape({
      el: clonedPath,
      compiled,
      activeFills: clonedPath.fills ?? [],
      activeStrokes: [],
      fillLayerIndex: (_f, fb) => fb,
      strokeLayerIndex: (_s, fb) => fb,
      resolveAssetUri: () => undefined,
      isMaskStencil: false,
      hasGlass: false,
      ownsInterior: true,
      defsPrefix: "",
      onMouseDown: () => {},
      onDblClick: () => {}
    });
    const paths = collectNodes(tree).filter((n) => n.type === "path");
    expect(paths.some((p) => p.props.fill === "#E8A33D")).toBe(true);
  });
});
