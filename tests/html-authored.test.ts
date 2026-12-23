import { describe, expect, it } from "vitest";
import { authoredFromAttribute } from "../src/plugins/_shared/html-import/html-authored";

function elementWith(attrs: Record<string, string>) {
  return { getAttribute: (name: string) => (name in attrs ? attrs[name] : null) } as unknown as Element;
}

describe("authoredFromAttribute", () => {
  it("returns a declaration carried by a captured element", () => {
    const el = elementWith({
      "data-fish-authored": JSON.stringify({
        "grid-template-columns": "1fr 2fr",
        "line-height": "1.5",
        color: "var(--brand)"
      })
    });
    expect(authoredFromAttribute(el, "grid-template-columns")).toBe("1fr 2fr");
    expect(authoredFromAttribute(el, "line-height")).toBe("1.5");
    expect(authoredFromAttribute(el, "color")).toBe("var(--brand)");
    expect(authoredFromAttribute(el, "font-size")).toBeUndefined();
  });

  it("ignores absent, malformed, or empty payloads", () => {
    expect(authoredFromAttribute(elementWith({}), "color")).toBeUndefined();
    expect(authoredFromAttribute(elementWith({ "data-fish-authored": "{oops" }), "color")).toBeUndefined();
    expect(authoredFromAttribute(elementWith({ "data-fish-authored": '{"color":"  "}' }), "color")).toBeUndefined();
    expect(authoredFromAttribute(elementWith({ "data-fish-authored": "[1,2]" }), "0")).toBeUndefined();
  });
});
