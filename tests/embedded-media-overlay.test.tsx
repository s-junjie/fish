import { describe, expect, it } from "vitest";
import type { DesignDocument, FrameElement, HtmlEmbedElement, VideoElement } from "../src/core/dsl/types";
import { identityMatrix, multiply, translation } from "../src/core/geometry/matrix";
import { getShapeLocalPath } from "../src/core/geometry/gradient-utils";
import { compileRenderScene } from "../src/core/engine/scene-graph";
import {
  collectMediaItems,
  collectMountedMediaIds,
  computeMediaLayerSplit,
  shouldMountLiveHtmlEmbed
} from "../src/ui/canvas/EmbeddedMediaOverlay";
import { SvgHtmlEmbedNode } from "../src/ui/canvas/SvgHtmlEmbedNode";
import { SvgVideoNode } from "../src/ui/canvas/SvgVideoNode";
import type { NodeRenderContext } from "../src/ui/canvas/NodeRenderContext";
import { isHeic } from "../src/core/interactions/image-loader";
import { isDroppedMedia } from "../src/core/import/dropped-intake";
import { injectZoomGuard } from "../src/core/interactions/html-embed-snapshot";

function makeDoc(children: DesignDocument["pages"][0]["children"]): DesignDocument {
  const canvas = { width: 1200, height: 1200, background: { type: "solid" as const, color: "#f5f5f5" }, unit: "px" as const };
  return {
    id: "doc_test",
    version: "0.1",
    name: "test",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    canvas,
    pages: [{ id: "p1", name: "Page 1", canvas, children }],
    activePageId: "p1"
  };
}

function makeCtx(doc: DesignDocument, overrides: Partial<NodeRenderContext> = {}): NodeRenderContext {
  return {
    docRef: { current: doc },
    zoom: 1,
    rasterScale: 1,
    worldBounds: new Map(),
    viewportBox: null,
    selectedIds: new Set(),
    setSelectedIds: () => {},
    activeTool: "select",
    dragOverFrameId: null,
    editingCanvasTextId: null,
    canvasTextDraft: "",
    setCanvasTextDraft: () => {},
    canvasTextInputRef: { current: null },
    onElementMouseDown: () => {},
    onStartCanvasTextEdit: () => {},
    onCommitCanvasText: () => {},
    onCancelCanvasText: () => {},
    frameTitles: true,
    presentMode: false,
    defsPrefix: "em_",
    ...overrides
  };
}

function elementsIn(vnode: any, out: any[] = []): any[] {
  if (vnode == null || typeof vnode !== "object") return out;
  if (typeof vnode.type === "string") out.push(vnode);
  const children = vnode.props?.children;
  for (const c of Array.isArray(children) ? children : [children]) {
    elementsIn(c, out);
  }
  return out;
}

describe("EmbeddedMediaOverlay", () => {
  it("collects alwaysLive html embeds and enables pointer events when interactiveMediaId matches", () => {
    const htmlEl: HtmlEmbedElement = {
      id: "ex_live",
      type: "html",
      name: "Explore / Live Prototype",
      x: 610,
      y: 1152,
      width: 390,
      height: 844,
      borderRadius: 52,
      alwaysLive: true,
      srcdoc: "<!DOCTYPE html><html><body><div>Hello</div></body></html>"
    };
    const doc = makeDoc([htmlEl]);
    const items: Parameters<typeof collectMediaItems>[4] = [];
    collectMediaItems(doc.pages[0].children, identityMatrix(), 1, [], items);

    expect(items).toHaveLength(1);
    expect(items[0].el.id).toBe("ex_live");
    expect(items[0].worldMatrix).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 610, f: 1152 });
    expect(multiply(items[0].worldMatrix, translation(-htmlEl.x, -htmlEl.y))).toEqual({
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      e: 0,
      f: 0
    });

    const restingVnode = SvgHtmlEmbedNode({
      el: htmlEl,
      shapeLocalD: getShapeLocalPath(htmlEl),
      isSelected: false,
      ctx: makeCtx(doc),
      onDoubleClick: () => {}
    });
    const restingIframe = elementsIn(restingVnode).filter((n) => n.type === "iframe")[0];
    expect(restingIframe.props["data-html-embed-id"]).toBe("ex_live");
    expect(restingIframe.props.style.pointerEvents).toBe("none");

    const activeVnode = SvgHtmlEmbedNode({
      el: htmlEl,
      shapeLocalD: getShapeLocalPath(htmlEl),
      isSelected: true,
      ctx: makeCtx(doc, { selectedIds: new Set(["ex_live"]), interactiveMediaId: "ex_live" }),
      onDoubleClick: () => {}
    });
    const activeIframe = elementsIn(activeVnode).filter((n) => n.type === "iframe")[0];
    expect(activeIframe.props.style.pointerEvents).toBe("auto");
    expect(elementsIn(activeVnode).filter((n) => n.type === "path" && n.props["data-hit"] === "true")).toHaveLength(0);
  });

  it("enables pointer events on selected video controls when interactiveMediaId matches", () => {
    const videoEl: VideoElement = {
      id: "vid_1",
      type: "video",
      name: "Clip",
      x: 40,
      y: 80,
      width: 480,
      height: 270,
      assetId: "asset_vid",
      controls: true
    };
    const doc = makeDoc([videoEl]);
    const resolveAssetUri = (id: string) => (id === "asset_vid" ? "blob:clip" : undefined);

    const unselected = SvgVideoNode({
      el: videoEl,
      shapeLocalD: getShapeLocalPath(videoEl),
      resolveAssetUri,
      ctx: makeCtx(doc),
      onDoubleClick: () => {}
    });
    expect(elementsIn(unselected).filter((n) => n.type === "video")[0].props.style.pointerEvents).toBe("none");
    expect(elementsIn(unselected).filter((n) => n.type === "path" && n.props["data-hit"] === "true")).toHaveLength(1);

    const selected = SvgVideoNode({
      el: videoEl,
      shapeLocalD: getShapeLocalPath(videoEl),
      resolveAssetUri,
      ctx: makeCtx(doc, { selectedIds: new Set(["vid_1"]), interactiveMediaId: "vid_1" }),
      onDoubleClick: () => {}
    });
    expect(elementsIn(selected).filter((n) => n.type === "video")[0].props.style.pointerEvents).toBe("auto");
    expect(elementsIn(selected).filter((n) => n.type === "path" && n.props["data-hit"] === "true")).toHaveLength(0);
  });

  it("collects ancestor clips for nested html embeds and skips hidden nodes", () => {
    const nested: HtmlEmbedElement = {
      id: "nested_html",
      type: "html",
      name: "Nested",
      x: 10,
      y: 20,
      width: 200,
      height: 200,
      alwaysLive: true,
      srcdoc: "<p>Nested</p>"
    };
    const hidden: HtmlEmbedElement = {
      id: "hidden_html",
      type: "html",
      name: "Hidden",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      visible: false,
      alwaysLive: true,
      srcdoc: "<p>Hidden</p>"
    };
    const frame: FrameElement = {
      id: "card",
      type: "frame",
      name: "Card",
      x: 100,
      y: 50,
      width: 300,
      height: 300,
      overflow: "hidden",
      children: [nested, hidden]
    };
    const doc = makeDoc([frame]);
    const items: Parameters<typeof collectMediaItems>[4] = [];
    collectMediaItems(doc.pages[0].children, identityMatrix(), 1, [], items);

    expect(items).toHaveLength(1);
    expect(items[0].el.id).toBe("nested_html");
    expect(items[0].worldMatrix).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 110, f: 70 });
    expect(items[0].clips).toHaveLength(1);
    expect(items[0].clips[0].id).toBe("em_clip_card");
  });

  it("mounts live html embed when selected (including from LayerPanel without interactiveMediaId)", () => {
    const htmlEl: HtmlEmbedElement = {
      id: "html_sel",
      type: "html",
      name: "Widget",
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      srcdoc: "<div>Hello</div>"
    };
    expect(shouldMountLiveHtmlEmbed(htmlEl, { presentMode: false, isInteractive: false, isSelected: false, zoom: 1 })).toBe(false);
    expect(shouldMountLiveHtmlEmbed(htmlEl, { presentMode: false, isInteractive: false, isSelected: true, zoom: 1 })).toBe(true);

    const doc = makeDoc([htmlEl]);
    const mountedWhenUnselected = collectMountedMediaIds(doc.pages[0].children, doc, {
      presentMode: false,
      zoom: 1,
      selectedIds: new Set(),
      interactiveMediaId: null
    });
    expect(mountedWhenUnselected).toBeNull();

    const mountedWhenSelected = collectMountedMediaIds(doc.pages[0].children, doc, {
      presentMode: false,
      zoom: 1,
      selectedIds: new Set(["html_sel"]),
      interactiveMediaId: null
    });
    expect(mountedWhenSelected).toEqual(new Set(["html_sel"]));
  });

  it("splits canvas layers around mounted html embeds so elements above html remain visible", () => {
    const bgHtml: HtmlEmbedElement = {
      id: "html_bg",
      type: "html",
      name: "BG",
      x: 0,
      y: 0,
      width: 800,
      height: 600,
      srcdoc: "<div>BG</div>"
    };
    const frame: FrameElement = {
      id: "slide_1",
      type: "frame",
      name: "Slide 1",
      x: 0,
      y: 0,
      width: 800,
      height: 600,
      children: [
        bgHtml,
        { id: "card_top", type: "rect", name: "Card", x: 40, y: 40, width: 200, height: 100 },
        {
          id: "title_top",
          type: "text",
          name: "Title",
          x: 60,
          y: 60,
          width: 160,
          height: 32,
          content: "Hello",
          style: { fontFamily: "Inter", fontSize: 16, fontWeight: 400 }
        }
      ]
    };
    const doc = makeDoc([frame]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const mounted = collectMountedMediaIds(doc.pages[0].children, doc, { presentMode: true, zoom: 1 });
    const split = computeMediaLayerSplit(scene, mounted);

    expect(split).not.toBeNull();
    expect(split!.aboveMediaIds).toEqual(new Set(["card_top", "title_top"]));
    expect(split!.belowAndMediaIds).toEqual(new Set(["slide_1", "html_bg"]));

    const topHtmlFrame: FrameElement = {
      ...frame,
      children: [
        { id: "card_below", type: "rect", name: "Card", x: 40, y: 40, width: 200, height: 100 },
        bgHtml
      ]
    };
    const topDoc = makeDoc([topHtmlFrame]);
    const topScene = compileRenderScene(topDoc, topDoc.pages[0].children);
    const topMounted = collectMountedMediaIds(topDoc.pages[0].children, topDoc, { presentMode: true, zoom: 1 });
    expect(computeMediaLayerSplit(topScene, topMounted)).toBeNull();
  });
});

describe("HEIC image import detection", () => {
  it("detects HEIC/HEIF by extension, MIME type, and ISO BMFF ftyp header", async () => {
    expect(await isHeic(new File([new Uint8Array([0, 0, 0, 0])], "IMG_001.HEIC", { type: "" }))).toBe(true);
    expect(await isHeic(new File([new Uint8Array([0, 0, 0, 0])], "photo.bin", { type: "image/heic" }))).toBe(true);

    const ftypHeic = new Uint8Array([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70, // ftyp
      0x68, 0x65, 0x69, 0x63, // heic
      0x00, 0x00, 0x00, 0x00
    ]);
    expect(await isHeic(new Blob([ftypHeic]))).toBe(true);
    expect(await isHeic(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "icon.png", { type: "image/png" }))).toBe(false);
  });

  it("treats dropped .heic and .heif files as media even when browser reports empty MIME", () => {
    expect(isDroppedMedia(new File([""], "IMG_1234.HEIC", { type: "" }))).toBe(true);
    expect(isDroppedMedia(new File([""], "IMG_1234.heif", { type: "" }))).toBe(true);
  });
});

describe("HTML embed zoom guard", () => {
  it("injects zoom guard at the start of <head> with fish:embed-ready notification", () => {
    const html = "<!DOCTYPE html><html><head><link rel=\"stylesheet\" href=\"app.css\"></head><body><h1>Hi</h1></body></html>";
    const guarded = injectZoomGuard(html, "ex_live");
    const headIdx = guarded.indexOf("<head>");
    const guardIdx = guarded.indexOf('data-fish-helper="zoom-guard"');
    const linkIdx = guarded.indexOf('href="app.css"');
    expect(guardIdx).toBeGreaterThan(headIdx);
    expect(guardIdx).toBeLessThan(linkIdx);
    expect(guarded).toContain("fish:embed-ready");
    expect(guarded).toContain("capture: true");
  });
});
