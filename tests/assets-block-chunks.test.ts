import { afterEach, describe, expect, it, vi } from "vitest";
import { ASSETS_BLOCK_RE, serializeSelfParts } from "../src/core/persistence/container";
import type { AssetRef, DesignDocument } from "../src/core/dsl/types";

const SHELL = "<html><head></head><body></body></html>";
const realDocument = (globalThis as any).document;

afterEach(() => {
  (globalThis as any).document = realDocument;
});

const ASSETS: AssetRef[] = [
  { id: "asset_1", name: "One", uri: "data:image/png;base64,AAA" },
  { id: "asset_2", name: "Two", uri: "data:text/html,<svg></svg>" },
  { id: "asset_3", name: "Three", uri: "data:image/png;base64,CCC" }
];

function docWith(assets: AssetRef[]): DesignDocument {
  return {
    docId: "doc_block",
    id: "doc_block",
    version: "0.1",
    name: "Block",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    canvas: { width: 100, height: 100, unit: "px" },
    pages: [{ id: "p1", name: "P1", canvas: { width: 100, height: 100 }, children: [] }],
    activePageId: "p1",
    assets
  } as unknown as DesignDocument;
}

async function blockOf(doc: DesignDocument): Promise<string> {
  const text = await serializeSelfParts(doc, SHELL).blob.text();
  return ASSETS_BLOCK_RE.exec(text)?.[1] ?? "";
}

function expectedBlock(assets: AssetRef[]): string {
  const uris: Record<string, string> = {};
  for (const asset of assets) if (asset.uri) uris[asset.id] = asset.uri;
  return `\n${JSON.stringify(uris, null, 2).replace(/<\//g, "\\u003c/")}\n  `;
}

describe("the assets block a save composes", () => {
  it("is the same text a full re-serialization would produce", async () => {
    (globalThis as any).document = { querySelector: () => null };
    expect(await blockOf(docWith(ASSETS))).toBe(expectedBlock(ASSETS));

    const swapped = [ASSETS[0], { ...ASSETS[1], uri: "data:image/png;base64,ZZZ" }, ASSETS[2]];
    expect(await blockOf(docWith(swapped))).toBe(expectedBlock(swapped));

    expect(await blockOf(docWith(ASSETS))).toBe(expectedBlock(ASSETS));
  });

  it("escapes a `</` a bitmap URI carries, as the whole-block form did", async () => {
    (globalThis as any).document = { querySelector: () => null };
    const block = await blockOf(docWith([ASSETS[1]]));
    expect(block).toContain("\\u003c/svg>");
    expect(block).not.toContain("</svg>");
  });

  it("never re-serializes the whole map when one bitmap changed", async () => {
    (globalThis as any).document = { querySelector: () => null };
    const spy = vi.spyOn(JSON, "stringify");
    const wholeMap = () =>
      spy.mock.calls.filter((call) => {
        const value = call[0] as Record<string, unknown> | null;
        if (!value || typeof value !== "object" || Array.isArray(value)) return false;
        const keys = Object.keys(value);
        return (
          keys.length === ASSETS.length &&
          keys.every((key) => key.startsWith("asset_")) &&
          keys.every((key) => typeof value[key] === "string")
        );
      }).length;

    await serializeSelfParts(docWith(ASSETS), SHELL).blob.text();
    const first = wholeMap();
    await serializeSelfParts(
      docWith([ASSETS[0], { ...ASSETS[1], uri: "data:image/png;base64,DDD" }, ASSETS[2]]),
      SHELL
    ).blob.text();
    const second = wholeMap() - first;
    spy.mockRestore();

    expect(first).toBe(0);
    expect(second).toBe(0);
  });
});
