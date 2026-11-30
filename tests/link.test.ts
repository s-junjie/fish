import { describe, it, expect } from "vitest";
import { getActivePage } from "../src/core/dsl/document-ops";
import { INTERACTION_ATTRIBUTE, serializeInteractionsAttr } from "../src/core/dsl/interactions";
import { normalizeLink, sameLink } from "../src/core/dsl/link";
import { interactionListAt } from "../src/core/prototype/session";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import versions from "../src/core/dsl/versions.json";
import type { DesignElement } from "../src/core/dsl/types";

const doc = (element: Record<string, unknown>) =>
  ({
    version: versions.current,
    canvas: { width: 100, height: 100, unit: "px" },
    elements: [{ id: "e", type: "rect", x: 0, y: 0, width: 10, height: 10, ...element }]
  }) as never;

const loadFirst = (element: Record<string, unknown>) => {
  const { document, repairs } = normalizeDesignDocument(doc(element), { preserveUnknown: true });
  return { el: getActivePage(document).children[0] as DesignElement | undefined, repairs };
};

describe("normalizeLink keeps only what is safe to open", () => {
  it("accepts the four schemes a layer may point at", () => {
    expect(normalizeLink("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(normalizeLink("http://example.com")).toBe("http://example.com/");
    expect(normalizeLink("mailto:hi@example.com")).toBe("mailto:hi@example.com");
    expect(normalizeLink("tel:+8613800000000")).toBe("tel:+8613800000000");
  });

  it("reads a bare host as https, because that is what a person types", () => {
    expect(normalizeLink("example.com/pricing")).toBe("https://example.com/pricing");
    expect(normalizeLink("  example.com  ")).toBe("https://example.com/");
  });

  it("refuses a scheme that must never reach window.open", () => {
    // The one refusal that is a security boundary rather than a typo.
    expect(normalizeLink("javascript:alert(1)")).toBeUndefined();
    expect(normalizeLink("data:text/html,<script>1</script>")).toBeUndefined();
    expect(normalizeLink("file:///etc/passwd")).toBeUndefined();
  });

  it("refuses what is not a URL at all", () => {
    expect(normalizeLink("")).toBeUndefined();
    expect(normalizeLink("   ")).toBeUndefined();
    expect(normalizeLink("not a link")).toBeUndefined();
    expect(normalizeLink("#section")).toBeUndefined();
    expect(normalizeLink(42)).toBeUndefined();
    expect(normalizeLink(null)).toBeUndefined();
  });
  it("keeps sameLink honest about two equal frame links", () => {
    expect(sameLink({ frame: "a", transition: "push" as const }, { frame: "a", transition: "push" as const })).toBe(true);
    expect(sameLink({ frame: "a" }, { frame: "b" })).toBe(false);
    expect(sameLink("https://example.com/", "https://example.com/")).toBe(true);
  });
});

describe("the attributes the renderer writes are the ones the click path reads", () => {
  const target = (attrs: Record<string, string>) =>
    ({ closest: () => ({ getAttribute: (name: string) => attrs[name] ?? null }) }) as unknown as EventTarget;

  it("resolves a folded navigate interaction and its transition", () => {
    const raw = serializeInteractionsAttr([
      { trigger: "click", action: "navigate", frame: "f2", transition: "push", direction: "left", durationMs: 400 }
    ]);
    expect(interactionListAt(target({ [INTERACTION_ATTRIBUTE]: raw! }))).toEqual([
      { trigger: "click", action: "navigate", frame: "f2", transition: "push", direction: "left", durationMs: 400 }
    ]);
  });

  it("drops an unknown transition word and keeps the jump", () => {
    const raw = JSON.stringify([{ trigger: "click", action: "navigate", frame: "f2", transition: "warp" }]);
    expect(interactionListAt(target({ [INTERACTION_ATTRIBUTE]: raw }))).toEqual([
      { trigger: "click", action: "navigate", frame: "f2" }
    ]);
  });

  it("refuses unsafe url schemes while normalizing bare hosts", () => {
    expect(
      interactionListAt(target({ [INTERACTION_ATTRIBUTE]: JSON.stringify([{ action: "url", url: "javascript:alert(1)" }]) }))
    ).toBeNull();
    expect(
      interactionListAt(target({ [INTERACTION_ATTRIBUTE]: JSON.stringify([{ action: "url", url: "example.com" }]) }))
    ).toEqual([{ trigger: "click", action: "url", url: "https://example.com/" }]);
  });
});
