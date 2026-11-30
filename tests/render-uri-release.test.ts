import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  imageRenderUri,
  releaseAsset,
  releaseIdleTiers,
  renderUriRevision,
  resetRenderUris
} from "../src/core/assets/render-uri";

const photo = { uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 };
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
  return { revoked, created: () => handles };
}

function stubCanvas(handles: string[]) {
  vi.stubGlobal("document", {
    querySelectorAll: () =>
      handles.map((href) => ({
        getAttribute: (name: string) => (name === "href" ? href : null)
      }))
  });
}

describe("dropping the proxies no layer paints any more", () => {
  beforeEach(() => {
    resetRenderUris();
  });

  afterEach(() => {
    resetRenderUris();
    vi.unstubAllGlobals();
  });

  it("keeps the bake the canvas still paints and drops the bigger one", async () => {
    const { revoked } = stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    const big = imageRenderUri(photo, 900, 900);
    imageRenderUri(photo, 256, 256);
    await settle();
    const small = imageRenderUri(photo, 256, 256);
    expect(big.startsWith("blob:")).toBe(true);
    expect(small.startsWith("blob:")).toBe(true);
    expect(small).not.toBe(big);

    stubCanvas([small]);
    releaseIdleTiers();

    expect(revoked).toContain(big);
    expect(revoked).not.toContain(small);
  });

  it("keeps a bake an <img> in the assets panel still shows", async () => {
    const { revoked } = stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    const big = imageRenderUri(photo, 900, 900);

    vi.stubGlobal("document", {
      querySelectorAll: () => [
        { getAttribute: (name: string) => (name === "src" ? big : null) }
      ]
    });
    releaseIdleTiers();

    expect(revoked).not.toContain(big);
  });

  it("drops every bake once nothing on the canvas names one", async () => {
    const { revoked } = stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    const big = imageRenderUri(photo, 900, 900);

    stubCanvas([]);
    releaseIdleTiers();

    expect(revoked).toContain(big);
  });

  it("never revokes the original bitmap while a layer is still painting it", async () => {
    const { revoked } = stubEngine();
    imageRenderUri(photo, 3000, 3000);
    await settle();
    const shared = imageRenderUri(photo, 3000, 3000);
    expect(shared.startsWith("blob:")).toBe(true);

    releaseIdleTiers();

    expect(revoked).not.toContain(shared);
  });

  it("drops the original bitmap once no layer asks for it whole", async () => {
    const { revoked } = stubEngine();
    imageRenderUri(photo, 3000, 3000);
    await settle();
    const shared = imageRenderUri(photo, 3000, 3000);
    imageRenderUri(photo, 900, 900);
    await settle();

    releaseIdleTiers();

    expect(revoked).toContain(shared);
  });

  it("keeps only the tier the last frame asked for where no canvas can be read", async () => {
    const { revoked } = stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    const big = imageRenderUri(photo, 900, 900);
    imageRenderUri(photo, 256, 256);
    await settle();
    const small = imageRenderUri(photo, 256, 256);

    releaseIdleTiers();

    expect(revoked).toContain(big);
    expect(revoked).not.toContain(small);
  });

  it("rebakes a tier it released instead of serving a revoked handle", async () => {
    stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    const big = imageRenderUri(photo, 900, 900);

    stubCanvas([]);
    releaseIdleTiers();

    const again = imageRenderUri(photo, 900, 900);
    expect(again).not.toBe(big);
    await settle();
    expect(imageRenderUri(photo, 900, 900)).not.toBe(big);
  });

  it("bakes only the tier the frame asked for, not a second one to keep warm", async () => {
    const engine = stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    imageRenderUri(photo, 900, 900);
    await settle();
    expect(engine.created()).toBe(1);
  });

  it("repaints nothing when the pass only dropped handles no layer paints", async () => {
    stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    imageRenderUri(photo, 900, 900);

    await new Promise((r) => setTimeout(r, 80));
    stubCanvas([]);
    const before = renderUriRevision.value;
    releaseIdleTiers();
    await new Promise((r) => setTimeout(r, 80));

    expect(renderUriRevision.value).toBe(before);
  });

  it("drops every bake of an asset the document no longer holds", async () => {
    const { revoked } = stubEngine();
    imageRenderUri(photo, 900, 900);
    await settle();
    const big = imageRenderUri(photo, 900, 900);

    releaseAsset(photo.uri);

    expect(revoked).toContain(big);
    expect(imageRenderUri(photo, 900, 900)).not.toBe(big);
  });
});
