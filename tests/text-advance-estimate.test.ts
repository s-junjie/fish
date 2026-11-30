import { describe, it, expect } from "vitest";
import { estimatedAdvances, estimatedTextWidth } from "../src/core/geometry/text-advance";
import {
  clearTextMeasureCache,
  measureText,
  type TextMeasureSpec
} from "../src/core/geometry/text-measure";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { validateDocument } from "../src/core/validate";
import type { DesignDocument } from "../src/core/dsl/types";

/**
 * The estimate every Node caller sees.
 *
 * `core/` measures text through the DOM when there is one, and through an
 * analytic fallback when there is not — which is the path `fish check`, the CLI
 * and every static report take. That fallback charged 0.6em for every glyph, and
 * an ideograph is exactly 1em: a Chinese paragraph measured at 60% of its width,
 * wrapped into 60% of its lines and passed a box it visibly overflowed.
 */

const SPEC: TextMeasureSpec = {
  fontFamily: "Inter",
  fontSize: 16,
  fontWeight: 400,
  lineHeight: 20,
  letterSpacing: 0
};

const doc = (elements: unknown[]): DesignDocument =>
  normalizeDesignDocument({ version: "0.1", canvas: { width: 1200, height: 800 }, elements })
    .document as DesignDocument;

describe("the analytic advance", () => {
  it("charges an ideograph a full em and a Latin glyph 0.6", () => {
    expect(estimatedTextWidth("中文", 16)).toBe(32);
    expect(estimatedTextWidth("ab", 16)).toBeCloseTo(19.2, 5);
    expect(estimatedTextWidth("中a", 16)).toBeCloseTo(25.6, 5);
  });

  it("counts fullwidth punctuation and astral Han as one character each", () => {
    // The fullwidth comma is 1em like the ideograph beside it.
    expect(estimatedTextWidth("，", 16)).toBe(16);
    // An extension-block ideograph is TWO UTF-16 units and still 1em.
    expect(estimatedTextWidth(String.fromCodePoint(0x20000), 16)).toBe(16);
  });

  it("applies letter spacing per character, not to the run", () => {
    expect(estimatedTextWidth("中文", 16, 2)).toBe(36);
    expect(estimatedTextWidth("", 16, 2)).toBe(0);
  });

  it("gives each code unit a pen, so astral text keeps its length", () => {
    const { xs, width } = estimatedAdvances(String.fromCodePoint(0x20000) + "a", 16, 0);
    expect(xs).toEqual([0, 0, 16]);
    expect(width).toBeCloseTo(25.6, 5);
  });
});

describe("the fallback measurement", () => {
  it("wraps Chinese where the 0.6em estimate said one line", () => {
    clearTextMeasureCache();
    // Four ideographs are 64px. In a 40px box that is two lines; at 0.6em they
    // were 38.4px and fitted, which is how the overflow went unreported.
    const metrics = measureText("中文中文", SPEC, 40);
    expect(metrics.lines).toBe(2);
    expect(metrics.width).toBe(40);
    expect(metrics.height).toBe(40);
  });

  it("still fits the same number of Latin characters", () => {
    clearTextMeasureCache();
    expect(measureText("abcd", SPEC, 40).lines).toBe(1);
  });
});

describe("the text-height check", () => {
  const box = (content: string) => ({
    id: "t",
    type: "text",
    width: 100,
    height: 24,
    content,
    style: { fontSize: 16 }
  });
  const heightWarnings = (content: string) =>
    validateDocument(doc([box(content)])).filter((d) => d.message.includes("exceeds element height"));

  it("reports a Chinese paragraph the box cannot hold", () => {
    // 8 ideographs are 128px, so two lines of 22.08px in a 24px box.
    expect(heightWarnings("中文中文中文中文")).toHaveLength(1);
  });

  it("leaves the Latin line that does fit alone", () => {
    // 8 Latin glyphs are 76.8px: one line, one box.
    expect(heightWarnings("abcdefgh")).toHaveLength(0);
  });
});
