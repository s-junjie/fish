import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeSelf, serializeSelfParts } from "../src/core/data-bridge";
import { toDocumentTextParts } from "../src/core/document-json";
import {
  assetMarker,
  clearSlicedAssets,
  materializeDocument,
  materializeRef,
  materializeUri,
  registerSlicedAssets,
  slicedAssetFor
} from "../src/core/assets/asset-source";
import { displayUriFor, ensureAssetUrl, PLACEHOLDER_URI, releaseAssetUrls } from "../src/core/assets/asset-url";
import {
  imageRenderUri,
  onRenderUriReady,
  resetRenderUris,
  scheduleTierRelease
} from "../src/core/assets/render-uri";
import { attachAssetSlices } from "../src/core/persistence/asset-slices";
import { assetBytes, assetExportName } from "../src/core/assets/export-asset";

const SHELL = `<!doctype html>
<html><head><title>stub</title></head><body><div id="app"></div></body></html>`;

const canvas = { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#fff" } };

const PAYLOAD = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=";

function withAssets(assets: { id: string; uri: string }[]) {
  return {
    docId: "doc_sliced",
    id: "doc_sliced",
    version: "0.1",
    name: "Sliced",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas,
    pages: [{ id: "p1", name: "Page 1", canvas, children: [] }],
    activePageId: "p1",
    assets: assets.map((asset) => ({ ...asset, name: "photo", width: 10, height: 10 }))
  } as never;
}

const assetsBlock = (text: string): string => /<script id="fish-assets"[\s\S]*?<\/script>/.exec(text)![0];

afterEach(() => {
  clearSlicedAssets();
  releaseAssetUrls();
  resetRenderUris();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("writing a sliced asset back to disk", () => {
  it("reproduces the bytes an inline uri would have written", async () => {
    const inline = serializeSelf(withAssets([{ id: "a1", uri: `data:image/png;base64,${PAYLOAD}` }]), SHELL);

    registerSlicedAssets(
      new Map([
        [
          "a1",
          {
            file: new Blob([PAYLOAD], { type: "text/plain" }),
            prefix: "data:image/png;base64,",
            start: 0,
            end: PAYLOAD.length
          }
        ]
      ])
    );
    const sliced = await serializeSelfParts(withAssets([{ id: "a1", uri: assetMarker("a1", "d1") }]), SHELL).blob.text();

    expect(assetsBlock(sliced)).toBe(assetsBlock(inline));
  });

  it("keeps inline and sliced rows in the same block", async () => {
    const both = withAssets([
      { id: "a1", uri: "data:image/png;base64,AAAA" },
      { id: "a2", uri: "data:image/webp;base64,BBBB" }
    ]);
    const inline = serializeSelf(both, SHELL);

    registerSlicedAssets(
      new Map([
        ["a2", { file: new Blob(["BBBB"]), prefix: "data:image/webp;base64,", start: 0, end: 4 }]
      ])
    );
    const sliced = await serializeSelfParts(
      withAssets([
        { id: "a1", uri: "data:image/png;base64,AAAA" },
        { id: "a2", uri: assetMarker("a2", "d2") }
      ]),
      SHELL
    ).blob.text();

    expect(assetsBlock(sliced)).toBe(assetsBlock(inline));
  });

  it("never lets a marker reach the file", async () => {
    registerSlicedAssets(
      new Map([["a1#d1", { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length }]])
    );
    const doc = withAssets([{ id: "a1", uri: assetMarker("a1", "d1") }]);
    const parts = toDocumentTextParts(doc, { pretty: true, assets: "external" });

    expect(parts.jsonParts.join("")).not.toContain("fish-asset:");

    const text = await serializeSelfParts(doc, SHELL).blob.text();
    expect(text).not.toContain("fish-asset:");
    expect(assetsBlock(text)).toContain(PAYLOAD);
  });

  it("refuses a marker whose bytes are gone", () => {
    const doc = withAssets([{ id: "a1", uri: assetMarker("a1", "d1") }]);
    expect(() => serializeSelf(doc, SHELL)).toThrow(/no bytes behind it/);
  });

  it("writes a replaced bitmap from its own uri, not the slice left under that id", async () => {
    registerSlicedAssets(
      new Map([["a1#d1", { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length }]])
    );
    const doc = withAssets([{ id: "a1", uri: "data:image/png;base64,TkVXQllURVM=" }]);

    const text = await serializeSelfParts(doc, SHELL).blob.text();

    expect(text).toContain("TkVXQllURVM=");
    expect(text).not.toContain(PAYLOAD);
  });

  it("writes the bytes a marker names, even when a newer slice shares its id", async () => {
    const OLD = "T0xEQVlURVM=";
    const NEW = "TkVXQllURVM=";
    registerSlicedAssets(
      new Map([
        ["a1#old", { file: new Blob([OLD]), prefix: "data:image/png;base64,", start: 0, end: OLD.length }],
        ["a1#new", { file: new Blob([NEW]), prefix: "data:image/png;base64,", start: 0, end: NEW.length }]
      ])
    );
    const doc = withAssets([{ id: "a1", uri: assetMarker("a1", "old") }]);

    const text = await serializeSelfParts(doc, SHELL).blob.text();

    expect(text).toContain(OLD);
    expect(text).not.toContain(NEW);
  });

  it("refuses the string writer rather than dropping the asset", () => {
    registerSlicedAssets(
      new Map([["a1#d1", { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length }]])
    );
    expect(() => serializeSelf(withAssets([{ id: "a1", uri: assetMarker("a1", "d1") }]), SHELL)).toThrow(/sliced assets/);
  });

  it("forgets a slice once cleared", () => {
    registerSlicedAssets(
      new Map([["a1#d1", { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length }]])
    );
    expect(slicedAssetFor("a1")).toBeDefined();
    clearSlicedAssets();
    expect(slicedAssetFor("a1")).toBeUndefined();
  });

  it("hands a data uri back to whoever needs text", async () => {
    registerSlicedAssets(
      new Map([["a1#d1", { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length }]])
    );
    const doc = {
      assets: [{ id: "a1", uri: assetMarker("a1", "d1") }, { id: "a2", uri: "data:image/png;base64,ZZZ" }]
    };
    const out = await materializeDocument(doc);
    expect(out.assets[0].uri).toBe(`data:image/png;base64,${PAYLOAD}`);
    expect(out.assets[1]).toBe(doc.assets[1]);
  });

  it("marks only the assets the file actually carries", async () => {
    const text = `<!doctype html><html><body>
  <script id="fish-assets" type="application/json">{"a1":"data:image/png;base64,${PAYLOAD}"}</script>
</body></html>`;
    const blob = new Blob([text]);
    const handle = { size: blob.size, slice: (s?: number, e?: number) => blob.slice(s, e), text: () => blob.text() };
    const doc = {
      assets: [
        { id: "a1", uri: `data:image/png;base64,${PAYLOAD}` },
        { id: "a9", uri: "data:image/png;base64,OTHER" }
      ]
    } as never;

    const out = await attachAssetSlices(handle, doc);
    const marked = (out as { assets: { uri: string }[] }).assets[0].uri;
    expect(marked.startsWith(assetMarker("a1", ""))).toBe(true);
    expect(slicedAssetFor(marked)).toBeDefined();
    expect((out as { assets: { uri: string }[] }).assets[1].uri).toBe("data:image/png;base64,OTHER");
    clearSlicedAssets();
  });

  it("keeps a video on its data uri so playback paths stay untouched", async () => {
    const text = `<!doctype html><html><body>
  <script id="fish-assets" type="application/json">{"v1":"data:video/mp4;base64,${PAYLOAD}"}</script>
</body></html>`;
    const blob = new Blob([text]);
    const handle = { size: blob.size, slice: (s?: number, e?: number) => blob.slice(s, e), text: () => blob.text() };
    const doc = { assets: [{ id: "v1", uri: `data:video/mp4;base64,${PAYLOAD}` }] } as never;

    const out = await attachAssetSlices(handle, doc);
    expect((out as { assets: { uri: string }[] }).assets[0].uri).toBe(`data:video/mp4;base64,${PAYLOAD}`);
    clearSlicedAssets();
  });

  it("exports a sliced asset under the name and bytes it stands for", async () => {
    registerSlicedAssets(
      new Map([["a1#d1", { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length }]])
    );
    const uri = assetMarker("a1", "d1");
    expect(assetExportName({ uri, name: "holiday photo" })).toBe("holiday photo.png");
    const blob = await assetBytes(uri);
    expect(blob.size).toBe(26);
    clearSlicedAssets();
  });

  it("materializes blob: refs via sliced asset id fallback and fetch fallback", async () => {
    registerSlicedAssets(
      new Map([["a1#d1", { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length }]])
    );
    const slicedRef = await materializeRef({ id: "a1", uri: "blob:fish/stale-1" });
    expect(slicedRef.uri).toBe(`data:image/png;base64,${PAYLOAD}`);

    vi.stubGlobal("fetch", async () => ({
      ok: true,
      blob: async () => new Blob(["hi"], { type: "text/plain" })
    }));
    const fetchedRef = await materializeRef({ id: "unregistered", uri: "blob:fish/live-2" });
    expect(fetchedRef.uri).toBe("data:text/plain;base64,aGk=");
    expect(await materializeUri("blob:fish/live-2")).toBe("data:text/plain;base64,aGk=");
  });

  it("evicts latestByAsset when sliced cache exceeds MAX_SLICES", () => {
    const batch = new Map<string, { file: Blob; prefix: string; start: number; end: number }>();
    for (let i = 0; i < 520; i += 1) {
      batch.set(`asset_${i}#d`, { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length });
    }
    registerSlicedAssets(batch);
    expect(slicedAssetFor("asset_0")).toBeUndefined();
    expect(slicedAssetFor("asset_519")).toBeDefined();
  });

  it("invalidates cached asset-url handles once their slice is cleared", async () => {
    registerSlicedAssets(
      new Map([["a1#d1", { file: new Blob([PAYLOAD]), prefix: "data:image/png;base64,", start: 0, end: PAYLOAD.length }]])
    );
    vi.stubGlobal("fetch", async () => ({ ok: true, blob: async () => new Blob(["x"]) }));
    const revoke = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: () => "blob:fish/u1", revokeObjectURL: revoke });

    expect(await ensureAssetUrl("fish-asset:a1#d1")).toBe("blob:fish/u1");
    expect(displayUriFor("fish-asset:a1#d1")).toBe("blob:fish/u1");

    clearSlicedAssets();
    expect(displayUriFor("fish-asset:a1#d1")).toBe(PLACEHOLDER_URI);
    expect(revoke).toHaveBeenCalledWith("blob:fish/u1");
  });

  it("cancels pending notify and release timers in resetRenderUris", async () => {
    vi.useFakeTimers();
    const revoke = vi.fn();
    vi.stubGlobal("fetch", async () => ({ ok: true, blob: async () => ({ size: 1 }) }));
    vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000, close() {} }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return { drawImage() {} };
        }
        async convertToBlob() {
          return { size: 1 };
        }
      }
    );
    let handles = 0;
    vi.stubGlobal("URL", { createObjectURL: () => `blob:fish/${++handles}`, revokeObjectURL: revoke });
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());

    const notified = vi.fn();
    const off = onRenderUriReady(notified);
    imageRenderUri({ uri: "data:image/png;base64,iVBORw0KGgo=", width: 4000, height: 3000 }, 900, 900);
    await vi.advanceTimersByTimeAsync(0);
    scheduleTierRelease(500);
    resetRenderUris();
    await vi.advanceTimersByTimeAsync(1500);
    off();
    expect(notified).not.toHaveBeenCalled();
  });
});
