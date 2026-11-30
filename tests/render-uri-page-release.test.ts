import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterPage, imageRenderUri, releasePageTextures, resetRenderUris } from "../src/core/assets/render-uri";

const photo = { uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 };
const other = { uri: "data:image/png;base64,AAAA", width: 4000, height: 3000 };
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
        return { drawImage() {} };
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

describe("the textures a page leaves behind when another one takes the canvas", () => {
  beforeEach(() => {
    resetRenderUris();
  });

  afterEach(() => {
    resetRenderUris();
    vi.unstubAllGlobals();
  });

  it("releases what the old page asked for and keeps what the new page did", async () => {
    const { revoked } = stubEngine();
    enterPage("page-1");
    imageRenderUri(photo, 900, 900);
    await settle();
    const oldBake = imageRenderUri(photo, 900, 900);
    expect(oldBake.startsWith("blob:")).toBe(true);

    enterPage("page-2");
    imageRenderUri(other, 900, 900);
    await settle();
    const newBake = imageRenderUri(other, 900, 900);
    expect(newBake.startsWith("blob:")).toBe(true);

    releasePageTextures();

    expect(revoked).toContain(oldBake);
    expect(revoked).not.toContain(newBake);
  });

  it("treats a second render of the same page as the same scope", async () => {
    const { revoked } = stubEngine();
    enterPage("page-1");
    imageRenderUri(photo, 900, 900);
    await settle();
    const bake = imageRenderUri(photo, 900, 900);

    enterPage("page-1");
    releasePageTextures();

    expect(revoked).not.toContain(bake);
  });
});
