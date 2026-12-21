import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { writeFigmaPlugin, loadPluginContext } from "./helpers/figma-plugin-runtime";

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("external plugins, figma plugin, and chrome extension fixes", () => {
  it("supports nested layer fill via mapElements and mount search in external plugins", () => {
    expect(read("src/plugins/_shared/ImageSearchPanel.tsx")).toContain("mapElements(curPage.children");
    for (const file of [
      "src/plugins/openverse/OpenversePluginView.tsx",
      "src/plugins/pixabay/PixabayPluginView.tsx",
      "src/plugins/wikimedia/WikimediaPluginView.tsx"
    ]) {
      const src = read(file);
      expect(src).toContain("ImageSearchPanel");
      expect(src).toContain("selectOrFillRemoteImage");
    }
    expect(read("src/plugins/icons/IconsPluginView.tsx")).toContain("useRefEffect<HTMLDivElement>");
    expect(read("src/plugins/openverse/OpenversePluginView.tsx")).toContain("useRefEffect<HTMLDivElement>");
  });

  it("fixes PhotoFxPluginView nested coordinates, lines/bars angle-45 preview, and shadow tokens", () => {
    const src = read("src/plugins/photo-fx/PhotoFxPluginView.tsx");
    expect(src).toContain("parentWorldOrigin(pageChildren, primarySelected.id)");
    expect(src).toContain("triggerPreview(loadedImageRef.current, next)");
    expect(src).not.toContain("shadow-xs");
  });

  it("fixes figma-plugin host scope deck flag, selectionchange, copy postMessage, unreadable types, and archive-need", async () => {
    writeFigmaPlugin();
    const uiSrc = read("figma-plugin/ui.src.html");
    expect(uiSrc).not.toContain('document.addEventListener("selectionchange"');

    const posted: unknown[] = [];
    const handlers: Record<string, Function> = {};
    let onMessage: ((msg: any) => Promise<void>) | undefined;
    const compSet = {
      id: "cs1",
      name: "Buttons",
      type: "COMPONENT_SET",
      visible: true,
      opacity: 1,
      absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
      width: 100,
      height: 100,
      rotation: 0,
      relativeTransform: [[1, 0, 0], [0, 1, 0]],
      children: []
    };
    const fakeFigma: any = {
      mixed: Symbol("mixed"),
      apiVersion: "1.0.0",
      editorType: "slides",
      root: { id: "r1", name: "Deck", children: [] },
      currentPage: {
        id: "p1",
        name: "Slide 1",
        backgrounds: [],
        children: [{ type: "SLIDE_GRID" }, compSet],
        selection: [compSet]
      },
      ui: {
        onmessage: undefined,
        postMessage(m: unknown) {
          posted.push(m);
        }
      },
      showUI() {},
      on(ev: string, cb: Function) {
        handlers[ev] = cb;
      },
      closePlugin() {}
    };
    Object.defineProperty(fakeFigma.ui, "onmessage", {
      set(fn) {
        onMessage = fn;
      },
      get() {
        return onMessage;
      }
    });
    fakeFigma.root.children = [fakeFigma.currentPage];

    loadPluginContext("plugin.js", {
      figma: fakeFigma,
      __html__: "<html></html>"
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(handlers.selectionchange).toBeTypeOf("function");

    posted.length = 0;
    await onMessage!({ type: "scopes" });
    expect((posted[0] as any).deck).toBe(true);

    posted.length = 0;
    await onMessage!({ type: "export", scope: "selection", images: false });
    expect(posted.some((m: any) => m?.type === "bundle-begin")).toBe(true);
    expect(posted.some((m: any) => m?.type === "exported" && m?.streamed === true)).toBe(true);

    posted.length = 0;
    await onMessage!({ type: "copy", scope: "selection", images: false });
    expect(posted.some((m) => m === undefined)).toBe(false);
    expect(posted.some((m: any) => m?.type === "copied")).toBe(true);

    posted.length = 0;
    await onMessage!({ type: "archive-need", from: 0 });
    expect(posted.some((m: any) => m?.type === "copied")).toBe(true);

    const hostSrc = read("figma-plugin/host.js");
    expect(hostSrc).toContain("UNREADABLE_BY_TYPE[node.type]");
  });

  it("returns false for unhandled chrome extension messages instead of keeping channel open", () => {
    let listener: Function | undefined;
    const sandbox: Record<string, any> = {
      window: {},
      document: { getElementById: () => null },
      Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
      chrome: {
        runtime: {
          onMessage: {
            addListener(fn: Function) {
              listener = fn;
            }
          }
        }
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(read("chrome-extension/content.js"), sandbox);
    expect(listener).toBeTypeOf("function");
    const keptOpen = listener!({ action: "unknown-noop-action" }, {}, () => {});
    expect(keptOpen).toBe(false);
  });
});
