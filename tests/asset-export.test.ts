import { describe, expect, it } from "vitest";
import {
  assetBytes,
  assetExportExtension,
  assetExportName,
  assetMimeType
} from "../src/core/assets/export-asset";

const png = "data:image/png;base64,iVBORw0KGgo=";

describe("assetMimeType", () => {
  it("reads the media type a data URI names", () => {
    expect(assetMimeType(png)).toBe("image/png");
    expect(assetMimeType("data:video/mp4;base64,AAAA")).toBe("video/mp4");
    expect(assetMimeType("data:image/svg+xml;charset=utf-8,%3Csvg%3E")).toBe("image/svg+xml");
  });

  it("treats a header-less data URI as no media type at all", () => {
    // `data:;base64,…` means text/plain by the grammar, which says nothing about
    // the pixels it carries.
    expect(assetMimeType("data:;base64,AAAA")).toBeNull();
  });

  it("falls back to the path extension for a remote URL, ignoring the query", () => {
    expect(assetMimeType("https://cdn.example.com/a/photo.JPG?token=abc")).toBe("image/jpeg");
    expect(assetMimeType("https://cdn.example.com/a/clip.webm#t=3")).toBe("video/webm");
    expect(assetMimeType("https://cdn.example.com/signed/photo?token=abc")).toBeNull();
  });

  it("answers nothing for an empty uri", () => {
    expect(assetMimeType("")).toBeNull();
  });
});

describe("assetExportName", () => {
  it("appends the extension the bytes are actually in", () => {
    expect(assetExportName({ uri: png, name: "hero" })).toBe("hero.png");
    expect(assetExportName({ uri: "data:image/webp;base64,AA", name: "bake" })).toBe("bake.webp");
    expect(assetExportName({ uri: "data:image/svg+xml,<svg/>", name: "logo" })).toBe("logo.svg");
  });

  it("does not double an extension the name already wears", () => {
    expect(assetExportName({ uri: png, name: "hero.png" })).toBe("hero.png");
    expect(assetExportName({ uri: png, name: "hero.PNG" })).toBe("hero.PNG");
  });

  it("replaces characters a filesystem refuses", () => {
    expect(assetExportName({ uri: png, name: "a/b:c*d?" })).toBe("a-b-c-d-.png");
  });

  it("names an asset with no name at all", () => {
    expect(assetExportName({ uri: png, name: "" })).toBe("asset.png");
  });

  it("falls back to bin when nothing says what the bytes are", () => {
    expect(assetExportExtension({ uri: "https://cdn.example.com/signed/photo?token=a" })).toBe("bin");
    expect(assetExportName({ uri: "", name: "" })).toBe("asset.bin");
  });
});

describe("assetBytes", () => {
  it("returns the document's own bytes, undecoded and re-encoded by nobody", async () => {
    const blob = await assetBytes(png);
    expect(blob.type).toBe("image/png");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("refuses an asset with no uri", async () => {
    await expect(assetBytes("")).rejects.toThrow("empty-uri");
  });
});
