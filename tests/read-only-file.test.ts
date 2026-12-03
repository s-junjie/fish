import { describe, expect, it } from "vitest";
import { serializeSelf, createEmptyDocument } from "../src/core/data-bridge";
import { POLICY_META_NAME, READ_ONLY_POLICY, stampFilePolicy } from "../src/core/persistence/file-policy";

const SHELL = `<!DOCTYPE html><html><head><title>Shipped</title></head><body><div id="app"></div></body></html>`;
const FLAG = `<meta name="${POLICY_META_NAME}" content="${READ_ONLY_POLICY}">`;

describe("the read-only policy, as a stamp", () => {
  it("writes one meta into the head", () => {
    const html = stampFilePolicy(SHELL, READ_ONLY_POLICY);
    expect(html).toContain(FLAG);
    expect(html.indexOf(FLAG)).toBeLessThan(html.indexOf("</head>"));
  });

  it("is idempotent — a re-save cannot end up with two answers", () => {
    const once = stampFilePolicy(SHELL, READ_ONLY_POLICY);
    const twice = stampFilePolicy(once, READ_ONLY_POLICY);
    expect(twice).toBe(once);
  });

  it("clears the flag when a save makes it untrue", () => {
    const html = stampFilePolicy(stampFilePolicy(SHELL, READ_ONLY_POLICY), null);
    expect(html).not.toContain(POLICY_META_NAME);
    expect(html).toBe(SHELL);
  });
});

describe("a read-only file, as a save writes it", () => {
  it("carries the flag", () => {
    const html = serializeSelf(createEmptyDocument(), SHELL, { policy: READ_ONLY_POLICY });
    expect(html).toContain(FLAG);
    expect(html.match(/fish:policy/g)).toHaveLength(1);
  });

  it("stays read-only when it is saved again", () => {
    const first = serializeSelf(createEmptyDocument(), SHELL, { policy: READ_ONLY_POLICY });
    const second = serializeSelf(createEmptyDocument(), first, { policy: READ_ONLY_POLICY });
    expect(second.match(/fish:policy/g)).toHaveLength(1);
  });

  it("is what an ordinary save does not produce", () => {
    expect(serializeSelf(createEmptyDocument(), SHELL)).not.toContain(POLICY_META_NAME);
  });
});
