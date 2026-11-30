import { describe, it, expect } from "vitest";
import { resolveTextSizing } from "../src/core/layout/text-sizing";
import type { TextElement } from "../src/core/dsl/types";

/**
 * `resolveTextSizing` is the only writer of a text's derived axes on the free
 * canvas — the auto-layout passes never see a text sitting directly on a page —
 * and it used to ignore `min*`/`max*` twice over: `maxWidth` was not a wrap
 * boundary, and the measured box was written back unclamped after the passes
 * that do clamp had already run.
 */
const text = (over: Partial<TextElement> = {}): TextElement =>
  ({
    id: "t",
    type: "text",
    name: "Text",
    x: 0,
    y: 0,
    width: 500,
    height: 20,
    content: "word ".repeat(20).trim(),
    sizing: { width: "fit-content", height: "fit-content" },
    style: { fontFamily: "Inter", fontSize: 16, color: "#000000" },
    ...over
  }) as TextElement;

describe("resolveTextSizing bounds", () => {
  it("wraps a hug at its own maxWidth instead of measuring against infinity", () => {
    const bounded = resolveTextSizing(
      text({ sizing: { width: "fit-content", height: "fit-content", maxWidth: 240 } }),
      null
    );
    expect(bounded.width).toBeLessThanOrEqual(240);
    expect(bounded.width).toBe(240);
    expect(bounded.height).toBeGreaterThan(22);
  });

  it("clamps a derived height to maxHeight and up to minHeight", () => {
    const capped = resolveTextSizing(
      text({ sizing: { width: "fit-content", height: "fit-content", maxWidth: 100, maxHeight: 30 } }),
      null
    );
    expect(capped.height).toBe(30);

    const floored = resolveTextSizing(
      text({ content: "Hi", sizing: { width: "fit-content", height: "fit-content", minHeight: 80 } }),
      null
    );
    expect(floored.height).toBe(80);
  });

  it("honours minWidth on a hug", () => {
    const floored = resolveTextSizing(
      text({ content: "Hi", sizing: { width: "max-content", minWidth: 120 } }),
      null
    );
    expect(floored.width).toBe(120);
  });
});
