import { describe, expect, it } from "vitest";
import { DesignElement, HtmlEmbedElement } from "../src/core/dsl/types";
import { subtreeHasTilt3d, subtreeReadsZoom } from "../src/ui/canvas/zoom-lod";

const ctx = { selectedIds: new Set<string>(), frameTitles: true };

const embed = (id: string, extra: Partial<HtmlEmbedElement> = {}): HtmlEmbedElement => ({
  id,
  type: "html",
  x: 0,
  y: 0,
  width: 600,
  height: 400,
  srcdoc: "fish-html:h1",
  ...extra
});

const slide = (children: DesignElement[]): DesignElement => ({
  id: "frame_1",
  type: "frame",
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  children
});

describe("what a zoom change has to re-render", () => {
  it("leaves a slide holding only resting badges alone", () => {
    expect(subtreeReadsZoom(slide([embed("a")]), ctx)).toBe(false);
  });

  it("follows an embed whose poster is sampled at the new scale", () => {
    expect(subtreeReadsZoom(slide([embed("a", { posterAssetId: "img" })]), ctx)).toBe(true);
  });

  it("follows a live frame, a selected embed, and presentation mode", () => {
    expect(subtreeReadsZoom(embed("a", { alwaysLive: true }), ctx)).toBe(true);
    expect(subtreeReadsZoom(embed("a"), { ...ctx, selectedIds: new Set(["a"]) })).toBe(true);
    expect(subtreeReadsZoom(embed("a"), { ...ctx, frameTitles: false })).toBe(true);
  });

  it("follows a subtree that paints a perspective tilt anywhere inside it", () => {
    const card: DesignElement = { id: "r1", type: "rect", x: 0, y: 0, width: 100, height: 100, rotateY: 75 };
    expect(subtreeHasTilt3d(card)).toBe(true);
    expect(subtreeReadsZoom(slide([{ ...card, id: "wrap" }]), ctx)).toBe(true);
    expect(subtreeHasTilt3d(slide([{ ...card, id: "flat", rotateY: 0 }]))).toBe(false);
  });
});
