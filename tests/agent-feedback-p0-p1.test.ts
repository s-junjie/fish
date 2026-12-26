import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, DesignElement } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { geometryReport } from "../src/core/geometry-report";
import { getActivePage } from "../src/core/dsl/document-ops";
import { compileFlatDsl, printElementsToFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { parseDslSections } from "../src/plugins/_shared/agent-core/dsl-sections";
import { rawDslDoc } from "../src/plugins/_shared/agent-core/dsl-doc-raw";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-dsl";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";

function makeExec(initial: DesignDocument) {
  let current = initial;
  let dirty = false;
  const host = {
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
    markDirty: () => {
      dirty = true;
    }
  };
  return { exec, getDoc: () => current, isDirty: () => dirty };
}

function applyDsl(doc: DesignDocument, source: string) {
  const compiled = compileFlatDsl(source);
  expect(compiled.diagnostics, source).toEqual([]);
  return sandboxApplyDslBlocks(doc, compiled.blocks);
}

function build(initial: DesignDocument, source: string) {
  const run = applyDsl(initial, source);
  expect(run.failedCount, JSON.stringify(run.results)).toBe(0);
  return run.doc;
}

function rootKids(doc: DesignDocument): Array<{ id: string; content?: string; children?: Array<{ id: string; content?: string }> }> {
  return getActivePage(doc).children as unknown as Array<{
    id: string;
    content?: string;
    children?: Array<{ id: string; content?: string }>;
  }>;
}

describe("P0-1 text background patch", () => {
  it("replaces a text node's fills when patching background with a gradient", () => {
    const base = build(
      createEmptyDocument(),
      `#head frame 'Head' { width: 420px; height: 220px; background: #0B0D12; }
#title text 'Headline' in #head at (0, 0) { width: 380px; height: 60px; content: 'Design faster'; font-size: 44px; color: #FFFFFF; }`
    );
    const run = applyDsl(base, `#title { background: linear-gradient(90deg, #FFFFFF, #8B94F5); }`);
    expect(run.failedCount).toBe(0);
    expect(run.results[0].warnings).toBeUndefined();
    const head = getActivePage(run.doc).children[0] as unknown as { children: DesignElement[] };
    const title = head.children.find((c) => c.id === "title") as unknown as { fills: Array<{ type: string; from?: string; to?: string }> };
    expect(title.fills[0].type).toBe("linear-gradient");
    expect(title.fills[0].from).toBe("#FFFFFF");
    expect(title.fills[0].to).toBe("#8B94F5");
  });

  it("rejects a patch that sets both fills and background instead of silently ignoring one", () => {
    const base = build(
      createEmptyDocument(),
      `#title text 'Headline' { width: 200px; height: 40px; content: 'Hi'; font-size: 20px; color: #FFFFFF; }`
    );
    const run = applyDsl(base, `#title { fills: [{ "type": "solid", "color": "#111111" }]; background: #222222; }`);
    expect(run.failedCount).toBe(1);
    expect(run.results[0].error).toContain("both");
  });
});

describe("P0-2 query_nodes argument guard + path", () => {
  const doc = (() => {
    const d = build(
      createEmptyDocument(),
      `#hero frame 'Hero' { width: 400px; height: 200px; }
#hero_label text 'Label' in #hero at (10, 10) { width: 180px; height: 24px; content: 'Ship faster'; font-size: 14px; color: #FFFFFF; }
#hero_download frame 'Download button' in #hero at (10, 50) { width: 88px; height: 32px; }
#hero_download_text text 'Button Text' in #hero_download at (0, 6) { width: 88px; height: 20px; content: 'Download'; font-size: 13px; color: #FFFFFF; }`
    );
    return d;
  })();

  it("rejects unknown options instead of silently broadening the query", async () => {
    const { exec } = makeExec(doc);
    const res = await executeAgentTool("query_nodes", { parentId: "hero", nameContains: "Download" }, exec);
    expect(res.ok).toBe(false);
    const parsed = JSON.parse(res.output) as { error: string; hint: string };
    expect(parsed.error).toContain('nameContains');
    expect(parsed.hint).toContain('did you mean "name"');
  });

  it("supports exact names and reports ancestor path on every hit", async () => {
    const { exec } = makeExec(doc);
    const exact = await executeAgentTool(
      "query_nodes",
      { parentId: "hero", name: "Download button", nameExact: true, fields: ["id", "name", "path"] },
      exec
    );
    expect(exact.ok).toBe(true);
    expect(JSON.parse(exact.output)).toEqual({
      count: 1,
      totalCount: 1,
      truncated: false,
      nodes: [{ id: "hero_download", name: "Download button", path: ["Hero"] }]
    });
    const nested = await executeAgentTool("query_nodes", { parentId: "hero", name: "Button Text" }, exec);
    const parsed = JSON.parse(nested.output) as { count: number; nodes: Array<{ id: string; path: string[] }> };
    expect(parsed.count).toBe(1);
    expect(parsed.nodes[0]).toMatchObject({ id: "hero_download_text", path: ["Hero", "Download button"] });
  });
});

describe("P0-3 free-frame overflow detection", () => {
  it("sizes free-frame text by content estimate instead of a 200px floor, and flags real overflow", () => {
    const shortDoc = build(
      createEmptyDocument(),
      `#btn frame 'Download button' { width: 66px; height: 32px; background: #222222; }
#btn_label text 'Label' in #btn at (0, 6) { height: 20px; content: 'Download'; font-size: 13px; color: #FFFFFF; }`
    );
    expect(geometryReport(shortDoc).find((f) => f.kind === "overflow" && f.elementId === "btn_label")).toBeUndefined();

    const longDoc = build(
      createEmptyDocument(),
      `#btn frame 'Download button' { width: 66px; height: 32px; background: #222222; }
#btn_label text 'Label' in #btn at (0, 6) { height: 20px; content: 'Download everything now'; font-size: 13px; color: #FFFFFF; }`
    );
    const over = geometryReport(longDoc).find((f) => f.kind === "overflow" && f.elementId === "btn_label");
    expect(over, geometryReport(longDoc).map((f) => `${f.kind}:${f.elementId}:${f.message}`).join("\n")).toBeTruthy();
    expect(over!.level).toBe("info");
    expect(over!.message).toContain("max-content");
    expect(over!.message).not.toContain("200px minimum box");

    const emptyDoc = build(
      createEmptyDocument(),
      `#empty text 'Empty' { height: 20px; content: ''; font-size: 13px; color: #FFFFFF; }`
    );
    expect(getActivePage(emptyDoc).children[0].width).toBe(200);
  });
});

describe("P0-4 aliases and error hints", () => {
  it("accepts stroke as a create/patch alias in Flat DSL and reports the rename", () => {
    const run = applyDsl(
      createEmptyDocument(),
      `#box rect 'Box' { width: 40px; height: 40px; stroke: #FF0000; stroke-width: 2px; }`
    );
    expect(run.failedCount, JSON.stringify(run.results)).toBe(0);
    const box = getActivePage(run.doc).children[0] as unknown as { strokes?: Array<{ color?: string }>; stroke?: unknown };
    expect(box.strokes?.length).toBe(1);
    expect(box.strokes?.[0].color).toBe("#FF0000");
    expect(box.stroke).toBeUndefined();
    expect(run.results[0].notes?.some((n) => n.includes('renamed "stroke" to "border"'))).toBe(true);
  });

  it("explains :root token types and unresolved var() fallbacks", () => {
    const fontStack = compileFlatDsl(`:root { --font-ui: Inter, sans-serif; }`);
    expect(fontStack.diagnostics[0]?.severity).toBe("error");
    expect(fontStack.diagnostics[0]?.message).toContain("neither a colour nor a number");
    expect(fontStack.diagnostics[0]?.message).toContain("font-family");

    const numeric = compileFlatDsl(`:root { --gap: 12px; --radius: 8; }`);
    expect(numeric.diagnostics).toEqual([]);
    expect(numeric.blocks[0].ops.map((o) => (o as { type: string }).type)).toEqual(["number", "number"]);

    const missingVar = compileFlatDsl(`#box rect 'Box' { width: 20px; height: 20px; background: var(--nope); }`);
    const run = sandboxApplyDslBlocks(createEmptyDocument(), missingVar.blocks);
    const err = run.results[0].error ?? "";
    expect(err).toContain("no custom property");
    expect(err).toContain("fallback");
  });
});

describe("P1-5 edit_canvas dryRun and atomic", () => {
  const base = build(
    createEmptyDocument(),
    `#root frame 'Root' { width: 300px; height: 200px; background: #FFFFFF; }
#old_text text 'Old' in #root at (10, 10) { width: 120px; height: 24px; content: 'Hello'; font-size: 14px; color: #111111; }`
  );

  it("dryRun with failures leaves the document untouched and reports block-level failures", async () => {
    const { exec, getDoc, isDirty } = makeExec(base);
    const res = await executeAgentTool(
      "edit_canvas",
      {
        dryRun: true,
        dsl: `#old_text { content: 'Changed'; }\n#missing { width: 10px; }`
      },
      exec
    );
    expect(res.ok).toBe(false);
    const parsed = JSON.parse(res.output) as {
      dryRun?: boolean;
      rolledBack?: boolean;
      wouldApplyCount?: number;
      failed: Array<{ blockId: string; line: number; error?: string }>;
    };
    expect(parsed.rolledBack).toBe(true);
    expect(parsed.failed[0].blockId).toBe("missing");
    expect(parsed.failed[0].error).toBeTruthy();
    expect(rootKids(getDoc())[0].children?.[0]?.content).toBe("Hello");
    expect(isDirty()).toBe(false);
  });

  it("dryRun success reports wouldApply without committing", async () => {
    const { exec, getDoc } = makeExec(base);
    const res = await executeAgentTool("edit_canvas", { dryRun: true, dsl: `#old_text { content: 'Preview'; }` }, exec);
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(res.output) as { ok: boolean; dryRun: boolean; wouldApplyCount: number; wouldApplyIds: string[] };
    expect(parsed).toMatchObject({ ok: true, dryRun: true, wouldApplyCount: 1, wouldApplyIds: ["old_text"] });
    expect(rootKids(getDoc())[0].children?.[0]?.content).toBe("Hello");
  });

  it("atomic rolls the whole call back when a later block fails, and commits when all pass", async () => {
    const { exec, getDoc } = makeExec(base);
    const failed = await executeAgentTool(
      "edit_canvas",
      {
        atomic: true,
        dsl: `#old_text { content: 'Should not stick'; }\n#missing { width: 10px; }`
      },
      exec
    );
    expect(failed.ok).toBe(false);
    const failedParsed = JSON.parse(failed.output) as { rolledBack: boolean; appliedCount: number; hint: string };
    expect(failedParsed.rolledBack).toBe(true);
    expect(failedParsed.appliedCount).toBe(0);
    expect(failedParsed.hint).toContain("rolled back");
    expect(rootKids(getDoc())[0].children?.[0]?.content).toBe("Hello");

    const okRes = await executeAgentTool(
      "edit_canvas",
      { atomic: true, dsl: `#old_text { content: 'Atomic ok'; }\n#new_text text 'New' in #root at (10, 50) { content: 'Added'; font-size: 12px; color: #222222; }` },
      exec
    );
    expect(okRes.ok).toBe(true);
    const kids = rootKids(getDoc())[0].children ?? [];
    expect(kids.find((c) => c.id === "old_text")?.content).toBe("Atomic ok");
    expect(kids.some((c) => c.id === "new_text")).toBe(true);
  });
});

describe("P1-6 recolor op", () => {
  it("replaces fills, gradient stops, strokes, shadow and span colours simultaneously, with token binding", () => {
    const doc = createEmptyDocument();
    doc.tokens = [{ id: "tok_ink", name: "ink", type: "color", value: "#101828" }];
    doc.pages[0].children = [
      {
        id: "card",
        type: "frame",
        name: "Card",
        x: 0,
        y: 0,
        width: 200,
        height: 100,
        fills: [
          { type: "solid", color: "#FFFFFF" },
          {
            type: "linear-gradient",
            from: "#FFFFFF",
            to: "#FF0000",
            angle: 90,
            stops: [
              { color: "#FFFFFF", offset: 0 },
              { color: "#FF0000", offset: 1 }
            ]
          }
        ],
        strokes: [
          { width: 1, color: "#FF0000" },
          {
            width: 2,
            paint: {
              type: "linear-gradient",
              from: "#FF0000",
              to: "#00FF00",
              angle: 0,
              stops: [
                { color: "#FF0000", offset: 0 },
                { color: "#00FF00", offset: 1 }
              ]
            }
          }
        ],
        effects: [{ type: "drop-shadow", color: "#FF0000", offset: { x: 0, y: 4 }, blur: 8 }],
        children: [
          {
            id: "t",
            type: "text",
            name: "Text",
            x: 0,
            y: 0,
            width: 100,
            height: 20,
            content: "Hi",
            style: { fontSize: 14 },
            fills: [{ type: "solid", color: "#FF0000" }],
            spans: [{ text: "H", style: { color: "#FF0000" } }]
          } as unknown as DesignElement
        ]
      } as unknown as DesignElement
    ];
    const res = applyOps(doc, [
      { op: "recolor", targetId: "card", map: { "#ffffff": "$ink", "#ff0000": "#00FF00", "#00ff00": "#FF0000" } }
    ]);
    expect(res.outcomes[0].ok).toBe(true);
    expect(res.outcomes[0].detail).toContain("recolored");
    const card = res.doc.pages[0].children[0] as unknown as {
      fills: Array<Record<string, unknown>>;
      strokes: Array<Record<string, unknown>>;
      effects: Array<Record<string, unknown>>;
      children: Array<Record<string, unknown>>;
    };
    const solid = card.fills[0] as { color: string; tokenId?: string };
    expect(solid).toMatchObject({ color: "#101828", tokenId: "tok_ink" });
    const gradient = card.fills[1] as { from: string; to: string; stops: Array<{ color: string }> };
    expect(gradient.from).toBe("#101828");
    expect(gradient.to).toBe("#00ff00");
    expect(gradient.stops.map((s) => s.color)).toEqual(["#101828", "#00ff00"]);
    expect((card.strokes[0] as { color: string }).color).toBe("#00ff00");
    const strokePaint = (card.strokes[1] as { paint: { from: string; to: string; stops: Array<{ color: string }> } }).paint;
    expect(strokePaint.from).toBe("#00ff00");
    expect(strokePaint.to).toBe("#ff0000");
    expect(strokePaint.stops.map((s) => s.color)).toEqual(["#00ff00", "#ff0000"]);
    expect((card.effects[0] as { color: string }).color).toBe("#00ff00");
    const text = card.children[0] as { fills: Array<{ color: string }>; spans: Array<{ style: { color: string } }> };
    expect(text.fills[0].color).toBe("#00ff00");
    expect(text.spans[0].style.color).toBe("#00ff00");
  });

  it("skips token-bound colours unless includeBound, scopes to targetId, and validates the map", () => {
    const doc = createEmptyDocument();
    doc.tokens = [{ id: "tok_a", name: "a", type: "color", value: "#AAAAAA" }];
    doc.pages[0].children = [
      { id: "left", type: "frame", name: "Left", x: 0, y: 0, width: 50, height: 50, fills: [{ type: "solid", color: "#BBBBBB" }], children: [] },
      { id: "right", type: "frame", name: "Right", x: 60, y: 0, width: 50, height: 50, fills: [{ type: "solid", color: "#BBBBBB" }], children: [] },
      {
        id: "bound",
        type: "frame",
        name: "Bound",
        x: 120,
        y: 0,
        width: 50,
        height: 50,
        fills: [{ type: "solid", color: "#BBBBBB", tokenId: "tok_a" }],
        children: []
      }
    ] as unknown as DesignElement[];
    const scoped = applyOps(doc, [{ op: "recolor", targetId: "left", map: { "#bbbbbb": "#CCCCCC" } }]);
    expect(scoped.outcomes[0].ok).toBe(true);
    expect((scoped.doc.pages[0].children[0] as unknown as { fills: Array<{ color: string }> }).fills[0].color).toBe("#cccccc");
    expect((scoped.doc.pages[0].children[1] as unknown as { fills: Array<{ color: string }> }).fills[0].color).toBe("#BBBBBB");

    const all = applyOps(doc, [{ op: "recolor", map: { "#bbbbbb": "#CCCCCC" } }]);
    expect(all.outcomes[0].ok).toBe(true);
    expect(all.outcomes[0].notes?.join(" ")).toContain("token-bound");
    expect((all.doc.pages[0].children[2] as unknown as { fills: Array<{ color: string; tokenId?: string }> }).fills[0]).toMatchObject({
      color: "#BBBBBB",
      tokenId: "tok_a"
    });

    const bound = applyOps(doc, [{ op: "recolor", map: { "#bbbbbb": "#CCCCCC" }, includeBound: true }]);
    const rebound = (bound.doc.pages[0].children[2] as unknown as { fills: Array<Record<string, unknown>> }).fills[0];
    expect(rebound.color).toBe("#cccccc");
    expect(rebound.tokenId).toBeUndefined();

    const bad = applyOps(doc, [{ op: "recolor", map: { red: "#CCCCCC" } }]);
    expect(bad.outcomes[0].ok).toBe(false);
    const missingToken = applyOps(doc, [{ op: "recolor", map: { "#bbbbbb": "$nope" } }]);
    expect(missingToken.outcomes[0].ok).toBe(false);
    expect(missingToken.outcomes[0].detail).toContain("no colour token");
  });

  it("runs via @recolor and is discoverable through schema_lookup and the traps guide topic", () => {
    const doc = build(
      createEmptyDocument(),
      `:root { --ink: #101828; }
#home frame 'Home' { width: 300px; height: 100px; background: #FFFFFF; }
#label text 'Label' in #home at (8, 8) { width: 200px; height: 24px; content: 'Hello'; font-size: 14px; color: #8B94F5; }`
    );
    const run = applyDsl(
      doc,
      `@recolor #home #ffffff -> $ink, #8b94f5 -> #6366F1;`
    );
    expect(run.failedCount, JSON.stringify(run.results)).toBe(0);
    const home = getActivePage(run.doc).children[0] as unknown as {
      fills: Array<{ color: string; tokenId?: string }>;
      children: Array<{ fills: Array<{ color: string }> }>;
    };
    expect(home.fills[0].color.toLowerCase()).toBe("#101828");
    expect(home.fills[0].tokenId).toBeTruthy();
    expect(home.children[0].fills[0].color).toBe("#6366f1");

    const lookup = lookupSchema("recolor");
    expect(lookup.ops?.[0]?.name).toBe("recolor");
    expect(lookup.snippets.recolor).toContain("recolor");
    const sections = parseDslSections(rawDslDoc);
    expect(sections.get("traps")).toContain("200px");
    expect(lookupSchema("theme").snippets.recolor).toBeTruthy();
  });
});

describe("P1-7 inspect_node full + traps", () => {
  function deepDoc(): DesignDocument {
    const root: Record<string, unknown> = { id: "leaf", type: "text", name: "Leaf", x: 0, y: 0, width: 60, height: 18, content: "Deep", style: { fontSize: 12 } };
    let child: Record<string, unknown> = root;
    for (let i = 5; i >= 0; i -= 1) {
      child = { id: `n${i}`, type: "frame", name: `Level ${i}`, x: 0, y: 0, width: 60, height: 18, children: [child] };
    }
    const wide: Record<string, unknown> = {
      id: "root",
      type: "frame",
      name: "Root",
      x: 0,
      y: 0,
      width: 300,
      height: 200,
      children: [
        child,
        ...Array.from({ length: 40 }, (_, i) => ({
          id: `item_${i}`,
          type: "rect",
          name: `Item ${i}`,
          x: 0,
          y: i * 4,
          width: 10,
          height: 10
        }))
      ]
    };
    const doc = createEmptyDocument();
    doc.pages[0].children = [wide as unknown as DesignElement];
    return doc;
  }

  it("returns the whole subtree and all children when full: true", async () => {
    const { exec } = makeExec(deepDoc());
    const res = await executeAgentTool("inspect_node", { id: "root", full: true }, exec);
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(res.output) as { dsl: string };
    expect(parsed.dsl).toContain("leaf");
    expect(parsed.dsl).not.toContain("omitted at maxDepth");

    const json = await executeAgentTool("inspect_node", { id: "root", format: "json", full: true }, exec);
    expect(JSON.parse(json.output).css.children.length).toBe(41);

    const shallow = await executeAgentTool("inspect_node", { id: "root", format: "json" }, exec);
    expect(JSON.parse(shallow.output).css.children.length).toBe(32);
  });

  it("exposes a dedicated traps topic via schema_lookup/sections", () => {
    const sections = parseDslSections(rawDslDoc);
    const traps = sections.get("traps");
    expect(traps).toContain("## Silent Traps");
    expect(traps).toContain("@instance ... in #p at (x, y)");
    expect(traps).toContain("box-shadow");
    expect(traps).toContain("var(--x, fallback)");
  });

  it("still prints a truncated subtree when full is not set", () => {
    const doc = deepDoc();
    const printed = printElementsToFlatDsl([getActivePage(doc).children[0] as DesignElement], doc, { maxDepth: 2 });
    expect(printed).toContain("omitted at maxDepth");
  });
});
