import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The layout mode is `grid`; the buzzword it gets called outside this repo is
 * not ours to use, so it must not creep back into authored content or the skill
 * documentation.
 */
const GUARDED = [
  "src/core/data-bridge.ts",
  "index.html",
  "AGENTS.md",
  "src/plugins/_shared/agent-core/dsl.md",
  "packages/fish-mcp-bridge/SKILL.md"
];

describe("naming", () => {
  it("calls a grid a grid", () => {
    const offenders = GUARDED.filter((rel) => {
      const file = path.resolve(__dirname, "..", rel);
      return fs.existsSync(file) && /bento/i.test(fs.readFileSync(file, "utf-8"));
    });
    expect(offenders).toEqual([]);
  });
});
