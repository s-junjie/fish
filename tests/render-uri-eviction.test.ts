import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { imageRenderUri, isAssetOpaque, resetRenderUris } from "../src/core/assets/render-uri";

const settle = () => new Promise((r) => setTimeout(r, 0));

function stubEngine() {
  let handles = 0;
  const revoked: string[] = [];
  vi.stubGlobal("fetch", async () => ({ ok: true, blob: async () => ({ size: 1 }) }));
  vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000, close() {} }));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(public width: number, public height: number) {}
      getContext() {
        return {
          clearRect() {},
          drawImage() {},
          getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4).fill(255) })
        };
      }
      async convertToBlob() {
        return { size: 1 };
      }
    }
  );
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => `blob:fish/${++handles}`),
    revokeObjectURL: vi.fn((handle: string) => revoked.push(handle))
  });
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());
  return { revoked };
}

describe("an entry evicted from the render cache", () => {
  beforeEach(() => {
    resetRenderUris();
  });

  afterEach(() => {
    resetRenderUris();
    vi.unstubAllGlobals();
  });

  it("releases the shared handle it holds, not only its tiers", async () => {
    const { revoked } = stubEngine();
    const uris: string[] = [];
    for (let i = 0; i < 257; i++) {
      const uri = `data:image/png;base64,${i}`;
      uris.push(uri);
      imageRenderUri({ uri, width: 4000, height: 3000 }, 3000, 3000);
      await settle();
    }
    expect(revoked).toContain("blob:fish/1");
    expect(revoked.length).toBeGreaterThanOrEqual(1);
    expect(uris.length).toBe(257);
  });

  it("forgets an image's opacity when its entry is evicted, instead of pinning the URI", async () => {
    stubEngine();
    const first = "data:image/png;base64,first";
    expect(isAssetOpaque(first)).toBe(false);
    await settle();
    expect(isAssetOpaque(first)).toBe(true);

    for (let i = 0; i < 257; i++) {
      imageRenderUri({ uri: `data:image/png;base64,filler${i}`, width: 4000, height: 3000 }, 300, 300);
      await settle();
    }

    expect(isAssetOpaque(first)).toBe(false);
  });
});
