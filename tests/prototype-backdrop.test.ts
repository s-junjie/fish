import { describe, it, expect } from "vitest";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { updatePageCanvas } from "../src/core/dsl/document-ops";
import { CanvasSpec, DesignDocument } from "../src/core/dsl/types";
import { presentationBackdrop } from "../src/core/presentation/backdrop";

const canvasOf = (raw: Record<string, unknown>): DesignDocument =>
  normalizeDesignDocument({
    version: "0.1",
    name: "Backdrop",
    canvas: { width: 1080, height: 1080, background: { type: "solid", color: "#FFFFFF" }, ...raw },
    pages: [{ id: "page_1", children: [] }]
  }).document;

describe("the prototype backdrop", () => {
  it("reads the stage colour off the page", () => {
    const doc = canvasOf({ presentBackdrop: { type: "solid", color: "#123456" } });
    expect(doc.pages[0].presentBackdrop).toEqual({ type: "solid", color: "#123456" });
  });

  it("lets a page answer for itself, in both directions", () => {
    const doc = normalizeDesignDocument({
      version: "0.1",
      name: "Backdrop",
      canvas: {
        background: { type: "solid", color: "#FFFFFF" },
        presentBackdrop: { type: "solid", color: "#123456" },
        presentBackground: true
      },
      pages: [
        { id: "page_1", children: [] },
        {
          id: "page_2",
          canvas: { presentBackdrop: { type: "solid", color: "#000000" }, presentBackground: false },
          children: []
        }
      ]
    }).document;
    expect(doc.pages[0].presentBackground).toBe(true);
    expect(doc.pages[1].presentBackdrop).toEqual({ type: "solid", color: "#000000" });
    expect(doc.pages[1].presentBackground).toBe(false);
  });

  it("paints the canvas colour when bound, and the backdrop when not", () => {
    const canvas: CanvasSpec = {
      background: { type: "solid", color: "#F5F5F5" },
      presentBackdrop: { type: "solid", color: "#101820" },
      unit: "px"
    };
    expect(presentationBackdrop(canvas)).toBe("#101820");
    expect(presentationBackdrop({ ...canvas, presentBackground: true })).toBe("#F5F5F5");
  });

  it("asks for paper only when nothing has been chosen", () => {
    expect(presentationBackdrop({ background: { type: "solid", color: "#FFFFFF" }, unit: "px" })).toBeNull();
    expect(presentationBackdrop(undefined)).toBeNull();
  });

  it("survives the page write the inspector's section performs", () => {
    const doc = canvasOf({});
    const next = updatePageCanvas(doc, "page_1", {
      presentBackdrop: { type: "solid", color: "#123456" },
      presentBackground: false
    });
    expect(presentationBackdrop(next.pages[0])).toBe("#123456");
  });
});
