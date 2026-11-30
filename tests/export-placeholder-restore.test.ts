import { afterEach, describe, expect, it } from "vitest";
import { assetMarker, clearSlicedAssets, registerSlicedAssets } from "../src/core/assets/asset-source";
import { PLACEHOLDER_URI } from "../src/core/assets/asset-url";
import { resetRenderUris, restoreSourceUris } from "../src/core/assets/render-uri";
import { inlineExternalImages } from "../src/core/export-images";
import type { DesignDocument } from "../src/core/dsl/types";

class MockSvgElement {
  tagName: string;
  attrs: Record<string, string> = {};
  children: MockSvgElement[] = [];

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }

  getAttribute(k: string): string | null {
    return this.attrs[k] ?? null;
  }

  hasAttribute(k: string): boolean {
    return k in this.attrs;
  }

  removeAttribute(k: string) {
    delete this.attrs[k];
  }

  appendChild(child: MockSvgElement) {
    this.children.push(child);
    return child;
  }

  querySelectorAll(tag: string): MockSvgElement[] {
    const tags = tag.split(",").map((s) => s.trim().toLowerCase());
    const out: MockSvgElement[] = [];
    if (tags.includes(this.tagName.toLowerCase())) out.push(this);
    for (const child of this.children) {
      out.push(...child.querySelectorAll(tag));
    }
    return out;
  }
}

afterEach(() => {
  clearSlicedAssets();
  resetRenderUris();
});

describe("export placeholder restoration", () => {
  it("restores PLACEHOLDER_URI image hrefs from doc.assets and materializes sliced markers", async () => {
    const payloadBytes = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=";
    const marker = assetMarker("img1", "d1");
    registerSlicedAssets(
      new Map([
        [
          "img1#d1",
          {
            file: new Blob([payloadBytes]),
            prefix: "data:image/png;base64,",
            start: 0,
            end: payloadBytes.length
          }
        ]
      ])
    );

    const svg = new MockSvgElement("svg");
    const defs = new MockSvgElement("defs");
    const pat = new MockSvgElement("pattern");
    const img = new MockSvgElement("image");
    img.setAttribute("href", PLACEHOLDER_URI);
    img.setAttribute("data-asset-id", "img1");
    pat.appendChild(img);
    defs.appendChild(pat);
    svg.appendChild(defs);

    const doc = {
      assets: [{ id: "img1", name: "photo.png", uri: marker, width: 100, height: 100 }]
    } as unknown as DesignDocument;

    restoreSourceUris(svg as unknown as ParentNode, doc);
    expect(img.getAttribute("href")).toBe(marker);
    expect(img.hasAttribute("data-asset-id")).toBe(false);

    await inlineExternalImages(svg as unknown as SVGSVGElement, doc);
    expect(img.getAttribute("href")).toBe(`data:image/png;base64,${payloadBytes}`);
  });
});
