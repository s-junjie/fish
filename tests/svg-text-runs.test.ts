import { describe, it, expect } from "vitest";
import { textRunsOf } from "../src/plugins/_shared/html-import/html-svg";

/**
 * An inline `<text>` is one string with styled runs inside it, and the DSL
 * paints the spans whenever they are present. Building them from the styled
 * chunks alone therefore did not merely lose the styles — it deleted the words:
 * `<text>Hello <tspan fill="red">world</tspan></text>` arrived as the single
 * word "world", with "red" applied to it. The line break between rows was
 * dropped the same way, so everything after the first line came in one line
 * earlier than it should.
 */

const chunk = (text: string, style?: Record<string, unknown>) => ({ text, el: null, style: style as never });

describe("an inline svg text's runs", () => {
  it("keeps the unstyled text around a highlighted run", () => {
    const { content, spans } = textRunsOf(
      [{ text: "Hello world", chunks: [chunk("Hello "), chunk("world", { color: "#ff0000" })] }],
      1
    );
    expect(content).toBe("Hello world");
    expect(spans).toEqual([{ text: "Hello " }, { text: "world", style: { color: "#ff0000" } }]);
    expect(spans?.map((s) => s.text).join("")).toBe(content);
  });

  it("carries the break between rows into the spans", () => {
    const { content, spans } = textRunsOf(
      [
        { text: "first", chunks: [chunk("first")] },
        { text: "second", chunks: [chunk("second", { fontWeight: 700 })] }
      ],
      1
    );
    expect(content).toBe("first\nsecond");
    expect(spans?.map((s) => s.text).join("")).toBe(content);
    // The break closes the line it ends, so it rides on that line's last run.
    expect(spans?.[0]).toEqual({ text: "first\n" });
    expect(spans?.[1]).toEqual({ text: "second", style: { fontWeight: 700 } });
  });

  it("says nothing at all when every run wears the element's own style", () => {
    const { content, spans } = textRunsOf([{ text: "plain", chunks: [chunk("pl"), chunk("ain")] }], 1);
    expect(content).toBe("plain");
    expect(spans).toBeUndefined();
  });

  it("scales the run sizes from user space to viewport px", () => {
    const { spans } = textRunsOf([{ text: "ab", chunks: [chunk("a"), chunk("b", { fontSize: 16, letterSpacing: 1 })] }], 2);
    expect(spans?.[1].style).toMatchObject({ fontSize: 32 });
  });
});
