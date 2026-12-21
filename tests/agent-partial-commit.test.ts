import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { sandboxApplyDslBlocks, sandboxApplyOps } from "../src/plugins/agent/engine/sandbox-commit";

describe("Phase 2 block-level partial commit (Flat DSL)", () => {
  it("commits 9 valid blocks, pins error to block #7, and skips dependent child #8", () => {
    const src = `
      #b1 frame "Block 1" { width: 100px; height: 60px; background: #111111; }
      #b2 frame "Block 2" { width: 100px; height: 60px; background: #222222; }
      #b3 frame "Block 3" { width: 100px; height: 60px; background: #333333; }
      #b4 frame "Block 4" { width: 100px; height: 60px; background: #444444; }
      #b5 frame "Block 5" { width: 100px; height: 60px; background: #555555; }
      #b6 frame "Block 6" { width: 100px; height: 60px; background: #666666; }
      #b7_bad frame "Bad Block" { width: 100px; height: 60px; bogus-prop: 42; }
      #b8_child text "Child of Bad" in #b7_bad { content: "Skip me"; }
      #b9 frame "Block 9" { width: 100px; height: 60px; background: #999999; }
      #b10 frame "Block 10" { width: 100px; height: 60px; background: #AAAAAA; }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const res = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);

    expect(res.ok).toBe(false);
    expect(res.appliedCount).toBe(8);
    expect(res.failedCount).toBe(1);
    expect(res.skippedCount).toBe(1);

    const bad = res.results.find((r) => r.blockId === "b7_bad");
    expect(bad?.ok).toBe(false);
    expect(bad?.skipped).toBeUndefined();
    expect(bad?.error).toContain("bogus-prop");

    const skipped = res.results.find((r) => r.blockId === "b8_child");
    expect(skipped?.ok).toBe(false);
    expect(skipped?.skipped).toBe(true);
    expect(skipped?.reason).toContain("depends on failed #b7_bad");

    expect(res.appliedIds.has("b7_bad")).toBe(false);
    expect(res.appliedIds.has("b8_child")).toBe(false);
    expect(res.appliedIds.has("b1")).toBe(true);
    expect(res.appliedIds.has("b10")).toBe(true);

    const pageIds = getActivePage(res.doc).children.map((e) => e.id);
    expect(pageIds).toEqual(["b1", "b2", "b3", "b4", "b5", "b6", "b9", "b10"]);
  });

  it("keeps sandboxApplyOps strictly atomic", () => {
    const doc = createEmptyDocument();
    const res = sandboxApplyOps(doc, [
      { op: "insert", element: { id: "ok_1", type: "rect", width: 40, height: 40 } },
      { op: "insert", element: { id: "bad_2", type: "rect", width: 40, height: 40, bogus: true } }
    ]);
    expect(res.ok).toBe(false);
    expect(getActivePage(res.doc).children).toHaveLength(0);
  });
});
