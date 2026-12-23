import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { installHostBridge } from "../src/core/plugins/host-bridge";
import { PluginPanelsLayer } from "../src/ui/plugins/PluginPanelsLayer";
import {
  activePluginId,
  closePluginPanel,
  openPluginPanel,
  pendingHandoff,
  pluginRuntime
} from "../src/ui/plugins/plugin-runtime";
import { pluginList } from "../src/core/plugins/store";
import { useCanvasFileDrop } from "../src/ui/hooks/useCanvasFileDrop";

installHostBridge();

function makeDom() {
  const createNode = (tag: string, nodeType = 1): any => {
    const childNodes: any[] = [];
    const attrs: Record<string, string | number> = {};
    const events: Record<string, Function[]> = {};
    const node: any = {
      nodeType,
      nodeName: tag.toUpperCase(),
      tagName: tag.toUpperCase(),
      onclick: null,
      ondragover: null,
      ondrop: null,
      style: {},
      className: "",
      childNodes,
      children: childNodes,
      parentNode: null,
      ownerDocument: null as any,
      namespaceURI: "http://www.w3.org/1999/xhtml",
      setAttribute(k: string, v: string | number) {
        attrs[k] = String(v);
      },
      getAttribute(k: string) {
        return attrs[k] ?? null;
      },
      removeAttribute(k: string) {
        delete attrs[k];
      },
      closest(sel: string) {
        let cur: any = node;
        while (cur) {
          if (sel.includes("button") && cur.tagName === "BUTTON") return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      contains(target: any) {
        let cur = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 340, height: 340 }),
      addEventListener: (name: string, fn: Function) => {
        const key = name.toLowerCase();
        (events[key] ??= []).push(fn);
      },
      removeEventListener: (name: string, fn: Function) => {
        const key = name.toLowerCase();
        if (!events[key]) return;
        events[key] = events[key].filter((f) => f !== fn);
      },
      dispatch: (name: string, ev: any) => {
        const key = name.toLowerCase();
        const event = { type: name, ...ev };
        for (const fn of events[key] ?? []) fn.call(node, event);
      },
      appendChild(c: any) {
        if (c.parentNode) c.parentNode.removeChild(c);
        c.parentNode = node;
        childNodes.push(c);
        return c;
      },
      insertBefore(c: any, ref: any) {
        if (c.parentNode) c.parentNode.removeChild(c);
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
  const body = createNode("body");
  const doc: any = {
    body,
    querySelector: () => null,
    createElement: (tag: string) => createNode(tag, 1),
    createElementNS: (_ns: string, tag: string) => createNode(tag, 1),
    createTextNode: (data: string) => ({ nodeType: 3, data, parentNode: null })
  };
  return { doc, body, root: createNode("div") };
}

function findAll(node: any, pred: (n: any) => boolean, out: any[] = []): any[] {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const c of node.childNodes ?? []) findAll(c, pred, out);
  return out;
}

describe("plugin panel close, handoff, and drop isolation", () => {
  afterEach(() => {
    closePluginPanel();
    pluginList.value = { items: [], ready: false, error: null };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("resets PluginBoundary when switching from a crashed plugin to importer and closes cleanly via close button", async () => {
    const { doc, body, root } = makeDom();
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: () => {},
      removeEventListener: () => {}
    });

    const manifestA = {
      id: "fish.icons",
      name: "Icons",
      description: "Icons",
      category: "plugin" as const,
      icon: "sparkles" as const,
      version: "1.0.0",
      hostApi: "1" as const,
      sha256: "0".repeat(64),
      bytes: 1
    };
    const manifestB = {
      id: "fish.importer",
      name: "Import",
      description: "Import",
      category: "plugin" as const,
      icon: "import" as const,
      version: "1.0.0",
      hostApi: "1" as const,
      sha256: "1".repeat(64),
      bytes: 1
    };
    pluginList.value = { items: [manifestA, manifestB], ready: true, error: null };
    activePluginId.value = "fish.icons";
    pluginRuntime.value = {
      status: "ready",
      manifest: manifestA,
      mod: {
        apiVersion: "1",
        Component: () => {
          throw new Error("boom");
        }
      }
    };

    const dummyCtx = {} as any;
    render(
      h(PluginPanelsLayer, {
        isUiVisible: true,
        commentsMode: false,
        rightRailVisible: true,
        inspectorCollapsed: false,
        onToggleInspector: () => {},
        agentContext: dummyCtx,
        pluginContext: dummyCtx,
        selectedIds: new Set<string>()
      }),
      root
    );

    try {
      await new Promise((r) => setTimeout(r, 30));
      expect(findAll(body, (n) => n.getAttribute?.("data-floating-window") === "true").length).toBe(1);

      activePluginId.value = "fish.importer";
      pluginRuntime.value = {
        status: "ready",
        manifest: manifestB,
        mod: { apiVersion: "1", Component: () => h("div", { "data-importer-ready": "true" }, "Importer Body") }
      };
      await new Promise((r) => setTimeout(r, 30));

      expect(findAll(body, (n) => n.getAttribute?.("data-importer-ready") === "true").length).toBe(1);

      const closeBtn = findAll(body, (n) => n.tagName === "BUTTON" && n.getAttribute?.("aria-label") === "Close")[0];
      expect(closeBtn).toBeDefined();
      closeBtn.dispatch("click", { preventDefault() {}, stopPropagation() {} });
      await new Promise((r) => setTimeout(r, 50));

      expect(activePluginId.peek()).toBeNull();
      expect(pluginRuntime.peek().status).toBe("idle");
      expect(findAll(body, (n) => n.getAttribute?.("data-floating-window") === "true").length).toBe(0);
    } finally {
      render(null, root);
    }
  });

  it("ignores defaultPrevented drops in global window guardDrop so ImportDropZone does not double-trigger", () => {
    const winListeners: Record<string, Function[]> = {};
    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: (name: string, fn: Function) => {
        (winListeners[name] ??= []).push(fn);
      },
      removeEventListener: (name: string, fn: Function) => {
        if (!winListeners[name]) return;
        winListeners[name] = winListeners[name].filter((f) => f !== fn);
      }
    });

    const onImportFiles = vi.fn();
    useCanvasFileDrop({
      canvasContainerRef: { current: null },
      pan: { x: 0, y: 0 },
      zoom: 1,
      enabled: true,
      onImportFiles
    });

    const htmlFile = new File(["<html><body>hi</body></html>"], "page.html", { type: "text/html" });

    const handledEvent = {
      defaultPrevented: true,
      preventDefault: vi.fn(),
      dataTransfer: { files: [htmlFile], types: ["Files"], dropEffect: "" }
    };
    for (const fn of winListeners["drop"] ?? []) fn(handledEvent);
    expect(onImportFiles).not.toHaveBeenCalled();

    const unhandledEvent = {
      defaultPrevented: false,
      preventDefault: vi.fn(),
      dataTransfer: { files: [htmlFile], types: ["Files"], dropEffect: "" }
    };
    for (const fn of winListeners["drop"] ?? []) fn(unhandledEvent);
    expect(onImportFiles).toHaveBeenCalledTimes(1);
    expect(onImportFiles).toHaveBeenCalledWith([htmlFile]);
  });

  it("stops drop and dragOver propagation inside ImportDropZone", async () => {
    const { ImportDropZone } = await import("../src/plugins/importer/ImportDropZone");
    const { doc, root } = makeDom();
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: () => {},
      removeEventListener: () => {}
    });

    const onFile = vi.fn();
    render(
      h(ImportDropZone, {
        ui: { Button: (props: any) => h("button", props, props.children) } as any,
        locale: "en",
        disabled: false,
        onFile,
        onText: () => {}
      }),
      root
    );

    const dropButton = findAll(root, (n) => n.tagName === "BUTTON")[0];
    expect(dropButton).toBeDefined();

    const dragOverEv = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    dropButton.dispatch("dragover", dragOverEv);
    expect(dragOverEv.preventDefault).toHaveBeenCalledTimes(1);
    expect(dragOverEv.stopPropagation).toHaveBeenCalledTimes(1);

    const htmlFile = new File(["<html><body>hi</body></html>"], "page.html", { type: "text/html" });
    const dropEv = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      dataTransfer: { files: [htmlFile] }
    };
    dropButton.dispatch("drop", dropEv);
    expect(dropEv.preventDefault).toHaveBeenCalledTimes(1);
    expect(dropEv.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onFile).toHaveBeenCalledWith(htmlFile);

    render(null, root);
  });

  it("clears pendingHandoff and activePluginId atomically on closePluginPanel", () => {
    const file = new File(["<html></html>"], "a.html", { type: "text/html" });
    openPluginPanel("fish.importer", { id: 1, kind: "file", file, source: "html" });
    expect(activePluginId.peek()).toBe("fish.importer");
    expect(pendingHandoff.peek()?.id).toBe(1);

    closePluginPanel();
    expect(activePluginId.peek()).toBeNull();
    expect(pendingHandoff.peek()).toBeNull();
    expect(pluginRuntime.peek().status).toBe("idle");
  });
});
