import { afterEach, describe, expect, it } from "vitest";
import { ASSET_IMAGE_QUALITY, canvasDataUri } from "../src/core/assets/encode-policy";
import { loadImageAsset } from "../src/core/interactions/image-loader";

const realBitmap = globalThis.createImageBitmap;
const realCanvas = globalThis.OffscreenCanvas;

afterEach(() => {
  globalThis.createImageBitmap = realBitmap;
  globalThis.OffscreenCanvas = realCanvas;
});

describe("the quality the app encodes an asset at", () => {
  /**
   * An asset is the user's picture, not a delivery target: any quality below 1
   * re-encodes it lossily, and that loss is unrecoverable once it is in the file.
   * 1 is what selects WebP's lossless `VP8L` encoder in Chromium.
   */
  it("is lossless, so an asset never loses pixels", () => {
    expect(ASSET_IMAGE_QUALITY).toBe(1);
  });

  it("asks for WebP at that quality", () => {
    const asked: Array<[string, number | undefined]> = [];
    const canvas = {
      toDataURL: (type: string, quality?: number) => {
        asked.push([type, quality]);
        return "data:image/webp;base64,AAA";
      }
    };

    expect(canvasDataUri(canvas as unknown as HTMLCanvasElement)).toMatch(/^data:image\/webp/);
    expect(asked).toEqual([["image/webp", 1]]);
  });

  it("keeps the PNG an engine without WebP hands back", () => {
    const canvas = {
      toDataURL: (type: string) => (type === "image/webp" ? "data:image/png;base64,AAA" : "data:image/png;base64,BBB")
    };

    expect(canvasDataUri(canvas as unknown as HTMLCanvasElement)).toBe("data:image/png;base64,BBB");
  });

  it("is what an imported photo is re-encoded with", async () => {
    const calls: Array<{ type?: string; quality?: number }> = [];
    globalThis.createImageBitmap = (async () => ({ width: 6000, height: 4000, close: () => {} })) as any;
    globalThis.OffscreenCanvas = class {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return { drawImage: () => {} };
      }
      async convertToBlob(options: { type?: string; quality?: number }) {
        calls.push(options);
        return new Blob(["webp"], { type: "image/webp" });
      }
    } as any;

    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    await loadImageAsset(file);

    expect(calls[0]).toEqual({ type: "image/webp", quality: ASSET_IMAGE_QUALITY });
  });
});
