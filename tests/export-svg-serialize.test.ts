import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { updateActivePageElements } from "../src/core/dsl/document-ops";
import type { DesignDocument, DesignElement, FrameElement, RectElement, TextElement } from "../src/core/dsl/types";
import { serializeDocumentToSvgString, serializeElementToSvgString } from "../src/core/export-svg-serialize";
import { exportCanvasAsSvgString } from "../src/core/export";
import { buildThumbnailSvg } from "../src/ui/thumbnail-svg";

function makeDoc(children: DesignElement[], extra: Partial<DesignDocument> = {}): DesignDocument {
  return {
    ...updateActivePageElements(createEmptyDocument(), children),
    ...extra
  };
}

describe("export-svg-serialize (pure-string RenderScene -> SVG)", () => {
  it("serializes solid fills, gradients, strokes, effects, clips, links, and @font-face without DOM", () => {
    const card: FrameElement = {
      id: "card",
      type: "frame",
      x: 20,
      y: 30,
      width: 240,
      height: 140,
      overflow: "hidden",
      borderRadius: 12,
      fills: [{ type: "linear-gradient", from: "#112233", to: "#445566", angle: 90 }],
      strokes: [{ color: "#ffffff", width: 2, align: "inside" }],
      effects: [{ type: "drop-shadow", color: "rgba(0,0,0,0.3)", offset: { x: 0, y: 4 }, blur: 10 }],
      interactions: [{ trigger: "click", action: "url", url: "https://example.com" }],
      children: [
        {
          id: "title",
          type: "text",
          x: 16,
          y: 16,
          width: 200,
          height: 32,
          content: "Hello <SVG>",
          style: { fontFamily: "Inter", fontSize: 20, color: "#ffffff" }
        } as TextElement
      ]
    };

    const doc = makeDoc([card], {
      fonts: [{ family: "CustomFont", src: "data:font/woff2;base64,AA==", weight: 700 }]
    });

    const svg = serializeDocumentToSvgString(doc, { scale: 2 });
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain("<linearGradient");
    expect(svg).toContain("#112233");
    expect(svg).toContain("#445566");
    expect(svg).toContain("<feDropShadow");
    expect(svg).toContain("<clipPath");
    expect(svg).toContain('href="https://example.com"');
    expect(svg).toContain("Hello &lt;SVG&gt;");
    expect(svg).toContain("@font-face");
    expect(svg).toContain("CustomFont");
  });

  it("serializes on-path text with <textPath> and guide <path> in <defs>", () => {
    const guide: RectElement = { id: "g1", type: "rect", x: 0, y: 0, width: 200, height: 100 };
    const textOnPath: TextElement = {
      id: "tp1",
      type: "text",
      x: 0,
      y: 0,
      width: 200,
      height: 40,
      content: "Curved",
      style: { fontFamily: "Inter", fontSize: 18, color: "#000000" },
      onPath: { pathId: "g1", startOffset: 25 }
    };
    const doc = makeDoc([guide, textOnPath]);
    const svg = serializeDocumentToSvgString(doc);
    expect(svg).toContain("<textPath");
    expect(svg).toContain('startOffset="25%"');
    expect(svg).toContain("Curved");
  });

  it("exports SVG strings via exportCanvasAsSvgString without requiring a DOM container", async () => {
    const rect: RectElement = {
      id: "r1",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      fills: [{ type: "solid", color: "#ff5500" }]
    };
    const doc = makeDoc([rect]);
    const svg = await exportCanvasAsSvgString(doc, null);
    expect(svg).toContain('data-element-id="r1"');
    expect(svg).toContain('fill="#ff5500"');
  });

  it("builds cover thumbnails synchronously via serializeElementToSvgString without Preact render", () => {
    const frame: FrameElement = {
      id: "cover",
      type: "frame",
      x: 50,
      y: 60,
      width: 320,
      height: 180,
      isThumbnail: true,
      fills: [{ type: "solid", color: "#222222" }],
      children: []
    };
    const doc = makeDoc([frame]);
    const direct = serializeElementToSvgString(doc, frame);
    expect(direct.width).toBe(320);
    expect(direct.height).toBe(180);
    expect(direct.svg).toContain('viewBox="0 0 320 180"');

    const thumb = buildThumbnailSvg(doc);
    expect(thumb).not.toBeNull();
    expect(thumb!.svg).toContain("#222222");
    expect(thumb!.width).toBe(320);
    expect(thumb!.height).toBe(180);
  });
});
