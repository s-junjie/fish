import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { imageRenderUri, proxyInlineUri, resetRenderUris } from "../src/core/assets/render-uri";

const photo = { uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 };
const settle = () => new Promise((r) => setTimeout(r, 0));

function stubEngine(edge = 4000) {
  let handles = 0;
  let fetches = 0;
  let bitmaps = 0;
  vi.stubGlobal("fetch", async () => {
    fetches += 1;
    return {
      ok: true,
      blob: async () => ({ size: 1, type: "image/png", arrayBuffer: async () => new ArrayBuffer(4) })
    };
  });
  vi.stubGlobal("createImageBitmap", async () => {
    bitmaps += 1;
    return { width: edge, height: Math.round(edge * 0.75), close() {} };
  });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(public width: number, public height: number) {}
      getContext() {
        return { drawImage() {} };
      }
      async convertToBlob() {
        return { size: 2, type: "image/webp", arrayBuffer: async () => new ArrayBuffer(4) };
      }
    }
  );
  vi.stubGlobal("URL", {
    createObjectURL: () => `blob:fish/${++handles}`,
    revokeObjectURL: () => {}
  });
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());
  return { fetches: () => fetches, bitmaps: () => bitmaps };
}

describe("the source bitmap a bake reads", () => {
  beforeEach(() => {
    resetRenderUris();
  });

  afterEach(() => {
    resetRenderUris();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("is fetched once while a proxy tier and the whole image are both asked for", async () => {
    const engine = stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    imageRenderUri(photo, 3000, 3000);
    await settle();

    expect(engine.fetches()).toBe(1);
  });

  it("is fetched again only after it has been idle past its window", async () => {
    vi.useFakeTimers();
    const engine = stubEngine();
    imageRenderUri(photo, 900, 900);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.fetches()).toBe(1);

    await vi.advanceTimersByTimeAsync(3000);
    imageRenderUri(photo, 200, 200);
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.fetches()).toBe(2);
  });
});

describe("inlining a baked tier for a self-contained cover", () => {
  beforeEach(() => {
    resetRenderUris();
  });

  afterEach(() => {
    resetRenderUris();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("hands back the webp bytes as a data URI, encoded once", async () => {
    const engine = stubEngine();
    const inline = await proxyInlineUri(photo.uri, 2048);

    expect(inline?.startsWith("data:image/webp;base64,")).toBe(true);
    expect(await proxyInlineUri(photo.uri, 2048)).toBe(inline);
    expect(engine.bitmaps()).toBe(1);
  });

  it("answers nothing for an image already no wider than the tier", async () => {
    stubEngine(800);
    expect(await proxyInlineUri(photo.uri, 2048)).toBeNull();
  });

  it("answers nothing for a source that is not an inline payload", async () => {
    stubEngine();
    expect(await proxyInlineUri("https://example.test/a.png", 2048)).toBeNull();
  });
});
