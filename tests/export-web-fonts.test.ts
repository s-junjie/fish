import { describe, expect, it } from "vitest";
import { webFontImports } from "../src/core/export-defs";
import type { DesignDocument, DesignElement, FontSpec } from "../src/core/dsl/types";

const doc = (elements: DesignElement[], fonts?: FontSpec[]): DesignDocument =>
  ({
    version: "0.1",
    name: "Web fonts",
    canvas: { width: 375, height: 400 },
    pages: [{ id: "page_1", name: "Page 1", canvas: { width: 375, height: 400 }, children: elements }],
    activePageId: "page_1",
    ...(fonts ? { fonts } : {})
  }) as unknown as DesignDocument;

const text = (family: string, weight?: number, spans?: unknown[]): DesignElement =>
  ({
    id: `t_${family}_${weight ?? "n"}`,
    name: family,
    type: "text",
    x: 0,
    y: 0,
    width: 200,
    height: 24,
    content: "Hello",
    style: { fontFamily: family, fontSize: 16, ...(weight ? { fontWeight: weight } : {}) },
    ...(spans ? { spans } : {})
  }) as unknown as DesignElement;

describe("webFontImports", () => {
  it("names the stylesheet a catalogue family needs, so an exported svg still finds it", () => {
    const imports = webFontImports(doc([text("Poppins")]));
    expect(imports).toHaveLength(1);
    expect(imports[0]).toContain("family=Poppins");
    expect(imports[0]).toContain("wght@400");
  });

  it("collects every weight the document asks for, once per family", () => {
    const imports = webFontImports(doc([text("Poppins", 400), text("Poppins", 700)]));
    expect(imports).toHaveLength(1);
    expect(imports[0]).toContain("wght@400;700");
  });

  it("says nothing about a family the machine supplies or the file carries", () => {
    expect(webFontImports(doc([text("Helvetica Neue")]))).toEqual([]);
    expect(
      webFontImports(doc([text("Poppins")], [{ family: "Poppins", src: "data:font/woff2;base64,AA" }]))
    ).toEqual([]);
  });

  it("counts a span's family, which paints without touching the layer style", () => {
    const imports = webFontImports(
      doc([text("Helvetica Neue", undefined, [{ text: "run", style: { fontFamily: "Poppins" } }])])
    );
    expect(imports).toHaveLength(1);
    expect(imports[0]).toContain("Poppins");
  });
});
