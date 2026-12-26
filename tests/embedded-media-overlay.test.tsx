import { describe, expect, it } from "vitest";
import type { DesignDocument, FrameElement, HtmlEmbedElement, VideoElement } from "../src/core/dsl/types";
import { identityMatrix, multiply, translation } from "../src/core/geometry/matrix";
import { compileRenderScene } from "../src/core/engine/scene-graph";
import {
  collectMediaItems,
  collectMountedMediaIds,
  computeMediaLayerSplit,
  shouldAutoPlayVideo,
  shouldMountLiveHtmlEmbed
} from "../src/ui/canvas/EmbeddedMediaOverlay";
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

describe("EmbeddedMediaOverlay", () => {
  it("collects alwaysLive html embeds with exact worldMatrix", () => {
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
  });

  it("gates video autoplay to presentMode or idle canvas selection", () => {
    const autoVid: VideoElement = {
      id: "vid_auto",
      type: "video",
      name: "Auto",
      x: 0,
      y: 0,
      width: 480,
      height: 270,
      assetId: "asset_vid",
      autoplay: true
    };
    const manualVid: VideoElement = { ...autoVid, id: "vid_manual", autoplay: false };
    const doc: DesignDocument = {
      ...makeDoc([autoVid]),
      assets: [{ id: "asset_vid", name: "clip.mp4", uri: "https://example.com/clip.mp4" }]
    };

    expect(shouldAutoPlayVideo(autoVid, { presentMode: true })).toBe(true);
    expect(shouldAutoPlayVideo(manualVid, { presentMode: true })).toBe(false);
    expect(shouldAutoPlayVideo(autoVid, { presentMode: false, isSelected: false, isInteractive: false })).toBe(false);
    expect(shouldAutoPlayVideo(autoVid, { presentMode: false, isSelected: true, isInteractive: false })).toBe(true);
    expect(shouldAutoPlayVideo(autoVid, { presentMode: false, isSelected: false, isInteractive: true })).toBe(true);
    expect(shouldAutoPlayVideo(autoVid, { presentMode: false, isSelected: true, isGesturing: true })).toBe(false);
    expect(shouldAutoPlayVideo(autoVid, { presentMode: true, isSelected: false, isGesturing: true })).toBe(true);

    expect(
      collectMountedMediaIds(doc.pages[0].children, doc, {
        presentMode: false,
        zoom: 1,
        selectedIds: new Set(),
        interactiveMediaId: null
      })
    ).toBeNull();
    expect(
      collectMountedMediaIds(doc.pages[0].children, doc, {
        presentMode: false,
        zoom: 1,
        selectedIds: new Set(["vid_auto"]),
        interactiveMediaId: null
      })
    ).toEqual(new Set(["vid_auto"]));
    expect(
      collectMountedMediaIds(doc.pages[0].children, doc, {
        presentMode: false,
        zoom: 1,
        selectedIds: new Set(["vid_auto"]),
        interactiveMediaId: null,
        isGesturing: true
      })
    ).toBeNull();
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
