import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { h, render, options } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { DesignDocument, PathElement } from "../src/core/dsl/types";
import { getActivePage } from "../src/core/dsl/document-ops";
import { EditorStore } from "../src/core/store/editor-store";
import { useVectorEditSession } from "../src/ui/hooks/useVectorEditSession";
import { handlePenPointerDown, applyPenDrag } from "../src/ui/canvas/vector-edit/VectorPenController";
import { dragSelectedVertices } from "../src/ui/canvas/vector-edit/VectorMoveController";

const emptyDoc = (): DesignDocument => ({
  version: "0.1",
  id: "d1",
  name: "Test",
  createdAt: "",
  updatedAt: "",
  canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
  activePageId: "p1",
  pages: [
    {
      id: "p1",
      name: "Page 1",
      canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      children: []
    }
  ]
});

function makeNode(type: number, tag: string) {
  const children: any[] = [];
  return {
    nodeType: type,
    nodeName: tag,
    childNodes: children,
    parentNode: null as any,
    appendChild(c: any) { c.parentNode = this; children.push(c); return c; },
    removeChild(c: any) { const i = children.indexOf(c); if (i !== -1) children.splice(i, 1); c.parentNode = null; return c; },
    insertBefore(c: any, ref: any) { c.parentNode = this; const i = children.indexOf(ref); if (i !== -1) children.splice(i, 0, c); else children.push(c); return c; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    style: {}
  };
}

let origDoc: any;
beforeAll(() => {
  origDoc = (globalThis as any).document;
  (globalThis as any).document = {
    createElement: (tag: string) => makeNode(1, tag),
    createElementNS: (_: string, tag: string) => makeNode(1, tag),
    createTextNode: (text: string) => ({ nodeType: 3, nodeName: "#text", nodeValue: text }),
    body: makeNode(1, "BODY")
  };
});
afterAll(() => {
  if (origDoc !== undefined) (globalThis as any).document = origDoc;
  else delete (globalThis as any).document;
});

function mountSession(doc: DesignDocument) {
  const origDebounce = options.debounceRendering;
  options.debounceRendering = (cb) => cb();
  const store = new EditorStore(doc);
  let api!: ReturnType<typeof useVectorEditSession>;
  function Harness() {
    const [, setTick] = useState(0);
    useEffect(() => store.subscribe(() => setTick((t) => t + 1)), []);
    const docRef = useRef(store.getDoc());
    docRef.current = store.getDoc();
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    api = useVectorEditSession({
      store,
      docRef,
      commitSnapshot: (next) => store.commit(next),
      selectedIds,
      setSelectedIds
    });
    return null;
  }
  const container = document.createElement("div");
  render(h(Harness, null), container);
  return {
    store,
    api: () => api,
    unmount: () => {
      render(null, container);
      options.debounceRendering = origDebounce;
    }
  };
}

describe("WP-4 unified vector edit session & multi-curve pen", () => {
  it("supports two-stage Esc (lift pen -> start second independent curve -> exit & normalize)", () => {
    const h1 = mountSession(emptyDoc());
    const created = h1.api().startPenAt({ x: 100, y: 100 });
    expect(created.strokes?.[0]?.color).toBe("#000000");
    expect(h1.api().editingPathId).toBe(created.id);
    expect(h1.api().activeVertexId).toBe(0);

    let el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    const p2 = handlePenPointerDown(el.network!, { x: 80, y: 0 }, 8, 0, null, { altKey: false, shiftKey: false });
    h1.api().commitNetwork(p2.network);
    h1.api().setActiveVertexId(p2.nextActiveVertexId);
    expect(h1.api().activeVertexId).toBe(1);

    h1.api().exitPathEdit(false);
    expect(h1.api().editingPathId).toBe(created.id);
    expect(h1.api().activeVertexId).toBeNull();

    el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    const p3 = handlePenPointerDown(el.network!, { x: 0, y: 60 }, 8, null, null, { altKey: false, shiftKey: false });
    h1.api().commitNetwork(p3.network);
    h1.api().setActiveVertexId(p3.nextActiveVertexId);
    el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    const p4 = handlePenPointerDown(el.network!, { x: 80, y: 60 }, 8, p3.nextActiveVertexId, null, { altKey: false, shiftKey: false });
    h1.api().commitNetwork(p4.network);
    h1.api().setActiveVertexId(p4.nextActiveVertexId);

    h1.api().exitPathEdit(false);
    expect(h1.api().editingPathId).toBe(created.id);
    expect(h1.api().activeVertexId).toBeNull();

    h1.api().exitPathEdit(false);
    expect(h1.api().editingPathId).toBeNull();

    const finalEl = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    expect(finalEl.network?.vertices).toHaveLength(4);
    expect(finalEl.network?.segments).toHaveLength(2);
    expect(finalEl.width).toBe(80);
    expect(finalEl.height).toBe(60);
    h1.unmount();
  });

  it("supports branching off an existing vertex and dragging the junction in Move mode", () => {
    const h1 = mountSession(emptyDoc());
    h1.api().startPenAt({ x: 50, y: 50 });
    let el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    const step1 = handlePenPointerDown(el.network!, { x: 0, y: 80 }, 8, 0, null, { altKey: false, shiftKey: false });
    h1.api().commitNetwork(step1.network);
    h1.api().setActiveVertexId(step1.nextActiveVertexId);

    h1.api().exitPathEdit(false);
    el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    const snapMid = handlePenPointerDown(el.network!, { x: 0, y: 40 }, 8, null, null, { altKey: false, shiftKey: false });
    expect(snapMid.nextActiveVertexId).toBe(2);
    h1.api().commitNetwork(snapMid.network);

    el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    const branch = handlePenPointerDown(el.network!, { x: 40, y: 20 }, 8, 2, null, { altKey: false, shiftKey: false });
    expect(branch.network.segments.filter((s) => s.start === 2 || s.end === 2)).toHaveLength(3);

    const moved = dragSelectedVertices(branch.network, new Set([2]), { x: 10, y: -5 }, false);
    expect(moved.vertices[2]).toEqual({ x: 10, y: 35 });
    h1.unmount();
  });

  it("handles segment delete vs heal delete and keeps session open across in-session Undo", () => {
    const h1 = mountSession(emptyDoc());
    h1.api().startPenAt({ x: 0, y: 0 });
    let el = getActivePage(h1.store.getDoc()).children[0] as PathElement;

    const p1 = handlePenPointerDown(el.network!, { x: 50, y: 0 }, 8, 0, null, { altKey: false, shiftKey: false });
    const dragged = applyPenDrag(p1.network, p1.dragTarget!, { x: 70, y: -20 }, { altKey: false, shiftKey: false });
    h1.api().commitNetwork(dragged.network);

    el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    const p2 = handlePenPointerDown(el.network!, { x: 100, y: 0 }, 8, 1, dragged.outTangent, { altKey: false, shiftKey: false });
    h1.api().commitNetwork(p2.network);

    h1.api().selectOnlyVertex(1);
    h1.api().healDeleteSelection();
    el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    expect(el.network?.vertices).toHaveLength(2);
    expect(el.network?.segments).toHaveLength(1);

    h1.store.undo();
    expect(h1.api().editingPathId).toBeTruthy();
    el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    expect(el.network?.vertices).toHaveLength(3);

    h1.api().selectOnlySegment(0);
    h1.api().deleteSelection();
    el = getActivePage(h1.store.getDoc()).children[0] as PathElement;
    expect(el.network?.vertices).toHaveLength(3);
    expect(el.network?.segments).toHaveLength(1);
    h1.unmount();
  });

  it("picks light stroke ink when starting Pen over a dark background", () => {
    const doc = emptyDoc();
    doc.pages[0].canvas.background = { type: "solid", color: "#101010" };
    const h = mountSession(doc);
    const created = h.api().startPenAt({ x: 50, y: 50 });
    expect(created.strokes?.[0]?.color).toBe("#FFFFFF");
    h.unmount();
  });

  it("shifts activeVertexId down when Alt-deleting an earlier vertex in Pen mode", () => {
    const net = {
      vertices: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 80, y: 0 },
        { x: 120, y: 0 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 }
      ]
    };
    const res = handlePenPointerDown(net, { x: 40, y: 0 }, 8, 3, { x: 10, y: 0 }, { altKey: true, shiftKey: false });
    expect(res.network.vertices).toHaveLength(3);
    expect(res.nextActiveVertexId).toBe(2);
  });

  it("removes the path element when all vertices are deleted instead of restoring them", () => {
    const h = mountSession(emptyDoc());
    h.api().startPenAt({ x: 10, y: 10 });
    const el = getActivePage(h.store.getDoc()).children[0] as PathElement;
    const p1 = handlePenPointerDown(el.network!, { x: 60, y: 10 }, 8, 0, null, { altKey: false, shiftKey: false });
    h.api().commitNetwork(p1.network);

    h.api().setSelectedVertexIds(new Set([0, 1]));
    h.api().deleteSelection();

    expect(h.api().editingPathId).toBeNull();
    expect(getActivePage(h.store.getDoc()).children).toHaveLength(0);
    h.unmount();
  });
});
