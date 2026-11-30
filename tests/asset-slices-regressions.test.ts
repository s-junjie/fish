import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeSelfParts } from "../src/core/data-bridge";
import {
  assetMarker,
  clearSlicedAssets,
  registerSlicedAssets,
  sliceDataUri,
  slicedAssetFor
} from "../src/core/assets/asset-source";
import { attachAssetSlices, readAssetSlices } from "../src/core/persistence/asset-slices";
import { documentFromPayload } from "../src/core/persistence/container";
import { writeFileSafely } from "../src/core/persistence/save-in-place";
import { readHtmlSlices } from "../src/core/persistence/slice-read";
import { saveDocAsNewFile } from "../src/core/persistence/writeback";
import type { DesignDocument } from "../src/core/dsl/types";

const SHELL = `<!doctype html>
<html><head><title>stub</title></head><body><div id="app"></div></body></html>`;

const canvas = { width: 800, height: 600, unit: "px" as const, background: { type: "solid" as const, color: "#fff" } };

function makeDoc(assets: DesignDocument["assets"]): DesignDocument {
  return {
    docId: "doc_reg",
    id: "doc_reg",
    version: "0.1",
    name: "Regressions",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas,
    pages: [{ id: "p1", name: "Page 1", canvas, children: [] }],
    activePageId: "p1",
    assets
  } as DesignDocument;
}

afterEach(() => {
  clearSlicedAssets();
  vi.unstubAllGlobals();
});

describe("asset slice regressions", () => {
  it("finds #fish-assets when id=\"fish-assets\" straddles the 2MB chunk boundary", async () => {
    const boundary = 2 * 1024 * 1024;
    const prefixPad = "x".repeat(boundary - 6);
    const html = `<!doctype html><html><body>${prefixPad}<script id="fish-assets" type="application/json">{"img1":"data:image/png;base64,QUJDRA=="}</script></body></html>`;
    const blob = new Blob([html], { type: "text/html" });
    const file = { size: blob.size, slice: (s?: number, e?: number) => blob.slice(s, e), text: () => blob.text() };

    const idx = await readAssetSlices(file);
    expect(idx).not.toBeNull();
    expect(idx!.assets.get("img1")?.prefix).toBe("data:image/png;base64,");
    expect(await blob.slice(idx!.assets.get("img1")!.start, idx!.assets.get("img1")!.end).text()).toBe("QUJDRA==");
  });

  it("restores video, audio, remote URL, and percent-encoded SVG URIs on disk reload", async () => {
    const assets: DesignDocument["assets"] = [
      { id: "img_png", name: "img", uri: "data:image/png;base64,iVBORw0KGgo=", width: 10, height: 10 },
      { id: "vid_mp4", name: "vid", uri: "data:video/mp4;base64,AAAAIGZ0eXBtcDQy", width: 100, height: 100, duration: 2 },
      { id: "aud_mp3", name: "aud", uri: "data:audio/mpeg;base64,SUQzBAAAAAA=", width: 0, height: 0, duration: 3 },
      { id: "img_url", name: "url", uri: "https://example.com/photo.jpg?v=1", width: 50, height: 50 },
      { id: "img_svg", name: "svg", uri: "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22/%3E", width: 20, height: 20 }
    ];
    const doc = makeDoc(assets);
    const savedV1 = await serializeSelfParts(doc, SHELL).blob.text();
    const blob1 = new Blob([savedV1], { type: "text/html" });
    const file1 = { size: blob1.size, slice: (s?: number, e?: number) => blob1.slice(s, e), text: () => blob1.text() };

    const slices = await readHtmlSlices(file1);
    expect(slices).toBeDefined();
    const parsed = documentFromPayload(slices!.payloadText)!;
    expect(parsed.assets?.every((a) => a.uri === "")).toBe(true);

    const reloaded = await attachAssetSlices(file1, parsed);
    const byId = new Map(reloaded.assets!.map((a) => [a.id, a.uri]));
    expect(byId.get("img_png")?.startsWith("fish-asset:img_png#")).toBe(true);
    expect(byId.get("vid_mp4")).toBe("data:video/mp4;base64,AAAAIGZ0eXBtcDQy");
    expect(byId.get("aud_mp3")).toBe("data:audio/mpeg;base64,SUQzBAAAAAA=");
    expect(byId.get("img_url")).toBe("https://example.com/photo.jpg?v=1");
    expect(byId.get("img_svg")).toBe("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22/%3E");

    const savedV2 = await serializeSelfParts(reloaded, SHELL).blob.text();
    expect(savedV2).toContain("AAAAIGZ0eXBtcDQy");
    expect(savedV2).toContain("SUQzBAAAAAA=");
    expect(savedV2).toContain("https://example.com/photo.jpg?v=1");
    expect(savedV2).toContain("data:image/svg+xml,%3Csvg");
  });

  it("does not reuse invalidated File slices from assetChunk after rebind at identical offsets", async () => {
    const doc = makeDoc([
      { id: "img1", name: "photo", uri: "data:image/png;base64,QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=", width: 10, height: 10 }
    ]);
    const htmlV1 = await serializeSelfParts(doc, SHELL).blob.text();
    const blobV1 = new Blob([htmlV1], { type: "text/html" });
    let v1Invalidated = false;
    const fileV1 = {
      size: blobV1.size,
      slice(s?: number, e?: number) {
        if (v1Invalidated) {
          return new Blob([]).slice(0, 0) && {
            arrayBuffer: () => Promise.reject(new DOMException("NotReadableError", "NotReadableError")),
            text: () => Promise.reject(new DOMException("NotReadableError", "NotReadableError")),
            slice: () => fileV1.slice(s, e)
          } as unknown as Blob;
        }
        return blobV1.slice(s, e);
      },
      text: () => blobV1.text()
    };

    const slices = await readHtmlSlices(fileV1);
    const parsed = documentFromPayload(slices!.payloadText)!;
    const loadedDoc = await attachAssetSlices(fileV1, parsed);

    const out1 = await serializeSelfParts(loadedDoc, SHELL).blob.text();
    v1Invalidated = true;

    const blobV2 = new Blob([out1], { type: "text/html" });
    const fileV2 = { size: blobV2.size, slice: (s?: number, e?: number) => blobV2.slice(s, e), text: () => blobV2.text() };
    await attachAssetSlices(fileV2, loadedDoc);

    const sameLengthDoc = { ...loadedDoc, name: "Regressions" };
    const out2 = await serializeSelfParts(sameLengthDoc, SHELL).blob.text();
    expect(out2).toContain("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=");
  });

  it("rebinds sliced assets after saveDocAsNewFile overwrites a file", async () => {
    const payload = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=";
    const doc = makeDoc([{ id: "img1", name: "photo", uri: `data:image/png;base64,${payload}`, width: 10, height: 10 }]);
    const htmlV1 = await serializeSelfParts(doc, SHELL).blob.text();
    const blobV1 = new Blob([htmlV1], { type: "text/html" });
    let invalidated = false;
    let writtenBlob: Blob | null = null;

    const fileV1 = {
      size: blobV1.size,
      slice: (s?: number, e?: number) => {
        if (invalidated) {
          return {
            arrayBuffer: () => Promise.reject(new DOMException("NotReadableError", "NotReadableError")),
            text: () => Promise.reject(new DOMException("NotReadableError", "NotReadableError")),
            slice: () => fileV1.slice(s, e)
          } as unknown as Blob;
        }
        return blobV1.slice(s, e);
      },
      text: () => blobV1.text()
    };

    const slices = await readHtmlSlices(fileV1);
    const loadedDoc = await attachAssetSlices(fileV1, documentFromPayload(slices!.payloadText)!);
    const marker = loadedDoc.assets![0].uri;
    expect(marker.startsWith("fish-asset:img1#")).toBe(true);

    vi.stubGlobal("showSaveFilePicker", async () => ({
      name: "copy.fish.html",
      createWritable: async () => ({
        write: async (data: Blob) => {
          writtenBlob = data instanceof Blob ? data : new Blob([data]);
          invalidated = true;
        },
        close: async () => undefined
      }),
      getFile: async () => writtenBlob!
    }));

    const res = await saveDocAsNewFile(loadedDoc, "copy.fish.html", SHELL);
    expect(res.ok).toBe(true);
    expect(await sliceDataUri(marker)).toBe(`data:image/png;base64,${payload}`);
  });

  it("never falls back to another digest on digest-qualified markers", () => {
    registerSlicedAssets(
      new Map([
        ["img1#d2", { file: new Blob(["NEW"]), prefix: "data:image/png;base64,", start: 0, end: 3 }]
      ])
    );
    expect(slicedAssetFor(assetMarker("img1", "d1"))).toBeUndefined();
    expect(slicedAssetFor("img1")).toBeDefined();
  });

  it("refreshes LRU recency on re-register and keeps >512 image documents serializable", async () => {
    const batch1 = new Map<string, { file: Blob; prefix: string; start: number; end: number }>();
    for (let i = 0; i < 400; i += 1) {
      batch1.set(`a_${i}#d`, { file: new Blob(["AAAA"]), prefix: "data:image/png;base64,", start: 0, end: 4 });
    }
    registerSlicedAssets(batch1);
    registerSlicedAssets(
      new Map([["a_0#d", { file: new Blob(["AAAA"]), prefix: "data:image/png;base64,", start: 0, end: 4 }]])
    );
    const batch2 = new Map<string, { file: Blob; prefix: string; start: number; end: number }>();
    for (let i = 400; i < 600; i += 1) {
      batch2.set(`a_${i}#d`, { file: new Blob(["BBBB"]), prefix: "data:image/png;base64,", start: 0, end: 4 });
    }
    registerSlicedAssets(batch2);
    expect(slicedAssetFor("a_0#d")).toBeDefined();
    expect(slicedAssetFor("a_1#d")).toBeUndefined();

    clearSlicedAssets();
    const manyAssets = Array.from({ length: 520 }, (_, i) => ({
      id: `m_${i}`,
      name: `m_${i}`,
      uri: `data:image/png;base64,QUJD${i}`,
      width: 10,
      height: 10
    }));
    const html = await serializeSelfParts(makeDoc(manyAssets), SHELL).blob.text();
    const blob = new Blob([html], { type: "text/html" });
    const file = { size: blob.size, slice: (s?: number, e?: number) => blob.slice(s, e), text: () => blob.text() };
    const slices = await readHtmlSlices(file);
    const reloaded = await attachAssetSlices(file, documentFromPayload(slices!.payloadText)!);
    const resaved = await serializeSelfParts(reloaded, SHELL).blob.text();
    expect(resaved).toContain("QUJD0");
    expect(resaved).toContain("QUJD519");
  });

  it("preserves replaced slice bytes in memory for Undo after writeFileSafely", async () => {
    const oldBytes = "T0xEQllURVM=";
    const docV1 = makeDoc([{ id: "img1", name: "photo", uri: `data:image/png;base64,${oldBytes}`, width: 10, height: 10 }]);
    const htmlV1 = await serializeSelfParts(docV1, SHELL).blob.text();
    let diskBlob = new Blob([htmlV1], { type: "text/html" });
    let v1Invalidated = false;

    const handle = {
      name: "undo.fish.html",
      getFile: async () => {
        const snap = diskBlob;
        return {
          size: snap.size,
          lastModified: 100,
          text: () => (v1Invalidated && snap.size === htmlV1.length ? Promise.reject(new DOMException("NotReadableError", "NotReadableError")) : snap.text()),
          slice: (s?: number, e?: number) => {
            if (v1Invalidated && snap === diskBlob && snap.size === htmlV1.length) {
              return {
                arrayBuffer: () => Promise.reject(new DOMException("NotReadableError", "NotReadableError")),
                text: () => Promise.reject(new DOMException("NotReadableError", "NotReadableError")),
                slice: () => snap.slice(s, e)
              } as unknown as Blob;
            }
            return snap.slice(s, e);
          }
        };
      },
      createWritable: async () => ({
        write: async (data: Blob) => {
          v1Invalidated = true;
          diskBlob = data instanceof Blob ? data : new Blob([data]);
        },
        close: async () => undefined
      })
    };

    const initialFile = await handle.getFile();
    const slices = await readHtmlSlices(initialFile);
    const loadedDoc = await attachAssetSlices(initialFile, documentFromPayload(slices!.payloadText)!);
    const oldMarker = loadedDoc.assets![0].uri;
    expect(oldMarker.startsWith("fish-asset:img1#")).toBe(true);

    const replacedDoc = makeDoc([{ id: "img1", name: "photo", uri: "data:image/png;base64,TkVXQllURVM=", width: 10, height: 10 }]);
    const writeRes = await writeFileSafely(replacedDoc, handle, SHELL, { requireUnchanged: false });
    expect(writeRes.ok).toBe(true);

    expect(await sliceDataUri(oldMarker)).toBe(`data:image/png;base64,${oldBytes}`);
    const undoneOut = await serializeSelfParts(loadedDoc, SHELL).blob.text();
    expect(undoneOut).toContain(oldBytes);
  });
});
