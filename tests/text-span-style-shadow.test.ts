import { describe, expect, it } from "vitest";
import { validateTextSpanShadows } from "../src/core/validate-text-spans";
import { validateDocument } from "../src/core/validate";
import type { DesignDocument, DesignElement, TextElement, TextStyleDefinition } from "../src/core/dsl/types";

const LEDE: TextStyleDefinition = {
  id: "ts/lede",
  name: "lede",
  styleType: "text",
  style: { fontFamily: "Inter, sans-serif", fontSize: 24, fontWeight: 400, lineHeight: 1.65, letterSpacing: 0 }
};

const text = (props: Partial<TextElement> = {}): TextElement =>
  ({
    id: "text_lede",
    name: "Lede",
    type: "text",
    x: 0,
    y: 0,
    width: 400,
    height: 40,
    content: "90% Figma",
    textStyleId: LEDE.id,
    style: { fontFamily: "Inter, sans-serif", fontSize: 24, fontWeight: 400, lineHeight: 1.65, letterSpacing: 0 },
    ...props
  }) as TextElement;

const doc = (elements: DesignElement[], styles: TextStyleDefinition[] = [LEDE]): DesignDocument =>
  ({
    version: "0.1",
    name: "Spans",
    canvas: { width: 400, height: 200 },
    pages: [{ id: "page_1", name: "Page 1", canvas: { width: 400, height: 200 }, children: elements }],
    activePageId: "page_1",
    styles
  }) as unknown as DesignDocument;

const wholeRun = (style: Record<string, unknown>) => [{ text: "90% Figma", style }];

describe("validateTextSpanShadows", () => {
  it("says nothing about a text with no spans", () => {
    expect(validateTextSpanShadows(doc([text()]))).toEqual([]);
  });

  it("names a whole-content run that repeats the style", () => {
    const italicStyle: TextStyleDefinition = { ...LEDE, style: { ...LEDE.style, fontStyle: "italic" } };
    const findings = validateTextSpanShadows(
      doc([text({ spans: wholeRun({ fontStyle: "italic" }) })], [italicStyle])
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].level).toBe("warning");
    expect(findings[0].elementId).toBe("text_lede");
    expect(findings[0].message).toContain("repeats fontStyle");
    expect(findings[0].message).toContain('"lede"');
  });

  it("names a whole-content run that disagrees with the style", () => {
    const findings = validateTextSpanShadows(doc([text({ spans: wholeRun({ fontStyle: "italic" }) })]));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("carries fontStyle");
  });

  it("lists every owned property the run carries", () => {
    const findings = validateTextSpanShadows(doc([text({ spans: wholeRun({ fontSize: 24, fontWeight: 400 }) })]));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("fontSize, fontWeight");
  });

  it("says nothing when only some runs carry the property", () => {
    const findings = validateTextSpanShadows(
      doc([
        text({
          content: "90% Figma 功能复刻",
          spans: [{ text: "90%", style: { fontStyle: "italic" } }, { text: " Figma 功能复刻", style: {} }]
        })
      ])
    );
    expect(findings).toEqual([]);
  });

  it("says nothing when the run carries only properties a text style does not own", () => {
    const findings = validateTextSpanShadows(doc([text({ spans: wholeRun({ color: "#FF0000" }) })]));
    expect(findings).toEqual([]);
  });

  it("ignores a text that wears no style", () => {
    const findings = validateTextSpanShadows(
      doc([text({ textStyleId: undefined, spans: wholeRun({ fontSize: 24 }) })])
    );
    expect(findings).toEqual([]);
  });

  it("ignores a style id the document does not hold", () => {
    const findings = validateTextSpanShadows(doc([text({ textStyleId: "ts/gone", spans: wholeRun({ fontSize: 24 }) })]));
    expect(findings).toEqual([]);
  });

  it("surfaces through validateDocument", () => {
    const findings = validateDocument(doc([text({ spans: wholeRun({ fontSize: 24 }) })]));
    expect(findings.some((f) => f.elementId === "text_lede" && f.message.includes("fontSize"))).toBe(true);
  });
});
