import { describe, it, expect } from "vitest";
import { onPathRunSpans, onPathRunText } from "../src/core/geometry/on-path";
import type { TextElement } from "../src/core/dsl/types";

/**
 * A `<textPath>` takes `<tspan>` children exactly like `<text>`, so the runs of a
 * text on a path can survive — but the string is reversed for an inside guide,
 * and reversing the characters while keeping the runs' order would put every
 * run's style on the wrong glyphs.
 */
const text = (over: Partial<TextElement> = {}): TextElement =>
  ({
    id: "t",
    type: "text",
    name: "Text",
    x: 0,
    y: 0,
    width: 100,
    height: 20,
    content: "ab cd",
    style: { fontFamily: "Inter", fontSize: 16, color: "#000000" },
    spans: [{ text: "ab" }, { text: " cd", style: { color: "#FF0000" } }],
    ...over
  }) as TextElement;

describe("on-path runs", () => {
  it("returns no runs when the text has none", () => {
    expect(onPathRunSpans(text({ spans: undefined }), null)).toBeNull();
    expect(onPathRunSpans(text({ spans: [] }), null)).toBeNull();
  });

  it("keeps the runs in order along the guide", () => {
    const runs = onPathRunSpans(text(), { d: "", reversed: false });
    expect(runs?.map((r) => r.text)).toEqual(["ab", " cd"]);
    expect(runs?.[1].style?.color).toBe("#FF0000");
  });

  it("reverses runs and characters together on a reversed guide", () => {
    const runs = onPathRunSpans(text(), { d: "", reversed: true });
    expect(runs?.map((r) => r.text)).toEqual(["dc ", "ba"]);
    // The red run still covers " cd", now at the start of the reversed string.
    expect(runs?.[0].style?.color).toBe("#FF0000");
    // The reversed string is the same string the plain path draws.
    expect(runs?.map((r) => r.text).join("")).toBe(onPathRunText(text(), { d: "", reversed: true }));
  });
});
