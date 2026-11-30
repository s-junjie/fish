import { afterEach, describe, expect, it } from "vitest";
import { serializeSelfParts } from "../src/core/data-bridge";
import { assetMarker, clearSlicedAssets, registerSlicedAssets } from "../src/core/assets/asset-source";
import { buildClipboardPayloadAsync, parseClipboardPayload } from "../src/core/interactions/clipboard-payload";
import { pasteFragmentIntoDoc, remintFragment } from "../src/core/interactions/clipboard-fragment";
import type { DesignDocument } from "../src/core/dsl/types";

const SHELL = `<!doctype html>
<html><head><title>stub</title></head><body><div id="app"></div></body></html>`;

const canvas = { width: 800, height: 600, unit: "px" as const, background: { type: "solid" as const, color: "#fff" } };

afterEach(() => {
  clearSlicedAssets();
});

describe("clipboard payload with sliced fish-asset markers", () => {
  it("materializes sliced markers so cross-document paste writes valid bytes", async () => {
    const payloadBytes = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=";
    const marker = assetMarker("ast_1", "d1");
    registerSlicedAssets(
      new Map([
        [
          "ast_1#d1",
          {
            file: new Blob([payloadBytes]),
            prefix: "data:image/png;base64,",
            start: 0,
            end: payloadBytes.length
          }
        ]
      ])
    );

    const imgRect = {
      id: "r1",
      type: "rect" as const,
      name: "pic",
      x: 10,
      y: 10,
      width: 100,
      height: 100,
      fills: [{ type: "image" as const, assetId: "ast_1", fit: "cover" as const }]
    };

    const docA = {
      docId: "doc_a",
      id: "doc_a",
      version: "0.1",
      name: "Doc A",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      canvas,
      pages: [{ id: "p1", name: "Page 1", canvas, children: [imgRect] }],
      activePageId: "p1",
      assets: [{ id: "ast_1", name: "pic.png", uri: marker, width: 100, height: 100 }]
    } as unknown as DesignDocument;

    const raw = await buildClipboardPayloadAsync(docA, [imgRect as any], "clip_1");
    const parsed = parseClipboardPayload(raw)!;
    expect(parsed.assets).toHaveLength(1);
    expect(parsed.assets[0].uri).toBe(`data:image/png;base64,${payloadBytes}`);

    clearSlicedAssets();

    const docB = {
      docId: "doc_b",
      id: "doc_b",
      version: "0.1",
      name: "Doc B",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      canvas,
      pages: [{ id: "p1", name: "Page 1", canvas, children: [] }],
      activePageId: "p1",
      assets: []
    } as unknown as DesignDocument;

    const fragment = remintFragment(docB, parsed);
    const pasted = pasteFragmentIntoDoc(
      docB,
      fragment,
      [],
      { viewport: { x: 0, y: 0, width: 800, height: 600 } }
    );

    expect(pasted.doc.assets?.length).toBe(1);
    expect(pasted.doc.assets![0].uri).toBe(`data:image/png;base64,${payloadBytes}`);
    const saved = await serializeSelfParts(pasted.doc, SHELL).blob.text();
    expect(saved).toContain(payloadBytes);
    expect(saved).not.toContain("fish-asset:");
  });
});
