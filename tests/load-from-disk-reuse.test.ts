import { describe, expect, it } from "vitest";
import type { AssetRef, DesignDocument, HtmlSource } from "../src/core/dsl/types";
import { reuseUnchangedPayloads } from "../src/core/persistence/reuse-heavy-payload";

const canvas = { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#000" } } as const;

function asset(id: string, uri: string, extra: Partial<AssetRef> = {}): AssetRef {
  return { id, name: id, uri, width: 10, height: 10, ...extra } as AssetRef;
}

function doc(assets?: AssetRef[], htmlSources?: Record<string, HtmlSource>): DesignDocument {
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
    ...(htmlSources ? { htmlSources } : {})
  } as unknown as DesignDocument;
}

describe("reuseUnchangedPayloads", () => {
  it("returns the parsed document when there is nothing to compare against", () => {
    const next = doc([asset("a1", "data:image/png;base64,AAAA")]);
    expect(reuseUnchangedPayloads(undefined, next)).toBe(next);
  });

  it("keeps both the asset array and the source table when nothing changed", () => {
    const prev = doc([asset("a1", "data:image/png;base64,AAAA")], { h1: { text: "<p>one</p>" } });
    const next = doc([asset("a1", "data:image/png;base64,AAAA")], { h1: { text: "<p>one</p>" } });
    const out = reuseUnchangedPayloads(prev, next);

    expect(out).not.toBe(next);
    expect(out.assets).toBe(prev.assets);
    expect(out.htmlSources).toBe(prev.htmlSources);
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

  it("adopts a source whose text changed by one character and keeps the rest", () => {
    const prev = doc(undefined, { h1: { text: "<p>aaa</p>" }, h2: { text: "<p>bbb</p>" } });
    const next = doc(undefined, { h1: { text: "<p>aab</p>" }, h2: { text: "<p>bbb</p>" } });
    const out = reuseUnchangedPayloads(prev, next);

    expect(out.htmlSources).not.toBe(prev.htmlSources);
    expect(out.htmlSources?.h1).toBe(next.htmlSources?.h1);
    expect(out.htmlSources?.h2).toBe(prev.htmlSources?.h2);
  });

  it("adopts a source whose language changed on identical text", () => {
    const prev = doc(undefined, { h1: { text: "<p>x</p>", language: "html" } });
    const next = doc(undefined, { h1: { text: "<p>x</p>", language: "htm" } });
    expect(reuseUnchangedPayloads(prev, next).htmlSources?.h1).toBe(next.htmlSources?.h1);
  });

  it("drops a source the new document no longer carries", () => {
    const prev = doc(undefined, { h1: { text: "<p>x</p>" }, h2: { text: "<p>y</p>" } });
    const next = doc(undefined, { h1: { text: "<p>x</p>" } });
    const out = reuseUnchangedPayloads(prev, next);

    expect(Object.keys(out.htmlSources ?? {})).toEqual(["h1"]);
    expect(out.htmlSources?.h1).toBe(prev.htmlSources?.h1);
  });

  it("never gives a document payload it did not carry", () => {
    const prev = doc([asset("a1", "data:image/png;base64,AAAA")], { h1: { text: "<p>x</p>" } });
    const out = reuseUnchangedPayloads(prev, doc());

    expect(out.assets).toBeUndefined();
    expect(out.htmlSources).toBeUndefined();
  });
});
