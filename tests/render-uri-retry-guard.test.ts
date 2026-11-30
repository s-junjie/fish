import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSlicedAssets, registerSlicedAssets } from "../src/core/assets/asset-source";
import { displayUriFor, onAssetUrlReady, releaseAssetUrls } from "../src/core/assets/asset-url";
import { imageRenderUri, onRenderUriReady, resetRenderUris } from "../src/core/assets/render-uri";

const settle = () => new Promise((r) => setTimeout(r, 80));

describe("render-uri and asset-url failure retry guards", () => {
  beforeEach(() => {
    resetRenderUris();
    clearSlicedAssets();
    releaseAssetUrls();
  });

  afterEach(() => {
    resetRenderUris();
    clearSlicedAssets();
    releaseAssetUrls();
    vi.unstubAllGlobals();
  });

  it("stops retrying and avoids notifying when tier baking fails to load the blob", async () => {
    const fetchSpy = vi.fn(async () => ({ ok: false, blob: async () => new Blob() }));
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("createImageBitmap", vi.fn());
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("URL", { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() });
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());

    const notified = vi.fn();
    const off = onRenderUriReady(notified);
    const photo = { uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 };

    imageRenderUri(photo, 900, 900);
    await settle();
    imageRenderUri(photo, 900, 900);
    await settle();

    off();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(notified).not.toHaveBeenCalled();
  });

  it("stops retrying and avoids notifying when shared blob loading fails", async () => {
    const fetchSpy = vi.fn(async () => ({ ok: false, blob: async () => new Blob() }));
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("createImageBitmap", vi.fn());
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("URL", { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() });
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());

    const notified = vi.fn();
    const off = onRenderUriReady(notified);
    const photo = { uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 };

    imageRenderUri(photo, 3000, 3000);
    await settle();
    imageRenderUri(photo, 3000, 3000);
    await settle();

    off();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(notified).not.toHaveBeenCalled();
  });

  it("serves shared handle without retrying when decoded bitmap is no larger than requested tier", async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, blob: async () => ({ size: 1 }) }));
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("createImageBitmap", async () => ({ width: 600, height: 400, close() {} }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return { drawImage() {} };
        }
      }
    );
    let handles = 0;
    vi.stubGlobal("URL", { createObjectURL: () => `blob:fish/${++handles}`, revokeObjectURL: vi.fn() });
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());

    const notified = vi.fn();
    const off = onRenderUriReady(notified);
    const stale = { uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 };

    imageRenderUri(stale, 900, 900);
    await settle();
    const resolved = imageRenderUri(stale, 900, 900);
    await settle();

    off();
    expect(resolved).toBe("blob:fish/1");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(notified).toHaveBeenCalledTimes(1);
  });

  it("stops retrying when createImageBitmap rejects during tier baking", async () => {
    const bitmapSpy = vi.fn(async () => {
      throw new Error("decode failed");
    });
    vi.stubGlobal("fetch", async () => ({ ok: true, blob: async () => ({ size: 1 }) }));
    vi.stubGlobal("createImageBitmap", bitmapSpy);
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("URL", { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() });
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());

    const notified = vi.fn();
    const off = onRenderUriReady(notified);
    const corrupt = { uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 };

    imageRenderUri(corrupt, 900, 900);
    await settle();
    imageRenderUri(corrupt, 900, 900);
    await settle();

    off();
    expect(bitmapSpy).toHaveBeenCalledTimes(1);
    expect(notified).not.toHaveBeenCalled();
  });

  it("stops retrying and avoids notifying when sliced asset url decoding fails", async () => {
    const textSpy = vi.fn(async () => {
      throw new Error("corrupt slice");
    });
    registerSlicedAssets(
      new Map([
        [
          "broken#1",
          {
            file: { slice: () => ({ text: textSpy } as unknown as Blob) },
            prefix: "data:image/png;base64,",
            start: 0,
            end: 10
          }
        ]
      ])
    );

    const notified = vi.fn();
    const off = onAssetUrlReady(notified);

    displayUriFor("fish-asset:broken#1");
    await settle();
    displayUriFor("fish-asset:broken#1");
    await settle();

    off();
    expect(textSpy).toHaveBeenCalledTimes(1);
    expect(notified).not.toHaveBeenCalled();
  });
});
