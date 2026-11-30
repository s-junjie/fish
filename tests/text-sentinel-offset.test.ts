import { describe, it, expect } from "vitest";
import {
  dropOwnSentinel,
  stripTrailingSentinel,
  TRAILING_SENTINEL
} from "../src/ui/canvas/text-dom-selection";

/**
 * The editor appends one sentinel so a trailing newline keeps a caret; it never
 * owns a zero-width space inside the text. Stripping every one of them read an
 * offset one short of where the caret sat, and the write back placed it a
 * character early — on every IME commit, the caret stopped following the text.
 */

const S = TRAILING_SENTINEL;

describe("stripTrailingSentinel", () => {
  it("drops the one the editor appended", () => {
    expect(stripTrailingSentinel(`a\n${S}`)).toBe("a\n");
  });

  it("leaves a zero-width space inside the text alone", () => {
    expect(stripTrailingSentinel(`提供很多${S}参考设计`)).toBe(`提供很多${S}参考设计`);
  });

  it("counts the whole text when the caret is after an interior zero-width space", () => {
    const raw = `很多${S}参考`;
    expect(stripTrailingSentinel(raw).length).toBe(raw.length);
  });
});

describe("dropOwnSentinel", () => {
  it("drops a sentinel still standing where the draft ended", () => {
    expect(dropOwnSentinel(`a\n${S}`, "a\n")).toBe("a\n");
  });

  it("keeps typing past an empty last line from baking one into the model", () => {
    expect(dropOwnSentinel(`a\n${S}字`, "a\n")).toBe("a\n字");
  });

  it("falls back to the trailing rule once an edit moved the sentinel", () => {
    expect(dropOwnSentinel(`aX\n${S}`, "a\n")).toBe("aX\n");
  });

  it("leaves a draft that no longer ends in a newline alone", () => {
    expect(dropOwnSentinel(`很多${S}参考`, `很多${S}参考`)).toBe(`很多${S}参考`);
  });
});
