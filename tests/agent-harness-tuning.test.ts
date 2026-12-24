import { describe, it, expect } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { OP_DOCS } from "../src/plugins/_shared/agent-core/ops/op-docs";
import { PUBLISHED_OPS } from "../src/plugins/_shared/agent-core/ops/op-registry";
import { AGENT_SYSTEM_PROMPT } from "../src/plugins/agent/engine/prompts";
import { sandboxApplyOps, type SandboxFailure } from "../src/plugins/agent/engine/sandbox-commit";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";

function makeDoc(): DesignDocument {
  const doc = createEmptyDocument();
  doc.pages[0].children = [
    {
      id: "screen",
      type: "frame",
      name: "Screen",
      x: 0,
      y: 0,
      width: 390,
      height: 844,
      children: []
    }
  ];
  doc.activePageId = doc.pages[0].id;
  return doc;
}

function makeExec(doc: DesignDocument): { exec: ToolExecContext; getDoc: () => DesignDocument } {
  let current = doc;
  const host = {
    ui: {
      Button: (() => null) as never,
      SegmentedControl: (() => null) as never,
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef: { current: doc },
    primarySelected: null,
    commitSnapshot: () => {},
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 })
  } as unknown as PluginHostContext;
  const exec: ToolExecContext = {
    host,
    selectedIds: new Set<string>(),
    beforeDoc: doc,
    getDoc: () => current,
    setDoc: (next) => {
      current = next;
    },
    tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
    markDirty: () => {}
  };
  return { exec, getDoc: () => current };
}

describe("agent harness tuning", () => {
  it("resolves op shapes and stops noisy substring matches", () => {
    const repeat = lookupSchema("repeat op");
    expect(repeat.ops?.map((op) => op.name)).toContain("repeat");
    expect(Object.keys(repeat.snippets)).toEqual([]);
    expect(repeat.properties.some((p) => p.key === "opacity")).toBe(false);

    const fill = lookupSchema("path d fill");
    expect(fill.enums.elementTypes).toBeTruthy();
    expect(fill.enums.booleanOps).toBeUndefined();
    expect(fill.enums.blendModes).toBeUndefined();
    expect(Object.keys(fill.enums).length).toBeLessThanOrEqual(3);
    expect(JSON.stringify(fill).length).toBeLessThan(2500);
  });

  it("teaches flat auto-layout keys instead of legacy layout shorthands", () => {
    const layout = lookupSchema("flex auto layout");
    expect(layout.properties.some((p) => p.key === "display")).toBe(true);
    expect(layout.properties.some((p) => p.key === "align-items")).toBe(true);
    expect(layout.snippets.layout).toContain("align-items");
    expect(layout.snippets.layout).not.toMatch(/"align":/);

    const align = lookupSchema("align");
    expect(align.properties[0]?.key).toBe("align-items");
    expect(align.properties.some((p) => p.key === "align")).toBe(false);
  });

  it("documents every published op with a lookup shape", () => {
    for (const op of PUBLISHED_OPS) {
      expect(OP_DOCS[op]?.shape, op).toBeTruthy();
    }
    expect(AGENT_SYSTEM_PROMPT).toContain("edit_canvas");
    expect(AGENT_SYSTEM_PROMPT).not.toContain("apply_ops");
    expect(lookupSchema("repeat").ops?.[0]).toMatchObject({ name: "repeat", shape: expect.stringContaining("repeat") });
    expect(lookupSchema("batch-patch").ops?.[0]?.name).toBe("batch-patch");
    expect(lookupSchema("batch-patch").snippets["batch-patch"]).toContain("#title, #subtitle");
  });

  it("rewrites unambiguous property aliases before apply_ops and reports them", async () => {
    const doc = makeDoc();
    const { exec, getDoc } = makeExec(doc);
    const res = await executeAgentTool(
      "apply_ops",
      {
        ops: [
          {
            op: "insert",
            parentId: "screen",
            element: {
              id: "card",
              type: "frame",
              name: "Card",
              width: 320,
              height: 120,
              display: "flex",
              align: "center",
              justify: "space-between",
              children: [
                { id: "chip", type: "rect", name: "Chip", width: 20, height: 20, fill: ["#FFAA00"] }
              ]
            }
          }
        ]
      },
      exec
    );
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(res.output) as {
      renamed: Array<{ from: string; to: string; elementId?: string }>;
    };
    expect(parsed.renamed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ elementId: "card", from: "align", to: "align-items" }),
        expect.objectContaining({ elementId: "card", from: "justify", to: "justify-content" }),
        expect.objectContaining({ elementId: "chip", from: "fill", to: "fills" })
      ])
    );
    const screen = getDoc().pages[0].children[0] as unknown as {
      children: Array<Record<string, unknown>>;
    };
    const card = screen.children.find((child) => child.id === "card") as Record<string, unknown>;
    expect(card["align-items"]).toBe("center");
    expect(card["justify-content"]).toBe("space-between");
    expect(card.align).toBeUndefined();
    const chip = (card.children as Array<Record<string, unknown>>)[0];
    expect(chip.fills).toBeTruthy();
    expect(chip.fill).toBeUndefined();
  });

  it("reports failed[] with op index, element and suggestion on a lossy rejection", async () => {
    const doc = makeDoc();
    const { exec } = makeExec(doc);
    const res = await executeAgentTool(
      "apply_ops",
      {
        ops: [
          {
            op: "insert",
            parentId: "screen",
            element: {
              id: "panel",
              type: "frame",
              name: "Panel",
              width: 200,
              height: 100,
              justify: "center",
              children: []
            }
          }
        ]
      },
      exec
    );
    expect(res.ok).toBe(false);
    const parsed = JSON.parse(res.output) as {
      ok: boolean;
      rolledBack?: boolean;
      applied?: number;
      sandboxRejected?: boolean;
      hint: string;
      failed: SandboxFailure[];
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.sandboxRejected).toBe(true);
    expect(parsed.rolledBack).toBe(true);
    expect(parsed.applied).toBe(0);
    expect(parsed.failed[0]).toMatchObject({
      opIndex: 0,
      op: "insert",
      elementId: "panel",
      property: "justify",
      suggestion: "justify-content"
    });
    expect(parsed.hint).toContain('use "justify-content" instead of "justify"');
  });

  it("reports op failures with op index and element id", async () => {
    const doc = makeDoc();
    const { exec } = makeExec(doc);
    const res = await executeAgentTool(
      "apply_ops",
      { ops: [{ op: "patch", targetId: "screen", props: { "flex-direction": "column" } }] },
      exec
    );
    expect(res.ok).toBe(false);
    const parsed = JSON.parse(res.output) as { failed: SandboxFailure[]; hint: string };
    expect(parsed.failed[0]).toMatchObject({ opIndex: 0, op: "patch", elementId: "screen" });
    expect(parsed.failed[0].message).toContain("flex-direction");
    expect(parsed.hint).toContain("op[0]");
  });

  it("does not roll back a redundant colour shorthand beside fills", () => {
    const doc = makeDoc();
    const res = sandboxApplyOps(doc, [
      { op: "create-token", name: "accent", value: "#FFAA00" },
      {
        op: "insert",
        parentId: "screen",
        element: {
          id: "pill",
          type: "rect",
          name: "Pill",
          width: 40,
          height: 40,
          fills: ["$accent"],
          color: "$accent"
        }
      }
    ]);
    expect(res.ok).toBe(true);
    const screen = res.doc.pages[0].children[0] as unknown as {
      children?: Array<Record<string, unknown>>;
    };
    const pill = screen.children?.find((child) => child.id === "pill") as unknown as {
      fills?: Array<{ color?: string }>;
    };
    expect(pill.fills?.[0]?.color?.toLowerCase()).toBe("#ffaa00");
  });
});
