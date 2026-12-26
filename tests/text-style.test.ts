import { flattenLayout } from "../src/core/dsl/layout-flat";
import { getActivePage } from "../src/core/dsl/document-ops";
import { describe, expect, it } from "vitest";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { relayoutDocumentTree } from "../src/core/compile";
import type { AutoLayout, TextElement } from "../src/core/dsl/types";

const doc = (elements: unknown[]) => ({
  version: "0.1",
  canvas: { width: 1200, height: 800, unit: "px" },
  elements
});

const laid = (elements: unknown[]) =>
  relayoutDocumentTree(getActivePage(normalizeDesignDocument(doc(elements)).document).children);

const styleOf = (elements: unknown[]) =>
  (getActivePage(normalizeDesignDocument(doc(elements)).document).children[0] as TextElement).style;

describe("italic and tabular figures", () => {
  it("keeps italic as its own axis, beside the weight rather than inside it", () => {
    const style = styleOf([
      { id: "t", type: "text", content: "x", style: { fontSize: 14, fontWeight: 700, fontStyle: "italic" } }
    ]);
    expect(style.fontStyle).toBe("italic");
    // Both survive at once: a 700 italic is not a spelling of the weight.
    expect(style.fontWeight).toBe(700);
  });

  it("accepts the kebab-case spelling and drops a value outside the vocabulary", () => {
    expect(
      styleOf([{ id: "t", type: "text", content: "x", style: { fontSize: 14, "font-style": "italic" } }]).fontStyle
    ).toBe("italic");
    expect(
      styleOf([{ id: "t", type: "text", content: "x", style: { fontSize: 14, fontStyle: "oblique" } }]).fontStyle
    ).toBeUndefined();
  });

  it("keeps tabular-nums, and only that value", () => {
    expect(
      styleOf([{ id: "t", type: "text", content: "1", style: { fontSize: 14, fontVariantNumeric: "tabular-nums" } }])
        .fontVariantNumeric
    ).toBe("tabular-nums");
    expect(
      styleOf([{ id: "t", type: "text", content: "1", style: { fontSize: 14, fontVariantNumeric: "lining-nums" } }])
        .fontVariantNumeric
    ).toBeUndefined();
  });
});

describe("text-align justify", () => {
  it("is preserved, and is no longer a synonym for left", () => {
    // It used to normalize to "left" with no repair: an author asking for flush
    // to both edges got a ragged right and nothing said so.
    expect(styleOf([{ id: "t", type: "text", content: "x", style: { fontSize: 14, align: "justify" } }]).align).toBe(
      "justify"
    );
    expect(styleOf([{ id: "t", type: "text", content: "x", style: { fontSize: 14, align: "start" } }]).align).toBe(
      "left"
    );
  });
});

describe("a line-count clamp", () => {
  const card = (style: Record<string, unknown>) => ({
    id: "card",
    type: "frame",
    width: 360,
    ...flattenLayout({ mode: "flex", direction: "column", gap: 16, padding: 24 }),
    children: [{ id: "body", type: "text", content: "A ".repeat(29), style: { fontSize: 14, ...style } }]
  });

  it("is stored with the clamp, and refused without one", () => {
    expect(styleOf([{ id: "t", type: "text", content: "x", style: { fontSize: 14, maxLines: 3 } }]).maxLines).toBe(3);
    expect(
      styleOf([{ id: "t", type: "text", content: "x", style: { fontSize: 14, maxLines: 3, textOverflow: "ellipsis" } }])
        .textOverflow
    ).toBe("ellipsis");
    // No line count, nothing to cut: an `ellipsis` alone would round-trip as a
    // capability in use and change no pixel.
    const lonely = styleOf([
      { id: "t", type: "text", content: "x", style: { fontSize: 14, textOverflow: "ellipsis" } }
    ]);
    expect(lonely.textOverflow).toBeUndefined();
  });

  it("floors the count at one line, because zero would paint nothing", () => {
    expect(
      styleOf([{ id: "t", type: "text", content: "x", style: { fontSize: 14, maxLines: 0 } }]).maxLines
    ).toBeUndefined();
    expect(
      styleOf([{ id: "t", type: "text", content: "x", style: { fontSize: 14, maxLines: 2.7 } }]).maxLines
    ).toBe(2);
  });

  it("is a real height, not a paint-only trick", () => {
    // 58 characters of body copy at 14px wrap onto two lines inside the card's
    // 312 content box, and the card hugs that — the numbers are the point.
    const free = laid([card({})])[0] as any;
    expect(Math.round(free.children[0].width)).toBe(312);
    expect(Math.round(free.children[0].height)).toBe(39);
    expect(Math.round(free.height)).toBe(87);

    // Two lines is exactly what it wraps to, so the clamp has nothing to cut.
    const two = laid([card({ maxLines: 2 })])[0] as any;
    expect(Math.round(two.children[0].height)).toBe(39);

    // One line is a real one-line box: the card hugs 19 + 24 + 24.
    const one = laid([card({ maxLines: 1 })])[0] as any;
    expect(Math.round(one.children[0].height)).toBe(19);
    expect(Math.round(one.height)).toBe(67);
  });

  it("leaves the width axis alone", () => {
    // Deriving the width from "one line, never wrap" measured the text at its
    // intrinsic 487 and overflowed the 312 box holding it.
    const one = laid([card({ maxLines: 1 })])[0] as any;
    expect(Math.round(one.children[0].width)).toBe(312);
  });
});

describe("flex justify space-evenly", () => {
  const row = (justify: AutoLayout["justify"]) =>
    laid([
      {
        id: "row",
        type: "frame",
        width: 300,
        height: 40,
        ...flattenLayout({ mode: "flex", direction: "row", justify }),
        children: [
          { id: "a", type: "rect", width: 20, height: 20 },
          { id: "b", type: "rect", width: 20, height: 20 },
          { id: "c", type: "rect", width: 20, height: 20 }
        ]
      }
    ])[0] as any;

  it("gives three items four equal gaps, ends included", () => {
    // 300 - 60 of item and four 60-gaps: the outer two are FULL gaps, which is
    // what tells it apart from space-around's half gaps at the ends.
    expect(row("space-evenly").children.map((c: any) => Math.round(c.x))).toEqual([60, 140, 220]);
    expect(row("space-around").children.map((c: any) => Math.round(c.x))).toEqual([40, 140, 240]);
    expect(row("space-between").children.map((c: any) => Math.round(c.x))).toEqual([0, 140, 280]);
  });

  it("is accepted without a repair", () => {
    const repairs = normalizeDesignDocument(
      doc([
        {
          id: "row",
          type: "frame",
          width: 300,
          height: 40,
          ...flattenLayout({ mode: "flex", direction: "row", justify: "space-evenly" })
        }
      ])
    ).repairs;
    expect(repairs).toEqual([]);
  });
});
