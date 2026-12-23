import { describe, it, expect } from "vitest";
import { getActivePage } from "../src/core/dsl/document-ops";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { documentJson } from "../src/core/document-json";
import { normalizeMaskMode } from "../src/core/dsl/normalize/element";
import { MASK_MODES } from "../src/core/dsl/schema-enums";
import { maskChannelVaries } from "../src/core/dsl/paint-stack";
import schema from "../src/core/dsl/fish.schema.json";
import versions from "../src/core/dsl/versions.json";
import type { DesignElement, Paint } from "../src/core/dsl/types";

describe("maskInvert storage and schema", () => {
  it("is a stored property, written as the CSS-shaped mask-invert", () => {
    const { document } = normalizeDesignDocument(
      {
        version: versions.current,
        canvas: { width: 100, height: 100, unit: "px" },
        elements: [
          { id: "m", type: "rect", x: 0, y: 0, width: 10, height: 10, isMask: true, maskMode: "luminance", maskInvert: true }
        ]
      } as never,
      { preserveUnknown: true }
    );
    const el = getActivePage(document).children[0] as DesignElement;

    expect(el.maskInvert).toBe(true);
    const file = JSON.parse(documentJson(document)) as any;
    expect(file.pages[0].children[0]["mask-invert"]).toBe(true);
    expect(file.pages[0].children[0]).not.toHaveProperty("maskInvert");
    expect(normalizeDesignDocument(file).document.pages[0].children).toEqual(document.pages[0].children);
  });

  it("is published in the schema under its written spelling", () => {
    expect(schema.definitions.DesignElement.properties["mask-invert"].type).toBe("boolean");
  });
});

describe("maskMode is only offered where it can change the result", () => {
  const grad = { type: "linear-gradient", stops: [] } as any;
  const img: Paint = { type: "image", assetId: "a1" };

  it("offers nothing for solid fills, whose colour is one value everywhere", () => {
    expect(maskChannelVaries(undefined)).toBe(false);
    expect(maskChannelVaries([])).toBe(false);
    expect(maskChannelVaries([{ type: "solid", color: "#FFFFFF" }])).toBe(false);
    expect(maskChannelVaries([{ type: "solid", color: "#000000" }])).toBe(false);
  });

  it("offers the choice as soon as a gradient or an image joins the stack", () => {
    expect(maskChannelVaries([grad])).toBe(true);
    expect(maskChannelVaries([img])).toBe(true);
    expect(maskChannelVaries([{ type: "solid", color: "#FFFFFF" }, img])).toBe(true);
  });

  it("ignores a hidden layer, which contributes no pixels to the mask", () => {
    expect(maskChannelVaries([{ type: "image", assetId: "a1", enabled: false }])).toBe(false);
  });
});

describe("maskMode is a stored, validated property", () => {
  it("accepts the schema's vocabulary and refuses anything else", () => {
    expect([...MASK_MODES]).toEqual(["alpha", "luminance"]);
    expect(normalizeMaskMode("alpha")).toBe("alpha");
    expect(normalizeMaskMode("LUMINANCE")).toBe("luminance");
    expect(normalizeMaskMode("lumenance")).toBeUndefined();
    expect(normalizeMaskMode(7)).toBeUndefined();
  });

  it("survives a load, which is where a key the engine never reads is lost", () => {
    for (const mode of MASK_MODES) {
      const { document } = normalizeDesignDocument(
        {
          version: versions.current,
          canvas: { width: 100, height: 100, unit: "px" },
          elements: [{ id: "m", type: "rect", x: 0, y: 0, width: 10, height: 10, isMask: true, maskMode: mode }]
        } as never,
        { preserveUnknown: true }
      );
      expect((getActivePage(document).children[0] as DesignElement).maskMode).toBe(mode);
    }
  });

  it("is published in the schema with the mode set the engine accepts", () => {
    expect(schema.definitions.MaskMode.enum).toEqual([...MASK_MODES]);
  });
});
