import { h, options, render } from "preact";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PathElement, VectorNetwork } from "../src/core/dsl/types";
import { evaluateNetworkSegment } from "../src/core/geometry/vector-network";
import {
  applySegmentBend,
  clickVertexBend,
  hitTestSegmentT,
  resolveBendHover
} from "../src/ui/canvas/vector-edit/VectorBendController";
import { dragSelectedVerticesWithSnap } from "../src/ui/canvas/vector-edit/VectorMoveController";
import { resolvePenTargetPt } from "../src/ui/canvas/vector-edit/VectorPenController";
import { snapPointToVertices } from "../src/ui/canvas/vector-edit/vector-snap";
import { vectorModeCursor } from "../src/ui/canvas/vector-edit/vector-cursors";
import { VectorOverlayChrome } from "../src/ui/canvas/vector-edit/VectorOverlayChrome";
import { VectorSection } from "../src/ui/inspector/VectorSection";

function collectNodes(vnode: any, out: any[] = []): any[] {
  if (vnode == null || typeof vnode !== "object") return out;
  if (Array.isArray(vnode)) {
    for (const item of vnode) collectNodes(item, out);
    return out;
  }
  out.push(vnode);
  if (typeof vnode.type === "function") {
    collectNodes(vnode.type(vnode.props), out);
  } else {
    collectNodes(vnode.props?.children, out);
  }
  return out;
}

function makeFakeNode(nodeType: number, nodeName: string): any {
  const childNodes: any[] = [];
  const attributes: Record<string, string> = {};
  const listeners = new Map<string, Map<Function, string>>();
  return {
    nodeType,
    nodeName,
    tagName: nodeName,
    childNodes,
    children: childNodes,
    parentNode: null as any,
    attributes,
    listeners,
    className: "",
    title: "",
    value: "",
    disabled: false,
    placeholder: "",
    style: {},
    appendChild(c: any) {
      c.parentNode = this;
      childNodes.push(c);
      return c;
    },
    removeChild(c: any) {
      const i = childNodes.indexOf(c);
      if (i !== -1) childNodes.splice(i, 1);
      c.parentNode = null;
      return c;
    },
    insertBefore(c: any, ref: any) {
      c.parentNode = this;
      const i = childNodes.indexOf(ref);
      if (i !== -1) childNodes.splice(i, 0, c);
      else childNodes.push(c);
      return c;
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    },
    setAttribute(name: string, val: any) {
      attributes[name] = String(val);
      if (name === "class" || name === "className") this.className = String(val);
      if (name === "title") this.title = String(val);
      if (name === "disabled") this.disabled = Boolean(val);
    },
    removeAttribute(name: string) {
      delete attributes[name];
      if (name === "disabled") this.disabled = false;
    },
    getAttribute(name: string) {
      return attributes[name];
    },
    addEventListener(name: string, fn: Function) {
      const key = name.toLowerCase();
      if (!listeners.has(key)) listeners.set(key, new Map());
      listeners.get(key)!.set(fn, name);
    },
    removeEventListener(name: string, fn: Function) {
      listeners.get(name.toLowerCase())?.delete(fn);
    },
    trigger(name: string, ev: any = {}) {
      const key = name.toLowerCase();
      for (const [fn, origName] of listeners.get(key) ?? []) {
        fn.call(this, { type: origName, target: this, currentTarget: this, ...ev });
      }
    },
    focus() {},
    blur() {},
    select() {}
  };
}

function findNodes(root: any, pred: (n: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (pred(root)) out.push(root);
  for (const ch of root.childNodes ?? []) findNodes(ch, pred, out);
  return out;
}

function textOf(node: any): string {
  if (!node) return "";
  if (node.nodeType === 3) return String(node.nodeValue ?? node.data ?? "");
  return (node.childNodes ?? []).map(textOf).join("");
}

let origDebounce: any;
let origDocument: any;

beforeAll(() => {
  origDebounce = options.debounceRendering;
  options.debounceRendering = (cb) => cb();
  origDocument = (globalThis as any).document;
  (globalThis as any).document = {
    createElement: (tag: string) => makeFakeNode(1, tag.toUpperCase()),
    createElementNS: (_: string, tag: string) => makeFakeNode(1, tag.toUpperCase()),
    createTextNode: (text: string) => {
      const n: any = makeFakeNode(3, "#text");
      n.nodeValue = text;
      n.data = text;
      return n;
    },
    body: makeFakeNode(1, "BODY")
  };
});

afterAll(() => {
  options.debounceRendering = origDebounce;
  (globalThis as any).document = origDocument;
});

function makeOpenL(): VectorNetwork {
  return {
    vertices: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 }
    ],
    segments: [
      { start: 0, end: 1 },
      { start: 1, end: 2 }
    ]
  };
}

function makePathEl(network: VectorNetwork): PathElement {
  return {
    id: "p_wp5",
    type: "path",
    name: "Path",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    network
  };
}

describe("WP-5 VectorBendController", () => {
  it("resolves vertex before segment and bends a segment cleanly through targetPt", () => {
    const net = makeOpenL();
    const vHover = resolveBendHover(net, { x: 102, y: 2 }, 8);
    expect(vHover).toEqual({ vertexIdx: 1, segHit: null });

    const sHover = resolveBendHover(net, { x: 50, y: 2 }, 8);
    expect(sHover.vertexIdx).toBeNull();
    expect(sHover.segHit?.segIdx).toBe(0);

    const t = hitTestSegmentT(net, 0, { x: 50, y: 0 });
    expect(t).toBeCloseTo(0.5, 2);

    const bent = applySegmentBend(net, 0, t, { x: 50, y: -40 });
    expect(bent.segments[0].tangentStart).toBeDefined();
    expect(bent.segments[0].tangentEnd).toBeDefined();
    const mid = evaluateNetworkSegment(bent, 0, t)!;
    expect(mid.x).toBeCloseTo(50, 0);
    expect(mid.y).toBeCloseTo(-40, 0);
  });

  it("clickVertexBend toggles corner vertex to smooth and back to corner", () => {
    const net = makeOpenL();
    const smoothed = clickVertexBend(net, 1);
    expect(smoothed.vertices[1].mirror).toBe("all");
    expect(smoothed.segments[0].tangentEnd).toBeDefined();
    expect(smoothed.segments[1].tangentStart).toBeDefined();

    const flattened = clickVertexBend(smoothed, 1);
    expect(flattened.vertices[1].mirror).toBe("none");
    expect(flattened.segments[0].tangentEnd).toBeUndefined();
    expect(flattened.segments[1].tangentStart).toBeUndefined();
  });
});

describe("WP-5 smart snapping & VectorOverlayChrome", () => {
  it("snaps X/Y within threshold and emits guides", () => {
    const net = makeOpenL();
    const snapped = snapPointToVertices(net, { x: 102, y: 3 }, [], 5);
    expect(snapped.point).toEqual({ x: 100, y: 0 });
    expect(snapped.guides).toHaveLength(2);
    expect(snapped.guides.map((g) => g.axis)).toEqual(["x", "y"]);

    const miss = snapPointToVertices(net, { x: 60, y: 30 }, [], 5);
    expect(miss.point).toEqual({ x: 60, y: 30 });
    expect(miss.guides).toHaveLength(0);
  });

  it("applies smart snap on Pen placement and Move drag", () => {
    const net = makeOpenL();
    const penSnap = resolvePenTargetPt(net, { x: 2, y: 97 }, 2, true, 5);
    expect(penSnap.point).toEqual({ x: 0, y: 100 });
    expect(penSnap.guides).toEqual([{ axis: "x", pos: 0, from: 0, to: 100 }]);

    const moveRes = dragSelectedVerticesWithSnap(net, new Set([0]), { x: 98, y: 40 }, false, 5);
    expect(moveRes.network.vertices[0]).toEqual({ x: 100, y: 40 });
    expect(moveRes.guides.some((g) => g.axis === "x" && g.pos === 100)).toBe(true);
  });

  it("renders snap guides and bend preview chrome", () => {
    const net = makeOpenL();
    const vnode = VectorOverlayChrome({
      network: net,
      zoom: 1,
      vectorTool: "bend",
      activeVertexId: null,
      activeOutTangent: null,
      selectedVertexIds: new Set(),
      selectedSegmentIds: new Set(),
      hoveredVertexId: null,
      hoveredSegHit: { segIdx: 0, point: { x: 50, y: 0 } },
      snapVertexId: null,
      snapGuides: [{ axis: "x", pos: 100, from: 0, to: 100 }],
      rubberBandTarget: null,
      altPressed: false,
      isDragging: false,
      onVertexPointerDown: () => {},
      onSegmentPointerDown: () => {},
      onHandlePointerDown: () => {}
    });
    const nodes = collectNodes(vnode);
    expect(nodes.some((n) => n.type === "line" && n.props?.["data-snap-guide"] === "x")).toBe(true);
    expect(nodes.some((n) => n.type === "circle" && n.key === "bend_preview")).toBe(true);
  });
});

describe("WP-5 VectorSection Inspector controls", () => {
  it("renders single-vertex Corner Radius, enables Mirroring on degree 2, and hides Stroke Cap", () => {
    const net: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0, cornerRadius: 12 },
        { x: 100, y: 100 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 }
      ]
    };
    const commitNetwork = vi.fn();
    const root = makeFakeNode(1, "DIV");
    render(
      h(VectorSection, {
        pathElement: makePathEl(net),
        selectedVertexIds: new Set([1]),
        onSelectOnlyVertex: () => {},
        vectorTool: "move",
        onVectorToolChange: () => {},
        onDragStart: () => {},
        onDragEnd: () => {},
        onCommitNetwork: commitNetwork,
        onJoinSelection: () => {},
        onSetMirrorMode: () => {},
        onExitPathEdit: () => {}
      }),
      root
    );

    const radiusWrap = findNodes(root, (n) => n.title === "Corner Radius")[0];
    expect(radiusWrap).toBeDefined();
    const radiusInput = findNodes(radiusWrap, (n) => n.tagName === "INPUT")[0];
    expect(radiusInput.value).toBe("12");

    radiusInput.value = "24";
    radiusInput.trigger("keydown", { key: "Enter", stopPropagation() {}, preventDefault() {} });
    radiusInput.trigger("blur");
    expect(commitNetwork).toHaveBeenCalled();
    expect(commitNetwork.mock.calls[0][0].vertices[1].cornerRadius).toBe(24);
    expect(commitNetwork.mock.calls[0][1]).toBe(false);

    expect(findNodes(root, (n) => n.tagName === "SELECT")).toHaveLength(0);

    const mirrorBtn = findNodes(root, (n) => n.tagName === "BUTTON" && n.title === "Mirror angle and length")[0];
    expect(mirrorBtn.disabled).toBe(false);
    render(null, root);
  });

  it("shows Mixed Corner Radius on differing vertices and edits uniformly", () => {
    const net: VectorNetwork = {
      vertices: [
        { x: 0, y: 0, cornerRadius: 4 },
        { x: 100, y: 0, cornerRadius: 16 },
        { x: 100, y: 100 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 }
      ]
    };
    const commitNetwork = vi.fn();
    const root = makeFakeNode(1, "DIV");
    render(
      h(VectorSection, {
        pathElement: makePathEl(net),
        selectedVertexIds: new Set([0, 1]),
        onSelectOnlyVertex: () => {},
        vectorTool: "move",
        onVectorToolChange: () => {},
        onDragStart: () => {},
        onDragEnd: () => {},
        onCommitNetwork: commitNetwork,
        onJoinSelection: () => {},
        onSetMirrorMode: () => {},
        onExitPathEdit: () => {}
      }),
      root
    );

    const radiusWrap = findNodes(root, (n) => n.title === "Corner Radius")[0];
    const radiusInput = findNodes(radiusWrap, (n) => n.tagName === "INPUT")[0];
    expect(radiusInput.placeholder).toBe("Mixed");
    radiusInput.value = "10";
    radiusInput.trigger("keydown", { key: "Enter", stopPropagation() {}, preventDefault() {} });
    const nextNet = commitNetwork.mock.calls[0][0];
    expect(nextNet.vertices[0].cornerRadius).toBe(10);
    expect(nextNet.vertices[1].cornerRadius).toBe(10);
    render(null, root);
  });

  it("disables Mirroring on degree != 2 and shows Stroke Cap for degree-1 endpoints", () => {
    const net = makeOpenL();
    const commitNetwork = vi.fn();
    const setFillRule = vi.fn();
    const root = makeFakeNode(1, "DIV");
    render(
      h(VectorSection, {
        pathElement: makePathEl(net),
        selectedVertexIds: new Set([0]),
        onSelectOnlyVertex: () => {},
        vectorTool: "move",
        onVectorToolChange: () => {},
        onDragStart: () => {},
        onDragEnd: () => {},
        onCommitNetwork: commitNetwork,
        onJoinSelection: () => {},
        onSetMirrorMode: () => {},
        onSetFillRule: setFillRule,
        onExitPathEdit: () => {}
      }),
      root
    );

    const mirrorBtn = findNodes(root, (n) => n.tagName === "BUTTON" && n.title === "No mirroring")[0];
    expect(mirrorBtn.disabled).toBe(true);

    const capSelect = findNodes(root, (n) => n.tagName === "SELECT")[0];
    expect(capSelect).toBeDefined();
    expect(capSelect.getAttribute("aria-label")).toContain("Cap");
    capSelect.value = "arrow-triangle";
    capSelect.trigger("change");
    expect(commitNetwork).toHaveBeenCalledTimes(1);
    expect(commitNetwork.mock.calls[0][0].vertices[0].strokeCap).toBe("arrow-triangle");

    const evenoddBtn = findNodes(root, (n) => n.tagName === "BUTTON" && textOf(n) === "Even-odd")[0];
    expect(evenoddBtn).toBeDefined();
    evenoddBtn.trigger("click");
    expect(setFillRule).toHaveBeenCalledWith("evenodd");

    const doneBtn = findNodes(root, (n) => n.tagName === "BUTTON" && textOf(n) === "Done")[0];
    expect(doneBtn).toBeDefined();
    expect(doneBtn.className).toContain("bg-brand");

    const moveBtn = findNodes(root, (n) => n.tagName === "BUTTON" && n.title === "Move (V)")[0];
    const moveSvg = findNodes(moveBtn, (n) => n.tagName === "SVG" || n.tagName === "svg")[0];
    expect(moveSvg).toBeDefined();
    expect(findNodes(moveSvg, (n) => n.tagName === "PATH" || n.tagName === "path").length).toBeGreaterThanOrEqual(2);
    render(null, root);
  });

  it("produces distinct custom SVG cursors per vector tool and pen variant", () => {
    const cursors = [
      vectorModeCursor("move"),
      vectorModeCursor("pen", "default"),
      vectorModeCursor("pen", "add"),
      vectorModeCursor("pen", "remove"),
      vectorModeCursor("pen", "close"),
      vectorModeCursor("bend"),
      vectorModeCursor("bucket")
    ];
    for (const c of cursors) {
      expect(c.startsWith('url("data:image/svg+xml,')).toBe(true);
      expect(decodeURIComponent(c)).toContain('width="30" height="30"');
    }
    expect(new Set(cursors).size).toBe(cursors.length);
  });

  it("batches multi-vertex Mirroring changes into a single commit", () => {
    const net: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 }
      ],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 20, y: 0 }, tangentEnd: { x: -20, y: 0 } },
        { start: 1, end: 2, tangentStart: { x: 0, y: 20 }, tangentEnd: { x: 0, y: -20 } },
        { start: 2, end: 3, tangentStart: { x: -20, y: 0 }, tangentEnd: { x: 20, y: 0 } },
        { start: 3, end: 0, tangentStart: { x: 0, y: -20 }, tangentEnd: { x: 0, y: 20 } }
      ]
    };
    const commitNetwork = vi.fn();
    const setMirror = vi.fn();
    const root = makeFakeNode(1, "DIV");
    render(
      h(VectorSection, {
        pathElement: makePathEl(net),
        selectedVertexIds: new Set([1, 2]),
        onSelectOnlyVertex: () => {},
        vectorTool: "move",
        onVectorToolChange: () => {},
        onDragStart: () => {},
        onDragEnd: () => {},
        onCommitNetwork: commitNetwork,
        onJoinSelection: () => {},
        onSetMirrorMode: setMirror,
        onExitPathEdit: () => {}
      }),
      root
    );

    const angleBtn = findNodes(root, (n) => n.tagName === "BUTTON" && n.title === "Mirror angle")[0];
    angleBtn.trigger("click");
    expect(setMirror).not.toHaveBeenCalled();
    expect(commitNetwork).toHaveBeenCalledTimes(1);
    const updated = commitNetwork.mock.calls[0][0] as VectorNetwork;
    expect(updated.vertices[1].mirror).toBe("angle");
    expect(updated.vertices[2].mirror).toBe("angle");
    render(null, root);
  });
});
