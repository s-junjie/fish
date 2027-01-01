import { describe, expect, it } from "vitest";
import type { AssetRef, CodeModuleDef, DesignDocument } from "../src/core/dsl/types";
import { reuseUnchangedPayloads } from "../src/core/persistence/reuse-heavy-payload";

const canvas = { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#000" } } as const;

function asset(id: string, uri: string, extra: Partial<AssetRef> = {}): AssetRef {
  return { id, name: id, uri, width: 10, height: 10, ...extra } as AssetRef;
}

function doc(assets?: AssetRef[], codeModules?: CodeModuleDef[]): DesignDocument {
  return {
    id: "doc_x",
    version: "0.1",
    name: "Doc",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas,
    pages: [{ id: "page_1", name: "Page 1", canvas, children: [] }],
    activePageId: "page_1",
    ...(assets ? { assets } : {}),
    ...(codeModules ? { codeModules } : {})
  } as unknown as DesignDocument;
}

describe("reuseUnchangedPayloads", () => {
  it("returns the parsed document when there is nothing to compare against", () => {
    const next = doc([asset("a1", "data:image/png;base64,AAAA")]);
    expect(reuseUnchangedPayloads(undefined, next)).toBe(next);
  });

  it("keeps the asset array when nothing changed", () => {
    const prev = doc([asset("a1", "data:image/png;base64,AAAA")]);
    const next = doc([asset("a1", "data:image/png;base64,AAAA")]);
    const out = reuseUnchangedPayloads(prev, next);

    expect(out).not.toBe(next);
    expect(out.assets).toBe(prev.assets);
    expect(out.assets?.[0]).toBe(prev.assets?.[0]);
  });

  it("adopts a replaced bitmap and keeps every other reference", () => {
    const prev = doc([asset("a1", "data:image/png;base64,AAAA"), asset("a2", "data:image/png;base64,BBBB")]);
    const next = doc([asset("a1", "data:image/png;base64,AAAA"), asset("a2", "data:image/png;base64,CCCC")]);
    const out = reuseUnchangedPayloads(prev, next);

    expect(out.assets).not.toBe(prev.assets);
    expect(out.assets?.[0]).toBe(prev.assets?.[0]);
    expect(out.assets?.[1]).toBe(next.assets?.[1]);
    expect(out.assets?.[1].uri).toBe("data:image/png;base64,CCCC");
  });

  it("adopts an asset whose size or credit moved even when the bytes matched", () => {
    const prev = doc([asset("a1", "data:image/png;base64,AAAA", { width: 10 })]);
    const next = doc([asset("a1", "data:image/png;base64,AAAA", { width: 20 })]);
    const out = reuseUnchangedPayloads(prev, next);

    expect(out.assets?.[0]).toBe(next.assets?.[0]);
  });

  it("does not reuse the array of a reordered asset list", () => {
    const prev = doc([asset("a1", "data:image/png;base64,AAAA"), asset("a2", "data:image/png;base64,BBBB")]);
    const next = doc([asset("a2", "data:image/png;base64,BBBB"), asset("a1", "data:image/png;base64,AAAA")]);
    const out = reuseUnchangedPayloads(prev, next);

    expect(out.assets).not.toBe(prev.assets);
    expect(out.assets?.[0]).toBe(prev.assets?.[1]);
    expect(out.assets?.[1]).toBe(prev.assets?.[0]);
  });

  it("never gives a document payload it did not carry", () => {
    const prev = doc([asset("a1", "data:image/png;base64,AAAA")]);
    const out = reuseUnchangedPayloads(prev, doc());

    expect(out.assets).toBeUndefined();
  });
});
