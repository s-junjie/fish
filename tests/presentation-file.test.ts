import { describe, expect, it } from "vitest";
import { serializeSelf, createEmptyDocument } from "../src/core/data-bridge";
import {
  isFilePolicy,
  POLICY_META_NAME,
  PRESENTATION_POLICY,
  READ_ONLY_POLICY,
  stampFilePolicy
} from "../src/core/persistence/file-policy";
import { presentationCopyName } from "../src/core/persistence/writeback";

const SHELL = `<!DOCTYPE html><html><head><title>Shipped</title></head><body><div id="app"></div></body></html>`;
const FLAG = `<meta name="${POLICY_META_NAME}" content="${PRESENTATION_POLICY}">`;

describe("the presentation policy, as a stamp", () => {
  it("writes the flag a shell reads before it renders", () => {
    const html = stampFilePolicy(SHELL, PRESENTATION_POLICY);
    expect(html).toContain(FLAG);
    expect(html.indexOf(FLAG)).toBeLessThan(html.indexOf("</head>"));
  });

  it("replaces a read-only stamp instead of stacking two answers", () => {
    const html = stampFilePolicy(stampFilePolicy(SHELL, READ_ONLY_POLICY), PRESENTATION_POLICY);
    expect(html.match(/fish:policy/g)).toHaveLength(1);
    expect(html).toContain(FLAG);
  });

  it("is idempotent", () => {
    const once = stampFilePolicy(SHELL, PRESENTATION_POLICY);
    expect(stampFilePolicy(once, PRESENTATION_POLICY)).toBe(once);
  });

  it("only recognizes the policies the reader can act on", () => {
    expect(isFilePolicy(PRESENTATION_POLICY)).toBe(true);
    expect(isFilePolicy(READ_ONLY_POLICY)).toBe(true);
    expect(isFilePolicy("editable")).toBe(false);
    expect(isFilePolicy(null)).toBe(false);
  });
});

describe("a presentation file, as a save writes it", () => {
  it("carries the flag and nothing else claiming a policy", () => {
    const html = serializeSelf(createEmptyDocument(), SHELL, { policy: PRESENTATION_POLICY });
    expect(html).toContain(FLAG);
    expect(html.match(/fish:policy/g)).toHaveLength(1);
  });

  it("names the copy after the deck, not after the working file", () => {
    expect(presentationCopyName("deck.fish.html")).toBe("deck-presentation.fish.html");
    expect(presentationCopyName("Deck.html")).toBe("Deck-presentation.fish.html");
    expect(presentationCopyName("design")).toBe("design-presentation.fish.html");
  });
});
