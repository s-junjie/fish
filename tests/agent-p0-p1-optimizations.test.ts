import { afterEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import type { ComponentElement, DesignDocument, FrameElement, InstanceElement } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { resolveDeclarativeAssetOps } from "../src/plugins/_shared/agent-core/asset-ops";
import { inspectElement } from "../src/plugins/_shared/agent-core/inspect";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-dsl";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as { __FISH_SHELL_ICON_NODES__?: unknown }).__FISH_SHELL_ICON_NODES__;
});

function makeExec(initial: DesignDocument) {
  let current = initial;
  const host = {
    ui: {
      Button: (() => null) as never,
      SegmentedControl: (() => null) as never,
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef: { current: initial },
    primarySelected: null,
    selectedIds: new Set(),
    commitSnapshot: (d: DesignDocument) => {
      current = d;
    },
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 })
  } as unknown as PluginHostContext;
  const exec: ToolExecContext = {
    host,
    selectedIds: new Set(),
    beforeDoc: initial,
    getDoc: () => current,
    setDoc: (next) => {
      current = next;
    },
    tx: {
      preview: () => {},
      commit: (d) => {
        current = d;
      },
      cancel: () => {}
    },
    markDirty: () => {}
  };
  return { exec, getDoc: () => current };
}

describe("Agent P0/P1 optimizations", () => {
  it("extracts a node in place to a Components page master and atomically swaps siblings", async () => {
    const doc = createEmptyDocument();
    const initialActivePageId = doc.activePageId;
    doc.pages[0].children = [
      {
        id: "sidebar",
        type: "frame",
        name: "Sidebar",
        x: 0,
        y: 0,
        width: 240,
        height: 400,
        display: "flex",
        "flex-direction": "column",
        gap: 8,
        children: [
          { id: "hdr", type: "text", name: "Header", x: 0, y: 0, width: 120, height: 24, content: "Menu", style: { fontFamily: "Inter, sans-serif", fontSize: 14, fontWeight: 600 } },
          {
            id: "item_home",
            type: "frame",
            name: "Home Item",
            x: 0,
            y: 32,
            width: 220,
            height: 36,
            display: "flex",
            "flex-direction": "row",
            gap: 8,
            fills: [{ type: "solid", color: "#FFFFFF" }],
            borderRadius: 8,
            children: [
              { id: "home_ico", type: "path", name: "Icon", x: 0, y: 0, width: 16, height: 16, d: "M1 1L15 15" },
              { id: "home_lbl", type: "text", name: "Label", x: 24, y: 0, width: 120, height: 20, content: "Home", style: { fontFamily: "Inter, sans-serif", fontSize: 14, fontWeight: 500 } }
            ]
          },
          {
            id: "item_files",
            type: "frame",
            name: "Files Item",
            x: 0,
            y: 76,
            width: 220,
            height: 36,
            children: []
          }
        ]
      } as unknown as FrameElement
    ];

    const state = makeExec(doc);
    const res = await executeAgentTool(
      "edit_canvas",
      {
        dsl: [
          '@extract #item_home as #nav_item to "Components";',
          "@swap #item_files of #nav_item;"
        ].join("\n")
      },
      state.exec
    );
    expect(res.ok, res.output).toBe(true);
    const after = state.getDoc();
    expect(after.activePageId).toBe(initialActivePageId);
    const compsPage = after.pages.find((p) => p.name === "Components");
    expect(compsPage).toBeDefined();
    const master = compsPage!.children.find((e) => e.id === "nav_item") as ComponentElement;
    expect(master.type).toBe("component");
    expect(master.children.some((c) => c.type === "path" && (c as { d?: string }).d === "M1 1L15 15")).toBe(true);

    const sidebar = getActivePage(after).children.find((e) => e.id === "sidebar") as FrameElement;
    expect(sidebar.children.map((c) => c.id)).toEqual(["hdr", "item_home", "item_files"]);
    expect(sidebar.children[1].type).toBe("instance");
    expect((sidebar.children[1] as InstanceElement).componentId).toBe("nav_item");
    expect(sidebar.children[2].type).toBe("instance");
    expect((sidebar.children[2] as InstanceElement).componentId).toBe("nav_item");

    const badSwap = await executeAgentTool(
      "edit_canvas",
      {
        dsl: '@swap #item_files with #bad_inst of #nav_item { override "missing_slot" content: "Nope"; }'
      },
      state.exec
    );
    expect(badSwap.ok).toBe(false);
    const sidebarAfterFail = getActivePage(state.getDoc()).children.find((e) => e.id === "sidebar") as FrameElement;
    expect(sidebarAfterFail.children[2].id).toBe("item_files");
  });

  it("folds muscle-memory CSS properties without cascading failures", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "#sidebar frame 'Sidebar' {",
      "  width: 240px; height: 400px;",
      "  display: inline-flex; flex-direction: column;",
      "  flex-shrink: 0; flex-basis: auto;",
      "  box-sizing: border-box; cursor: pointer; user-select: none;",
      "  background: #14161D;",
      "  children: #child;",
      "}",
      "#child text 'Child' { content: 'OK'; font: 14px Inter, sans-serif; color: #FFFFFF; }"
    ].join("\n");

    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const sidebar = getActivePage(state.getDoc()).children.find((e) => e.id === "sidebar") as FrameElement;
    expect(sidebar.display).toBe("flex");
    expect(sidebar.children.map((c) => c.id)).toEqual(["child"]);
  });

  it("returns zero-cost layoutWarnings on edit_canvas for overflow, zero-size, and sibling overlap", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "#box frame 'Box' { width: 100px; height: 60px; display: flex; flex-direction: row; children: #wide; }",
      "#wide rect 'Wide' { width: 180px; height: 40px; background: #FF0000; }",
      "#canvas frame 'Free' { width: 200px; height: 200px; children: #o1, #o2; }",
      "#o1 rect 'O1' { x: 10; y: 10; width: 80px; height: 80px; background: #00FF00; }",
      "#o2 rect 'O2' { x: 30; y: 30; width: 80px; height: 80px; background: #0000FF; }"
    ].join("\n");
    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const parsed = JSON.parse(res.output) as { layoutWarnings?: string[] };
    expect(parsed.layoutWarnings?.length).toBeGreaterThan(0);
    expect(parsed.layoutWarnings?.some((w) => w.startsWith("overflow:"))).toBe(true);
    expect(parsed.layoutWarnings?.some((w) => w.startsWith("overlap:"))).toBe(true);

    const clean = await executeAgentTool(
      "edit_canvas",
      { dsl: "#ok_box rect 'Ok' at (400, 0) { width: 80px; height: 40px; background: #223344; }" },
      state.exec
    );
    expect(clean.ok, clean.output).toBe(true);
    expect(JSON.parse(clean.output).layoutWarnings).toBeUndefined();
  });

  it("resolves shell lucide icons offline in 0ms without calling fetch", async () => {
    (globalThis as { __FISH_SHELL_ICON_NODES__?: Record<string, unknown> }).__FISH_SHELL_ICON_NODES__ = {
      "test-shell-plus": [["path", { d: "M5 12h14" }], ["path", { d: "M12 5v14" }]],
      x: [["path", { d: "M18 6 6 18" }], ["path", { d: "m6 6 12 12" }]]
    };
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("should not hit network");
    }) as typeof fetch;

    const resolved = await resolveDeclarativeAssetOps(createEmptyDocument(), [
      { op: "insert-icon", id: "i1", icon: "lucide:test-shell-plus", size: 16, color: "#FFFFFF" },
      { op: "insert-icon", id: "i2", icon: "lucide:close", size: 16, color: "#FFFFFF" }
    ]);
    expect(fetchCalls).toBe(0);
    expect(resolved.resolvedIcons).toBe(2);
    expect(resolved.unresolved).toEqual([]);
    const op1 = resolved.ops[0] as { element: { type: string; d: string } };
    expect(op1.element.type).toBe("path");
    expect(op1.element.d).toContain("M 5 12 L 19 12");
  });

  it("makes @replace idempotent (inserts when absent) and upgrades duplicate-id hint", async () => {
    const state = makeExec(createEmptyDocument());
    const inserted = await executeAgentTool(
      "edit_canvas",
      { dsl: "@replace #hero frame 'Hero' { width: 200px; height: 100px; background: #112233; }" },
      state.exec
    );
    expect(inserted.ok, inserted.output).toBe(true);
    expect(getActivePage(state.getDoc()).children.map((e) => e.id)).toEqual(["hero"]);

    const compiled = compileFlatDsl("#hero frame 'Dup' { width: 100px; height: 50px; }");
    const dup = sandboxApplyDslBlocks(state.getDoc(), compiled.blocks);
    expect(dup.ok).toBe(false);
    expect(dup.results[0].hint).toContain("@replace #hero");
    expect(dup.results[0].hint).toContain("bare #hero");
  });

  it("hoists overridableByType and reports inheritedFromMaster on inspect_node", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "btn_master",
        type: "component",
        name: "Button",
        x: 0,
        y: 0,
        width: 120,
        height: 40,
        fills: [{ type: "solid", color: "#FFFFFF" }],
        borderRadius: 8,
        children: [
          { id: "lbl_1", type: "text", name: "Label 1", x: 0, y: 0, width: 60, height: 20, content: "A" },
          { id: "lbl_2", type: "text", name: "Label 2", x: 0, y: 20, width: 60, height: 20, content: "B" },
          { id: "lbl_3", type: "text", name: "Label 3", x: 0, y: 40, width: 60, height: 20, content: "C" }
        ]
      } as unknown as ComponentElement,
      {
        id: "btn_inst",
        type: "instance",
        name: "Btn Inst",
        componentId: "btn_master",
        x: 160,
        y: 0,
        width: 120,
        height: 40,
        overrides: []
      } as unknown as InstanceElement
    ];

    const info = inspectElement(doc, "btn_inst", { allSlots: true });
    expect(info?.instance?.inheritedFromMaster).toEqual(expect.arrayContaining(["fills", "border-radius"]));
    expect(info?.instance?.overridableByType?.text?.length).toBeGreaterThan(0);
    expect(info?.instance?.slots.every((s) => s.properties === undefined)).toBe(true);
  });
});
