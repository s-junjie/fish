import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  imageRenderUri,
  isPlaceholderUri,
  preferStoredUris,
  resetRenderUris,
  withStoredUris
} from "../src/core/assets/render-uri";

const photo = { uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 };

let handles = 0;

function stubEngine() {
  handles = 0;
  vi.stubGlobal("fetch", async () => ({ ok: true, blob: async () => ({ size: 1 }) }));
  vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000, close() {} }));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(public width: number, public height: number) {}
      getContext() {
        return { drawImage() {} };
      }
      async convertToBlob() {
        return { size: 1 };
      }
    }
  );
  const createObjectURL = vi.fn(() => `blob:fish/${++handles}`);
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("what a layer points at while its own bake is still being made", () => {
  beforeEach(() => {
    resetRenderUris();
    stubEngine();
  });

  afterEach(() => {
    resetRenderUris();
    vi.unstubAllGlobals();
  });

  it("paints a fully transparent pixel, so a cold layer is not tinted", () => {
    const uri = imageRenderUri(photo, 900, 900);
    expect(isPlaceholderUri(uri)).toBe(true);

    const png = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
    let offset = 8;
    let pixel: number[] | null = null;
    while (offset < png.length) {
      const length = png.readUInt32BE(offset);
      const type = png.toString("ascii", offset + 4, offset + 8);
      if (type === "IDAT") pixel = [...inflateSync(png.subarray(offset + 8, offset + 8 + length))];
      offset += 12 + length;
    }
    expect(pixel).not.toBeNull();
    expect(pixel![4]).toBe(0);
  });

  it("paints a placeholder instead of decoding the document's own bitmap", () => {
    const first = imageRenderUri(photo, 900, 900);
    expect(first).not.toBe(photo.uri);
    expect(first.startsWith("data:image/")).toBe(true);
    expect(first.length).toBeLessThan(200);
  });

  it("answers with a bake already in hand instead of falling back to the source", async () => {
    imageRenderUri(photo, 900, 900);
    await settle();

    const large = imageRenderUri(photo, 900, 900);
    expect(large.startsWith("blob:")).toBe(true);

    const small = imageRenderUri(photo, 256, 256);
    expect(small.startsWith("blob:")).toBe(true);
    expect(small).not.toBe(photo.uri);
  });

  it("asks for a tier it has not baked yet while answering from one it has", async () => {
    imageRenderUri(photo, 900, 900);
    await settle();

    const temporary = imageRenderUri(photo, 1800, 1800);
    expect(temporary.startsWith("blob:")).toBe(true);

    await settle();
    const sharp = imageRenderUri(photo, 1800, 1800);
    expect(sharp).not.toBe(temporary);
    expect(sharp.startsWith("blob:")).toBe(true);
  });

  it("hands back the stored bitmap where a caller cannot wait for one", () => {
    expect(withStoredUris(() => imageRenderUri(photo, 900, 900))).toBe(photo.uri);
  });

  it("hands back the stored bitmap on a page that exists to be captured", () => {
    preferStoredUris();
    expect(imageRenderUri(photo, 900, 900)).toBe(photo.uri);
    preferStoredUris(false);
    expect(imageRenderUri(photo, 900, 900)).not.toBe(photo.uri);
  });

  it("stops asking for stored bitmaps once the caller is done", () => {
    withStoredUris(() => {});
    expect(imageRenderUri(photo, 900, 900)).not.toBe(photo.uri);
  });
});
