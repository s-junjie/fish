import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { ColorToken, NumberToken } from "../src/core/dsl/types";
import {
  codePropTokenRef,
  findBoundCodeToken,
  parseCodeTokenRef,
  resolveCodeProps,
  resolveDocCodeTokens
} from "../src/core/code/tokens-bridge";

describe("code component prop token binding", () => {
  const colorTok: ColorToken = {
    id: "tok_brand",
    name: "Brand / Accent",
    type: "color",
    value: "#E8A33D",
    modes: { dark: "#FF9F0A", light: "#B86E00" }
  };
  const numberTok: NumberToken = {
    id: "tok_radius",
    name: "Radius / Card",
    type: "number",
    category: "radius",
    value: 16,
    modes: { compact: 8, spacious: 24 }
  };

  it("formats and parses $slug and var(--fish-token-slug) references", () => {
    expect(codePropTokenRef("Brand / Accent")).toBe("$brand-accent");
    expect(parseCodeTokenRef("$brand-accent")).toBe("brand-accent");
    expect(parseCodeTokenRef("var(--fish-token-brand-accent)")).toBe("brand-accent");
    expect(parseCodeTokenRef("var(--brand-accent, #000)")).toBe("brand-accent");
    expect(parseCodeTokenRef("#FF9F0A")).toBeNull();
    expect(parseCodeTokenRef(16)).toBeNull();
  });

  it("resolves bound color and number tokens for active theme and number mode", () => {
    const doc = {
      ...createEmptyDocument(),
      activeTheme: "dark",
      activeNumberMode: "spacious",
      tokens: [colorTok, numberTok]
    };

    const boundColor = findBoundCodeToken(doc, codePropTokenRef(colorTok.name), "color");
    expect(boundColor?.token.id).toBe("tok_brand");
    expect(boundColor?.value).toBe("#FF9F0A");

    const boundNumber = findBoundCodeToken(doc, codePropTokenRef(numberTok.name), "number");
    expect(boundNumber?.token.id).toBe("tok_radius");
    expect(boundNumber?.value).toBe(24);

    const lightDoc = { ...doc, activeTheme: "light", activeNumberMode: "compact" };
    expect(findBoundCodeToken(lightDoc, "$brand-accent", "color")?.value).toBe("#B86E00");
    expect(findBoundCodeToken(lightDoc, "var(--fish-token-radius-card)", "number")?.value).toBe(8);

    const resolvedTokens = resolveDocCodeTokens(lightDoc);
    const props = resolveCodeProps(
      {
        props: [
          { name: "accent", label: "Accent", kind: "color", default: "#000000" },
          { name: "radius", label: "Radius", kind: "number", default: 12 }
        ]
      },
      { accent: "$brand-accent", radius: "$radius-card" },
      resolvedTokens.tokens
    );
    expect(props).toEqual({ accent: "#B86E00", radius: 8 });
  });
});
