import { describe, it, expect } from "vitest";
import { applyAutoLayout } from "../src/core/compile";
import { firstBaselineOffset } from "../src/core/layout/baseline";
import { readFlatAutoLayout } from "../src/core/dsl/normalize/flat-layout";
import type { NormalizationRepair } from "../src/core/dsl/normalize/shared";
import type { DesignElement, FrameElement, RectElement, TextElement } from "../src/core/dsl/types";

/**
 * `align-items: "baseline"` is one arithmetic promise: the items' first baselines
 * land on one line, and the line grows to hold the tallest ascent plus the
 * deepest descent. Everything else about it — which item moved, how much — is
 * downstream of that.
 */

const bare = (size: number, extra: Record<string, unknown> = {}): TextElement =>
  ({
    id: `t${size}`,
    type: "text",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    content: "Hg",
    style: { fontFamily: "Inter", fontSize: size, color: "#000000" },
    sizing: { width: "fit-content", height: "fit-content" },
    ...extra
  }) as TextElement;

const rect = (id: string, w: number, h: number): RectElement =>
  ({ id, type: "rect", x: 0, y: 0, width: w, height: h }) as RectElement;

const frame = (children: DesignElement[], extra: Record<string, unknown> = {}): FrameElement =>
  ({
    id: "f",
    type: "frame",
    x: 0,
    y: 0,
    width: 400,
    height: 200,
    display: "flex",
    "flex-direction": "row",
    gap: 8,
    children,
    ...extra
  }) as FrameElement;

const laid = (f: FrameElement): DesignElement[] => applyAutoLayout(f).children ?? [];

const baselineOf = (el: DesignElement): number =>
  el.y + firstBaselineOffset(el, { width: el.width, height: el.height });

describe("flex baseline alignment", () => {
  it("puts two different font sizes on one baseline", () => {
    const kids = laid(frame([bare(12), bare(32)], { "align-items": "baseline" }));
    const [small, big] = kids;
    expect(Math.abs(baselineOf(small) - baselineOf(big))).toBeLessThan(0.01);
  });

  it("moves the smaller item down instead of lining the tops up", () => {
    const kids = laid(frame([bare(12), bare(32)], { "align-items": "baseline" }));
    const [small, big] = kids;
    expect(big.y).toBe(0);
    expect(small.y).toBeGreaterThan(2);
  });

  it("gives a box with no text its bottom edge as the baseline", () => {
    const kids = laid(frame([bare(24), rect("swatch", 20, 30)], { "align-items": "baseline" }));
    const [text, swatch] = kids;
    expect(Math.abs(baselineOf(text) - (swatch.y + swatch.height))).toBeLessThan(0.01);
  });

  it("grows a hugging line to ascent plus descent", () => {
    const kids = [bare(12), bare(32)];
    const f = applyAutoLayout(frame(kids, { "align-items": "baseline", sizing: { width: "fit-content", height: "fit-content" } }));
    const laidKids = f.children ?? [];
    const maxAscent = Math.max(...laidKids.map((k) => firstBaselineOffset(k, { width: k.width, height: k.height })));
    const maxDescent = Math.max(...laidKids.map((k) => k.height - firstBaselineOffset(k, { width: k.width, height: k.height })));
    expect(Math.abs(f.height - (maxAscent + maxDescent))).toBeLessThan(0.02);
  });

  it("is not `start`: tops line up and baselines do not", () => {
    const kids = laid(frame([bare(12), bare(32)], { "align-items": "start" }));
    const [small, big] = kids;
    expect(small.y).toBe(0);
    expect(big.y).toBe(0);
    expect(Math.abs(baselineOf(small) - baselineOf(big))).toBeGreaterThan(2);
  });

  it("lets one child opt out with align-self and leaves the other on the line", () => {
    const kids = laid(
      frame([bare(12), bare(32, { "align-self": "start" })], { "align-items": "baseline" })
    );
    const [small, big] = kids;
    expect(big.y).toBe(0);
    expect(small.y).toBe(0);
    expect(Math.abs(baselineOf(small) - baselineOf(big))).toBeGreaterThan(2);
  });

  it("does not stretch the baseline group", () => {
    const kids = laid(frame([bare(12), bare(32)], { "align-items": "baseline" }));
    expect(kids.every((k) => k.height < 60)).toBe(true);
  });

  it("survives normalization instead of being dropped as an unknown value", () => {
    const repairs: NormalizationRepair[] = [];
    const layout = readFlatAutoLayout(
      { display: "flex", "align-items": "baseline", "flex-direction": "row" },
      "row",
      repairs
    );
    expect(layout?.align).toBe("baseline");
    expect(repairs).toEqual([]);
  });
});
