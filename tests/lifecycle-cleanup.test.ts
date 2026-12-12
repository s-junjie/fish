import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { editorHostRef, useHostLifecycle } from "../src/ui/hooks/lifecycle";
import { EditorStore } from "../src/core/store/editor-store";
import { createEmptyDocument } from "../src/core/data-bridge";
import { notifyAsyncFontLoaded } from "../src/core/geometry/text-measure";
import { useCanvasGestures } from "../src/ui/hooks/useCanvasGestures";
import { installFrameResizeModifier, useFrameResizeModifier } from "../src/ui/hooks/useFrameResizeModifier";
import { VectorEditOverlay } from "../src/ui/canvas/vector-edit/VectorEditOverlay";
import type { PathElement } from "../src/core/dsl/types";

function makeFakeDom() {
  const createNode = (tag: string, nodeType = 1): any => {
    const childNodes: any[] = [];
    const attrs: Record<string, string | number> = {};
    const events: Record<string, Function[]> = {};
    const node: any = {
      nodeType,
      nodeName: tag,
      tagName: tag,
      onpointerdown: null,
      style: {},
      childNodes,
      children: childNodes,
      parentNode: null,
      ownerDocument: null as any,
      setAttribute(k: string, v: string | number) {
        attrs[k] = v;
      },
      getAttribute(k: string) {
        return attrs[k] ?? null;
      },
      removeAttribute(k: string) {
        delete attrs[k];
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
      addEventListener: (name: string, fn: Function) => {
        (events[name] ??= []).push(fn);
      },
      removeEventListener: (name: string, fn: Function) => {
        if (!events[name]) return;
        events[name] = events[name].filter((f) => f !== fn);
      },
      trigger: (name: string, ev: any) => {
        for (const fn of events[name] ?? []) fn.call(node, ev);
      },
      appendChild(c: any) {
        c.parentNode = node;
        childNodes.push(c);
        return c;
      },
      insertBefore(c: any, ref: any) {
        c.parentNode = node;
        const idx = ref ? childNodes.indexOf(ref) : -1;
        if (idx >= 0) childNodes.splice(idx, 0, c);
        else childNodes.push(c);
        return c;
      },
      removeChild(c: any) {
        const idx = childNodes.indexOf(c);
        if (idx >= 0) childNodes.splice(idx, 1);
        c.parentNode = null;
        return c;
      }
    };
    return node;
  };
  const doc: any = {
    body: { style: {} },
    createElement: (tag: string) => createNode(tag, 1),
    createElementNS: (_ns: string, tag: string) => createNode(tag, 1),
    createTextNode: (data: string) => ({ nodeType: 3, data, parentNode: null })
  };
  return { doc, root: createNode("div") };
}

describe("window and store listener lifecycle cleanup", () => {
  afterEach(() => {
    editorHostRef(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("clears hostAttachments on editorHostRef(null) so stale hooks do not re-attach", () => {
    const { doc, root } = makeFakeDom();
    vi.stubGlobal("document", doc);

    const attached: string[] = [];
    const cleaned: string[] = [];

    function First() {
      useHostLifecycle(() => {
        attached.push("first");
        return () => cleaned.push("first");
      });
      return h("div", null);
    }

    function Second() {
      useHostLifecycle(() => {
        attached.push("second");
        return () => cleaned.push("second");
      });
      return h("div", null);
    }

    render(h(First, null), root);
    editorHostRef(doc.createElement("div"));
    expect(attached).toEqual(["first"]);

    render(null, root);
    editorHostRef(null);
    expect(cleaned).toEqual(["first"]);

    render(h(Second, null), root);
    editorHostRef(doc.createElement("div"));
    expect(attached).toEqual(["first", "second"]);
  });

  it("removes all window listeners registered by useCanvasGestures on host teardown", () => {
    const { doc, root } = makeFakeDom();
    vi.stubGlobal("document", doc);

    const listeners = new Map<string, Set<Function>>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: Function) => {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)!.add(fn);
      },
      removeEventListener: (name: string, fn: Function) => {
        listeners.get(name)?.delete(fn);
      }
    });

    const emptyDoc = createEmptyDocument();
    function Harness() {
      useCanvasGestures({
        docRef: { current: emptyDoc },
        setDoc: () => {},
        selectedIds: new Set(),
        setSelectedIds: () => {},
        primarySelected: null,
        activeTool: "select",
        setActiveTool: () => {},
        zoom: 1,
        pan: { x: 0, y: 0 },
        isPanMode: false,
        isPanModeRef: { current: false },
        canvasContainerRef: { current: null },
        setHintMessage: () => {},
        commitSnapshot: () => {},
        startDragGesture: () => {},
        endDragGesture: () => {},
        startCanvasPan: () => {},
        updateCanvasPan: () => false,
        endCanvasPan: () => {},
        startCanvasTextEdit: () => {}
      });
      return h("div", null);
    }

    render(h(Harness, null), root);
    editorHostRef(doc.createElement("div"));
    expect(listeners.get("keydown")?.size).toBe(2);
    expect(listeners.get("keyup")?.size).toBe(2);
    expect(listeners.get("mouseup")?.size).toBe(1);

    render(null, root);
    editorHostRef(null);
    expect(listeners.get("keydown")?.size ?? 0).toBe(0);
    expect(listeners.get("keyup")?.size ?? 0).toBe(0);
    expect(listeners.get("mouseup")?.size ?? 0).toBe(0);
  });

  it("cleans up PathEditOverlay drag listeners on pointercancel and on unmount mid-drag", () => {
    const { doc, root } = makeFakeDom();
    vi.stubGlobal("document", doc);

    const listeners = new Map<string, Set<Function>>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: Function) => {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)!.add(fn);
      },
      removeEventListener: (name: string, fn: Function) => {
        listeners.get(name)?.delete(fn);
      }
    });

    const pathEl: PathElement = {
      id: "p1",
      type: "path",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      d: "M 0 0 L 10 10"
    };
    const docWithPath = createEmptyDocument();
    docWithPath.pages[0].children = [pathEl];

    const mountOverlay = () =>
      render(
        h(VectorEditOverlay, {
          pathElement: pathEl,
          shapeMatrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
          vectorTool: "move",
          docRef: { current: docWithPath },
          containerRef: { current: doc.createElement("div") },
          zoom: 1,
          pan: { x: 0, y: 0 },
          activeVertexId: null,
          activeOutTangent: null,
          selectedVertexIds: new Set<number>([0]),
          selectedSegmentIds: new Set<number>(),
          onSelectOnlyVertex: () => {},
          onToggleVertex: () => {},
          onSelectOnlySegment: () => {},
          onToggleSegment: () => {},
          onSetActiveVertex: () => {},
          onCommitNetwork: () => {},
          onDeleteSelection: () => {},
          onHealDeleteSelection: () => {},
          onJoinSelection: () => {},
          onNudgeSelection: () => {},
          onExit: () => {}
        }),
        root
      );

    const findAnchor = (node: any): any => {
      if (String(node?.getAttribute?.("data-anchor-index")) === "0") return node;
      for (const child of node?.childNodes ?? []) {
        const hit = findAnchor(child);
        if (hit) return hit;
      }
      return null;
    };

    mountOverlay();
    const anchorHit = findAnchor(root);
    expect(anchorHit).not.toBeNull();
    anchorHit.trigger("pointerdown", { type: "pointerdown", button: 0, clientX: 0, clientY: 0, stopPropagation() {}, preventDefault() {} });

    expect(listeners.get("pointermove")?.size).toBe(2);
    expect(listeners.get("pointerup")?.size).toBe(1);
    expect(listeners.get("pointercancel")?.size).toBe(1);

    const cancelFn = [...listeners.get("pointercancel")!][0];
    cancelFn();
    expect(listeners.get("pointermove")?.size ?? 0).toBe(1);
    expect(listeners.get("pointerup")?.size ?? 0).toBe(0);
    expect(listeners.get("pointercancel")?.size ?? 0).toBe(0);
    expect(doc.body.style.cursor).toBe("");

    anchorHit.trigger("pointerdown", { type: "pointerdown", button: 0, clientX: 0, clientY: 0, stopPropagation() {}, preventDefault() {} });
    expect(listeners.get("pointermove")?.size).toBe(2);

    render(null, root);
    expect(listeners.get("pointermove")?.size ?? 0).toBe(0);
    expect(listeners.get("pointerup")?.size ?? 0).toBe(0);
    expect(listeners.get("pointercancel")?.size ?? 0).toBe(0);
    expect(doc.body.style.cursor).toBe("");
  });

  it("keeps PathEditOverlay drag listeners alive when selection and shapeMatrix update mid-drag", () => {
    const { doc, root } = makeFakeDom();
    vi.stubGlobal("document", doc);

    const listeners = new Map<string, Set<Function>>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: Function) => {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)!.add(fn);
      },
      removeEventListener: (name: string, fn: Function) => {
        listeners.get(name)?.delete(fn);
      }
    });

    const pathEl: PathElement = {
      id: "p1",
      type: "path",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      d: "M 0 0 L 10 10"
    };
    const docWithPath = createEmptyDocument();
    docWithPath.pages[0].children = [pathEl];

    let selected = new Set<number>();
    let matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    const dragChanges: any[] = [];
    let dragEnded = 0;

    const mountOverlay = () =>
      render(
        h(VectorEditOverlay, {
          pathElement: pathEl,
          shapeMatrix: matrix,
          vectorTool: "move",
          docRef: { current: docWithPath },
          containerRef: { current: doc.createElement("div") },
          zoom: 1,
          pan: { x: 0, y: 0 },
          activeVertexId: null,
          activeOutTangent: null,
          selectedVertexIds: selected,
          selectedSegmentIds: new Set<number>(),
          onSelectOnlyVertex: (idx) => {
            selected = idx >= 0 ? new Set([idx]) : new Set();
            mountOverlay();
          },
          onToggleVertex: () => {},
          onSelectOnlySegment: () => {},
          onToggleSegment: () => {},
          onSetActiveVertex: () => {},
          onCommitNetwork: (nextNet, transient) => {
            if (!transient) return;
            dragChanges.push(nextNet);
            matrix = { ...matrix };
            mountOverlay();
          },
          onDeleteSelection: () => {},
          onHealDeleteSelection: () => {},
          onJoinSelection: () => {},
          onNudgeSelection: () => {},
          onDragEnd: () => {
            dragEnded += 1;
          },
          onExit: () => {}
        }),
        root
      );

    const findAnchor = (node: any): any => {
      if (String(node?.getAttribute?.("data-anchor-index")) === "0") return node;
      for (const child of node?.childNodes ?? []) {
        const hit = findAnchor(child);
        if (hit) return hit;
      }
      return null;
    };

    mountOverlay();
    const anchorHit = findAnchor(root);
    expect(anchorHit).not.toBeNull();

    anchorHit.trigger("pointerdown", {
      type: "pointerdown",
      button: 0,
      clientX: 0,
      clientY: 0,
      stopPropagation() {},
      preventDefault() {}
    });

    expect(listeners.get("pointermove")?.size).toBe(2);
    expect(listeners.get("pointerup")?.size).toBe(1);
    expect(dragEnded).toBe(0);

    const moveFn = [...listeners.get("pointermove")!][1];
    moveFn({ clientX: 25, clientY: 18, shiftKey: false });
    expect(dragChanges.map((n) => n.vertices[0])).toEqual([{ x: 25, y: 18 }]);
    expect(listeners.get("pointermove")?.size).toBe(2);

    moveFn({ clientX: 40, clientY: 20, shiftKey: false });
    expect(dragChanges.map((n) => n.vertices[0])).toEqual([{ x: 25, y: 18 }, { x: 40, y: 20 }]);
    expect(listeners.get("pointermove")?.size).toBe(2);

    const upFn = [...listeners.get("pointerup")!][0];
    upFn();
    expect(dragEnded).toBe(1);
    expect(listeners.get("pointermove")?.size ?? 0).toBe(1);
    render(null, root);
    expect(listeners.get("pointermove")?.size ?? 0).toBe(0);
  });

  it("unsubscribes EditorStore async font listener on dispose()", () => {
    const store = new EditorStore(createEmptyDocument());
    const spy = vi.spyOn(store, "rebaselineInitialLayout");

    notifyAsyncFontLoaded();
    expect(spy).toHaveBeenCalledTimes(1);

    store.dispose();
    notifyAsyncFontLoaded();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("keeps a single window listener across repeated useFrameResizeModifier mounts", async () => {
    const { doc, root } = makeFakeDom();
    vi.stubGlobal("document", doc);

    const listeners = new Map<string, Set<Function>>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: Function) => {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)!.add(fn);
      },
      removeEventListener: (name: string, fn: Function) => {
        listeners.get(name)?.delete(fn);
      }
    });

    function Host() {
      useHostLifecycle(() => installFrameResizeModifier());
      return h("div", null);
    }

    let seenHeld = false;
    function OverlayConsumer() {
      seenHeld = useFrameResizeModifier();
      return h("span", null, String(seenHeld));
    }

    const hostRoot = doc.createElement("div");
    render(h(Host, null), hostRoot);
    editorHostRef(doc.createElement("div"));

    for (let i = 0; i < 5; i++) {
      render(h(OverlayConsumer, null), root);
      render(null, root);
    }
    render(h(OverlayConsumer, null), root);

    expect(listeners.get("keydown")?.size).toBe(1);
    expect(listeners.get("keyup")?.size).toBe(1);
    expect(listeners.get("blur")?.size).toBe(1);

    const onKeyDown = [...listeners.get("keydown")!][0];
    onKeyDown({ metaKey: true, ctrlKey: false });
    await vi.waitFor(() => expect(seenHeld).toBe(true));

    editorHostRef(null);
    expect(listeners.get("keydown")?.size ?? 0).toBe(0);
    expect(listeners.get("keyup")?.size ?? 0).toBe(0);
    expect(listeners.get("blur")?.size ?? 0).toBe(0);
  });
});
