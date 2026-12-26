import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import { validateDocument } from "../src/core/validate";
import { geometryReport } from "../src/core/geometry-report";
import { reuseSuggestions } from "../src/core/component-suggestions";
import { reconDocument } from "../src/plugins/_shared/agent-core/brief";
import { findElementById } from "../src/plugins/_host";
import type { DesignDocument, DesignElement, InstanceElement } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { buildContextPrefixedPrompt } from "../src/plugins/agent/engine/acp-runner";
import {
  IMAGE_BUDGET_MAX_BYTES,
  IMAGE_BUDGET_MAX_IMAGES,
  IMAGE_BUDGET_OFFLOAD_BYTES,
  offloadPreviewImagesIfOverBudget
} from "../src/plugins/agent/engine/compaction";
import { runFlatDslBatches } from "../src/plugins/agent/engine/dsl-exec";
import { buildLayoutWarnings } from "../src/plugins/agent/engine/layout-receipt";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-dsl";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import type { TranscriptMessage } from "../src/plugins/agent/engine/transcript";

function makeExec(initial: DesignDocument, hostOverrides: Partial<PluginHostContext> = {}) {
  let current = initial;
  const host = {
    docRef: { current: initial },
    primarySelected: null,
    selectedIds: new Set<string>(),
    commitSnapshot: (d: DesignDocument) => {
      current = d;
    },
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    ...hostOverrides
  } as unknown as PluginHostContext;
  const exec: ToolExecContext = {
    host,
    selectedIds: new Set<string>(),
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
  return { exec, host, getDoc: () => current };
}

function buildDsl(initial: DesignDocument, source: string): DesignDocument {
  const compiled = compileFlatDsl(source);
  expect(compiled.diagnostics, source).toEqual([]);
  const run = sandboxApplyDslBlocks(initial, compiled.blocks);
  expect(run.failedCount, JSON.stringify(run.results)).toBe(0);
  return run.doc;
}

describe("P0-1: instance override falsy values (opacity: 0, visible: false, borderRadius: 0)", () => {
  it("persists opacity: 0, visible: false, and border-radius: 0 overrides without silent drop", () => {
    const base = buildDsl(
      createEmptyDocument(),
      `#card component "Card" { width: 200px; height: 100px; display: flex; flex-direction: column; gap: 8px; children: #pill, #lbl; }
#pill rect "Pill" { width: 80px; height: 24px; background: #FF0000; border-radius: 12px; }
#lbl text "Label" { content: "Hello"; font-size: 14px; color: #FFFFFF; }
@instance #card_1 of #card at (0, 140) {}`
    );

    const run = sandboxApplyDslBlocks(
      base,
      compileFlatDsl(`#card_1 {
  override "pill" { opacity: 0; border-radius: 0px; }
  override "lbl" { visibility: hidden; }
}`).blocks
    );
    expect(run.failedCount, JSON.stringify(run.results)).toBe(0);
    const inst = findElementById(getActivePage(run.doc).children, "card_1") as InstanceElement;
    expect(inst.overrides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ targetId: "pill", property: "opacity", value: 0 }),
        expect.objectContaining({ targetId: "pill", property: "borderRadius", value: 0 }),
        expect.objectContaining({ targetId: "lbl", property: "visible", value: false })
      ])
    );
  });
});

describe("P0-2 & P1-7a: query_nodes truncation, pagination, instance children, and componentId filter", () => {
  it("reports true totalCount, truncated, nextOffset, and finds nodes past 100", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = Array.from({ length: 125 }, (_, i) => ({
      id: `n_${i}`,
      type: "rect",
      name: i === 120 ? "Late Node" : `Rect ${i}`,
      x: i * 10,
      y: 0,
      width: 8,
      height: 8
    })) as unknown as DesignElement[];

    const { exec } = makeExec(doc);
    const first = await executeAgentTool("query_nodes", {}, exec);
    expect(first.ok).toBe(true);
    const parsed = JSON.parse(first.output) as {
      count: number;
      totalCount: number;
      truncated: boolean;
      nextOffset?: number;
      hint?: string;
    };
    expect(parsed.count).toBe(100);
    expect(parsed.totalCount).toBe(125);
    expect(parsed.truncated).toBe(true);
    expect(parsed.nextOffset).toBe(100);
    expect(parsed.hint).toContain("100");

    const second = await executeAgentTool("query_nodes", { offset: 100 }, exec);
    const parsed2 = JSON.parse(second.output) as {
      count: number;
      totalCount: number;
      truncated: boolean;
      nodes: Array<{ id: string }>;
    };
    expect(parsed2.count).toBe(25);
    expect(parsed2.totalCount).toBe(125);
    expect(parsed2.truncated).toBe(false);
    expect(parsed2.nodes.some((n) => n.id === "n_120")).toBe(true);
  });

  it("traverses instance derived children without parentId and filters by componentId (master & set)", async () => {
    const doc = buildDsl(
      createEmptyDocument(),
      `#btn component "Btn" { width: 100px; height: 40px; display: flex; children: #btn_lbl; }
#btn_lbl text "BtnLabel" { content: "Click"; font-size: 14px; color: #FFFFFF; }
@variant #btn State=Default;
@add-variant #btn as #btn_hover State=Hover;
@instance #i1 of #btn at (0, 120) {}
@instance #i2 of #btn_hover at (140, 120) {}`
    );

    const { exec } = makeExec(doc);
    const textHits = await executeAgentTool("query_nodes", { name: "BtnLabel" }, exec);
    const textParsed = JSON.parse(textHits.output) as { nodes: Array<{ id: string }> };
    expect(textParsed.nodes.some((n) => n.id === "i1_btn_lbl")).toBe(true);

    const setEl = getActivePage(doc).children.find((c) => c.type === "componentSet");
    expect(setEl).toBeTruthy();

    const byMaster = await executeAgentTool("query_nodes", { componentId: "btn" }, exec);
    expect(JSON.parse(byMaster.output).nodes.map((n: { id: string }) => n.id)).toEqual(["i1"]);

    const bySet = await executeAgentTool("query_nodes", { componentId: setEl!.id }, exec);
    expect(JSON.parse(bySet.output).nodes.map((n: { id: string }) => n.id).sort()).toEqual(["i1", "i2"]);
  });
});

describe("P0-3: capture_preview WebP default and > 20 MiB batch persistent image offload", () => {
  it("requests WebP quality 0.85 from exportCanvasPng and reports mimeType", async () => {
    const doc = buildDsl(createEmptyDocument(), `#box rect "Box" { width: 100px; height: 80px; background: #111111; }`);
    const seenOpts: Array<{ mimeType?: string; quality?: number }> = [];
    const { exec } = makeExec(doc, {
      exportCanvasPng: async (opts) => {
        seenOpts.push({ mimeType: opts?.mimeType, quality: opts?.quality });
        return "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
      }
    });
    const res = await executeAgentTool("capture_preview", { elementId: "box" }, exec);
    expect(res.ok).toBe(true);
    expect(seenOpts[0]).toEqual({ mimeType: "image/webp", quality: 0.85 });
    expect(JSON.parse(res.output).mimeType).toBe("image/webp");
  });

  it("scales 4K elements down below 0.5 floor by default and hard-caps explicit scale at 2048px longest edge", async () => {
    const doc = buildDsl(createEmptyDocument(), `#uhd frame "4K" { width: 3840px; height: 2160px; background: #111111; }`);
    const seenScales: number[] = [];
    const { exec } = makeExec(doc, {
      exportCanvasPng: async (opts) => {
        seenScales.push(opts?.scale ?? 1);
        return "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
      }
    });

    const autoRes = await executeAgentTool("capture_preview", { elementId: "uhd" }, exec);
    expect(autoRes.ok).toBe(true);
    expect(seenScales[0]).toBe(0.33);
    expect(Math.round(3840 * seenScales[0])).toBeLessThanOrEqual(1280);

    const cappedRes = await executeAgentTool("capture_preview", { elementId: "uhd", scale: 2 }, exec);
    expect(cappedRes.ok).toBe(true);
    expect(Math.round(3840 * seenScales[1])).toBe(2048);

    const cropRes = await executeAgentTool(
      "capture_preview",
      { elementId: "uhd", crop: { x: 0, y: 0, width: 800, height: 800 }, scale: 2 },
      exec
    );
    expect(cropRes.ok).toBe(true);
    expect(seenScales[2]).toBe(2);
  });

  it("leaves previews untouched below budget and batch-offloads oldest tool-previews once over 20 MiB", () => {
    const userImg = `data:image/png;base64,${"U".repeat(2000)}`;
    const makePreview = (ch: string, len: number) => `data:image/webp;base64,${ch.repeat(len)}`;
    const under: TranscriptMessage[] = [
      { role: "user", content: "ref", images: [userImg], source: "user" },
      { role: "user", content: "shot 1", images: [makePreview("A", 1000)], source: "tool-preview" }
    ];
    expect(offloadPreviewImagesIfOverBudget(under).offloaded).toBe(0);

    expect(IMAGE_BUDGET_MAX_BYTES).toBe(15 * 1024 * 1024);
    expect(IMAGE_BUDGET_OFFLOAD_BYTES).toBe(8 * 1024 * 1024);

    const chunk = Math.ceil(IMAGE_BUDGET_MAX_BYTES / 5);
    const over: TranscriptMessage[] = [
      { role: "user", content: "ref", images: [userImg], source: "user" },
      ...Array.from({ length: 6 }, (_, i) => ({
        role: "user" as const,
        content: `shot ${i}`,
        images: [makePreview(String(i), chunk)],
        source: "tool-preview" as const
      }))
    ];
    const imagesOf = (m: TranscriptMessage) => (m.role === "user" ? m.images : undefined);
    const result = offloadPreviewImagesIfOverBudget(over);
    expect(result.offloaded).toBeGreaterThanOrEqual(3);
    expect(imagesOf(over[0])).toHaveLength(1);
    expect(imagesOf(over[over.length - 1])).toHaveLength(1);
    expect(imagesOf(over[over.length - 2])).toHaveLength(1);
    expect(imagesOf(over[1])).toBeUndefined();

    const many: TranscriptMessage[] = Array.from({ length: IMAGE_BUDGET_MAX_IMAGES + 2 }, (_, i) => ({
      role: "user" as const,
      content: `shot ${i}`,
      images: [makePreview("X", 64)],
      source: "tool-preview" as const
    }));
    const manyRes = offloadPreviewImagesIfOverBudget(many);
    expect(manyRes.offloaded).toBeGreaterThanOrEqual(10);
  });
});

describe("P0-4: patch made no change false positive & non-overridable distinction", () => {
  it("does not emit false patch made no change on valid override and warns on ignored non-overridable props", () => {
    const base = buildDsl(
      createEmptyDocument(),
      `#card component "Card" { width: 160px; height: 60px; children: #lbl; }
#lbl text "Label" { content: "Hi"; font-size: 14px; color: #FFFFFF; }
@instance #c1 of #card at (0, 100) {}`
    );
    const clean = sandboxApplyDslBlocks(
      base,
      compileFlatDsl(`#c1 { override "lbl" { content: "Updated"; } }`).blocks
    );
    expect(clean.failedCount).toBe(0);
    expect(clean.results[0].warnings).toBeUndefined();

    const partial = sandboxApplyDslBlocks(
      base,
      compileFlatDsl(`#c1 { override "lbl" { content: "Bye"; width: 120px; } }`).blocks
    );
    expect(partial.failedCount).toBe(0);
    expect(partial.results[0].warnings?.some((w) => w.includes("width") && w.includes("Overridable here"))).toBe(true);
    expect(partial.results[0].warnings?.some((w) => w.includes("patch made no change"))).toBe(false);

    const blockedOnly = sandboxApplyDslBlocks(
      base,
      compileFlatDsl(`#c1 { override "lbl" { width: 120px; } }`).blocks
    );
    expect(blockedOnly.failedCount).toBe(1);
    expect(blockedOnly.results[0].error).toContain("not overridable");
    expect(blockedOnly.results[0].error).toContain("Overridable here");
  });
});

describe("P1-5: 4 high-frequency DSL / Auto Layout fixes", () => {
  it("accepts left: 0; top: 0 on insert without redundant-alias error", () => {
    const compiled = compileFlatDsl(`#r rect "R" { left: 0; top: 0; width: 40px; height: 40px; background: #222222; }`);
    const run = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);
    expect(run.failedCount, JSON.stringify(run.results)).toBe(0);
    expect(run.results[0].warnings).toBeUndefined();
  });

  it("rejects padding and display: flex on text nodes with a clear wrap-in-frame message", () => {
    const padRun = sandboxApplyDslBlocks(
      createEmptyDocument(),
      compileFlatDsl(`#t text "T" { content: "Hi"; padding: 8px; color: #FFFFFF; }`).blocks
    );
    expect(padRun.failedCount).toBe(1);
    expect(padRun.results[0].error).toContain("wrap");

    const flexRun = sandboxApplyDslBlocks(
      createEmptyDocument(),
      compileFlatDsl(`#t2 text "T2" { content: "Hi"; display: flex; color: #FFFFFF; }`).blocks
    );
    expect(flexRun.failedCount).toBe(1);
    expect(flexRun.results[0].error).toContain("frame");
  });

  it("anchors position: absolute; bottom: 0 to parent bottom instead of stretching from y = 0", () => {
    const doc = buildDsl(
      createEmptyDocument(),
      `#shell frame "Shell" { width: 390px; height: 844px; display: flex; flex-direction: column; children: #tab; }
#tab frame "Tab" { position: absolute; left: 0; bottom: 0; width: 390px; height: 64px; background: #111111; }`
    );
    const patched = buildDsl(doc, `#tab { position: absolute; bottom: 0; height: 72px; }`);
    const shell = getActivePage(patched).children[0] as unknown as { children: DesignElement[] };
    const tab = shell.children[0] as unknown as { y: number; height: number; constraints?: { vertical?: string } };
    expect(tab.y).toBe(844 - 72);
    expect(tab.constraints?.vertical).toBe("bottom");
  });

  it("does not tell an already-flex zero-size container to add display: flex", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "empty_flex",
        type: "frame",
        name: "EmptyFlex",
        x: 0,
        y: 0,
        width: 100,
        height: 0,
        display: "flex",
        "flex-direction": "column",
        fills: [{ type: "solid", color: "#111111" }],
        children: [{ id: "c", type: "rect", name: "C", x: 0, y: 0, width: 10, height: 0 }]
      }
    ] as unknown as DesignElement[];
    const warnings = buildLayoutWarnings(doc, new Set(["empty_flex"]));
    const zero = warnings.find((w) => w.startsWith("zero-size:"));
    expect(zero).toBeTruthy();
    expect(zero).toContain("already has display: flex");
    expect(zero).not.toContain("add display: flex");
  });
});

describe("P1-5c: cascading unresolved child warnings fold into one summary line", () => {
  it("folds multiple unresolved children into a single summary warning", async () => {
    const res = await runFlatDslBatches(createEmptyDocument(), [
      {
        code: `#parent frame "Parent" { width: 200px; height: 200px; children: #c1, #c2, #c3; }
#c1 text "Bad" { content: "Hi"; padding: 8px; color: #FFFFFF; }`
      }
    ]);
    expect(res.failedCount).toBe(1);
    const unresolvedWarnings = res.warnings.filter((w) => w.startsWith("unresolved child"));
    expect(unresolvedWarnings).toHaveLength(1);
    expect(unresolvedWarnings[0]).toContain("unresolved children (2)");
    expect(unresolvedWarnings[0]).toContain("#c2");
    expect(unresolvedWarnings[0]).toContain("#c3");
    expect(unresolvedWarnings[0]).toContain("likely cascaded");
  });
});

describe("P1-6: @variant and @add-variant inline override blocks, rename repointing, and nested slot paths", () => {
  it("supports inline container props and child overrides on @variant and @add-variant", () => {
    const doc = buildDsl(
      createEmptyDocument(),
      `#nav component "Nav" { width: 200px; height: 48px; display: flex; background: #111111; children: #lbl; }
#lbl text "Label" { content: "Home"; font-size: 14px; color: #888888; }
@variant #nav as #nav_home Active=Home {
  override "lbl" { color: #FFFFFF; }
}
@add-variant #nav_home as #nav_search Active=Search {
  background: #222222;
  override "lbl" { content: "Search"; color: #00FF00; }
}`
    );
    const home = findElementById(getActivePage(doc).children, "nav_home") as unknown as {
      children: Array<{ content?: string; fills?: Array<{ color?: string }> }>;
    };
    const search = findElementById(getActivePage(doc).children, "nav_search") as unknown as {
      fills?: Array<{ color?: string }>;
      children: Array<{ content?: string; fills?: Array<{ color?: string }> }>;
    };
    expect(home.children[0].fills?.[0]?.color?.toLowerCase()).toBe("#ffffff");
    expect(search.fills?.[0]?.color?.toLowerCase()).toBe("#222222");
    expect(search.children[0].content).toBe("Search");
    expect(search.children[0].fills?.[0]?.color?.toLowerCase()).toBe("#00ff00");
  });

  it("repoints existing instances and componentId overrides when @variant renames a master via as #new_id", () => {
    const base = buildDsl(
      createEmptyDocument(),
      `#btn component "Btn" { width: 120px; height: 40px; background: #111111; }
@instance #inst_existing of #btn at (0, 80) {}`
    );
    const withOverride = structuredClone(base);
    (withOverride.pages[0].children[1] as InstanceElement).overrides = [
      { targetId: "nested_slot", property: "componentId" as never, value: "btn" }
    ];

    const next = buildDsl(
      withOverride,
      `@variant #btn as #btn_default State=Default { background: #222222; }`
    );
    const inst = findElementById(getActivePage(next).children, "inst_existing") as InstanceElement;
    expect(inst.componentId).toBe("btn_default");
    expect(inst.overrides).toEqual([{ targetId: "nested_slot", property: "componentId", value: "btn_default" }]);
    const validation = validateDocument(next);
    expect(validation.filter((e) => e.message.includes("points at component"))).toEqual([]);
  });

  it("supports nested slot/child override paths inside @variant and @add-variant", () => {
    const doc = buildDsl(
      createEmptyDocument(),
      `#ic_home component "IcHome" { width: 24px; height: 24px; children: #p; }
#p rect "Dot" { width: 24px; height: 24px; background: #888888; }
#tab component "Tab" { width: 120px; height: 48px; display: flex; children: #home_ic; }
@instance #home_ic of #ic_home {}
@variant #tab as #tab_home Active=Home {
  override "home_ic/p" { background: #FF0000; }
}
@add-variant #tab_home as #tab_search Active=Search {
  override "home_ic/p" { background: #00FF00; }
}`
    );
    const tabHome = findElementById(getActivePage(doc).children, "tab_home") as unknown as {
      children: InstanceElement[];
    };
    const tabSearch = findElementById(getActivePage(doc).children, "tab_search") as unknown as {
      children: InstanceElement[];
    };
    expect(tabHome.children[0].overrides).toEqual(
      expect.arrayContaining([expect.objectContaining({ targetId: "p", property: "fills" })])
    );
    expect(tabSearch.children[0].overrides).toEqual(
      expect.arrayContaining([expect.objectContaining({ targetId: "p", property: "fills" })])
    );
    const homeFills = tabHome.children[0].overrides?.find((o) => o.targetId === "p" && o.property === "fills")?.value as Array<{ color?: string }>;
    const searchFills = tabSearch.children[0].overrides?.find((o) => o.targetId === "p" && o.property === "fills")?.value as Array<{ color?: string }>;
    expect(homeFills?.[0]?.color?.toLowerCase()).toBe("#ff0000");
    expect(searchFills?.[0]?.color?.toLowerCase()).toBe("#00ff00");
  });
});

describe("P1-7b: inspect_node allSlots returns pasteable overrideTemplate", () => {
  it("returns overrideTemplate for component and instance when allSlots: true", async () => {
    const doc = buildDsl(
      createEmptyDocument(),
      `#btn component "Btn" { width: 120px; height: 40px; display: flex; children: #lbl; }
#lbl text "Label" { content: "Save"; font-size: 14px; color: #FFFFFF; }
@instance #btn_1 of #btn at (0, 80) {}`
    );
    const { exec } = makeExec(doc);
    const compRes = await executeAgentTool("inspect_node", { id: "btn", allSlots: true }, exec);
    expect(compRes.ok).toBe(true);
    expect(JSON.parse(compRes.output).overrideTemplate).toContain('override "lbl"');

    const instRes = await executeAgentTool("inspect_node", { id: "btn_1", allSlots: true }, exec);
    expect(instRes.ok).toBe(true);
    expect(JSON.parse(instRes.output).overrideTemplate).toContain("#btn_1");
    expect(JSON.parse(instRes.output).overrideTemplate).toContain('override "lbl"');
  });
});

describe("P2-8: geometryReport & layout-receipt suppress non-text decorative clipping but keep text clipping", () => {
  it("suppresses clipped findings in both geometryReport and layout-receipt for decorative shapes and metadata.bleed", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "card",
        type: "frame",
        name: "Card",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        overflow: "hidden",
        children: [
          { id: "glow", type: "ellipse", name: "Glow", x: 60, y: 60, width: 120, height: 120, fills: [{ type: "solid", color: "#FF00FF" }] },
          { id: "cut_txt", type: "text", name: "CutText", x: 50, y: 20, width: 120, height: 24, content: "Long clipped label" }
        ]
      }
    ] as unknown as DesignElement[];

    const report = geometryReport(doc);
    expect(report.some((i) => i.kind === "clipped" && i.elementId === "glow")).toBe(false);
    expect(report.some((i) => i.kind === "clipped" && i.elementId === "cut_txt")).toBe(true);

    const glowWarnings = buildLayoutWarnings(doc, new Set(["glow"]));
    expect(glowWarnings.some((w) => w.startsWith("clipped:") && w.includes("#glow"))).toBe(false);

    const textWarnings = buildLayoutWarnings(doc, new Set(["cut_txt"]));
    expect(textWarnings.some((w) => w.startsWith("clipped:") && w.includes("#cut_txt"))).toBe(true);

    (doc.pages[0].children[0] as unknown as { metadata?: Record<string, unknown> }).metadata = { bleed: true };
    const bleedReport = geometryReport(doc);
    expect(bleedReport.some((i) => i.kind === "clipped")).toBe(false);
    const bleedWarnings = buildLayoutWarnings(doc, new Set(["cut_txt"]));
    expect(bleedWarnings.some((w) => w.startsWith("clipped:"))).toBe(false);
  });
});

describe("P2-9: ACP buildContextPrefixedPrompt includes top-level frames summary", () => {
  it("includes up to 20 top-level frames with id, name, and bounds", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = Array.from({ length: 22 }, (_, i) => ({
      id: `f_${i}`,
      type: "frame",
      name: `Frame ${i}`,
      x: i * 100,
      y: 0,
      width: 390,
      height: 844,
      children: []
    })) as unknown as DesignElement[];

    const { host } = makeExec(doc);
    const prompt = buildContextPrefixedPrompt(host, "Update header", new Set(["f_0"]));
    expect(prompt).toContain("Top-level frames (20/22):");
    expect(prompt).toContain('#f_0 "Frame 0" (0,0,390×844)');
    expect(prompt).toContain("(+2 more)");
  });
});

describe("Photo/rect assetId symmetry and existing doc.assets url fallback", () => {
  it("resolves existing doc.assets passed via photo url or asset: prefix without warning and supports patching assetId on rect", async () => {
    const doc = createEmptyDocument();
    doc.assets = [
      { id: "asset_hero_1", name: "Hero 1", uri: "data:image/webp;base64,AA==", width: 800, height: 600 },
      { id: "asset_hero_2", name: "Hero 2", uri: "data:image/webp;base64,BB==", width: 800, height: 600 }
    ];

    const created = await runFlatDslBatches(doc, [
      {
        code: `#p1 photo "Hero" { url: "asset_hero_1"; fit: contain; }
#p2 photo "Second" { url: "asset:asset_hero_1"; width: 120px; height: 90px; }`
      }
    ]);
    expect(created.failedCount).toBe(0);
    expect(created.warnings.filter((w) => w.includes("unresolved asset"))).toEqual([]);
    const p1 = findElementById(getActivePage(created.doc).children, "p1") as unknown as {
      width: number;
      height: number;
      fills: Array<{ type: string; assetId?: string; fit?: string }>;
    };
    const p2 = findElementById(getActivePage(created.doc).children, "p2") as unknown as {
      fills: Array<{ type: string; assetId?: string }>;
    };
    expect(p1.width).toBe(400);
    expect(p1.height).toBe(300);
    expect(p1.fills[0]).toMatchObject({ type: "image", assetId: "asset_hero_1", fit: "contain" });
    expect(p2.fills[0]).toMatchObject({ type: "image", assetId: "asset_hero_1" });

    const swapped = await runFlatDslBatches(created.doc, [
      { code: `#p1 { assetId: "asset_hero_2"; }` }
    ]);
    expect(swapped.failedCount).toBe(0);
    const p1After = findElementById(getActivePage(swapped.doc).children, "p1") as unknown as {
      fills: Array<{ type: string; assetId?: string; fit?: string }>;
    };
    expect(p1After.fills[0]).toMatchObject({ type: "image", assetId: "asset_hero_2", fit: "contain" });

    const badText = await runFlatDslBatches(swapped.doc, [
      {
        code: `#t text "T" { content: "Hi"; color: #FFFFFF; }
#t { assetId: "asset_hero_2"; }`
      }
    ]);
    expect(badText.failedCount).toBe(1);
    expect(badText.failed[0]?.error).toContain("assetId");
  });
});

describe("Global CSS edge anchors, centering, recon.assets dedup, and component-candidate noise", () => {
  it("stretches left+right on flex absolute children and settles bottom after flex-hug height is measured", () => {
    const doc = buildDsl(
      createEmptyDocument(),
      `#card frame "Card" { width: 342px; height: 268px; overflow: hidden; children: #bot; }
#bot frame "Bot" in #card { position: absolute; left: 16px; right: 16px; bottom: 18px; display: flex; flex-direction: column; gap: 4px; children: #t; }
#t text "T" in #bot { content: "Hello world"; font-size: 20px; color: #FFFFFF; }`
    );
    const card = getActivePage(doc).children[0] as unknown as { children: DesignElement[] };
    const bot = card.children[0] as unknown as {
      x: number;
      y: number;
      width: number;
      height: number;
      sizing?: { width?: string; widthExpr?: string };
      constraints?: { horizontal?: string; vertical?: string };
    };
    expect(bot.x).toBe(16);
    expect(bot.width).toBe(310);
    expect(bot.sizing?.width).toBe("fixed");
    expect(bot.sizing?.widthExpr).toBe("calc(100% - 32px)");
    expect(bot.height).toBeGreaterThan(0);
    expect(Math.round((bot.y + bot.height) * 10) / 10).toBe(250);
    expect(bot.constraints).toMatchObject({ horizontal: "stretch", vertical: "bottom" });
    expect(geometryReport(doc).some((f) => f.kind === "clipped" && f.elementId === "bot")).toBe(false);
  });

  it("supports left/top 50% with translate(-50%, -50%) centering and keeps bottom-pinned height patches anchored", () => {
    const doc = buildDsl(
      createEmptyDocument(),
      `#stage frame "Stage" { width: 400px; height: 300px; children: #pill, #tab; }
#pill frame "Pill" in #stage { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 120px; height: 40px; background: #222222; }
#tab frame "Tab" in #stage { position: absolute; left: 0; bottom: 0; width: 400px; height: 60px; background: #111111; }`
    );
    const stage = getActivePage(doc).children[0] as unknown as { children: DesignElement[] };
    const pill = stage.children[0] as unknown as { x: number; y: number; constraints?: { horizontal?: string; vertical?: string } };
    expect(pill.x).toBe(140);
    expect(pill.y).toBe(130);
    expect(pill.constraints).toMatchObject({ horizontal: "center", vertical: "center" });

    const resized = buildDsl(doc, `#tab { height: 80px; }`);
    const tabAfter = (getActivePage(resized).children[0] as unknown as { children: DesignElement[] }).children[1];
    expect(tabAfter.y).toBe(220);
    expect(tabAfter.height).toBe(80);
  });

  it("shifts bottom/right anchored absolute children when a fit-content parent grows", () => {
    const doc = buildDsl(
      createEmptyDocument(),
      `#wrap frame "Wrap" { width: 300px; display: flex; flex-direction: column; children: #badge, #body; }
#badge rect "Badge" in #wrap { position: absolute; right: 12px; bottom: 12px; width: 40px; height: 24px; background: #FF0000; }
#body rect "Body" in #wrap { width: 300px; height: 200px; background: #222222; }`
    );
    const wrap = getActivePage(doc).children[0] as unknown as { height: number; children: DesignElement[] };
    expect(wrap.height).toBe(200);
    const badge = wrap.children[0];
    expect(badge.x).toBe(300 - 12 - 40);
    expect(badge.y).toBe(200 - 12 - 24);
  });

  it("warns when right/bottom/inset is used without position: absolute inside flex and hints scroll-behavior for fixed", () => {
    const nonAbs = sandboxApplyDslBlocks(
      createEmptyDocument(),
      compileFlatDsl(`#row frame "Row" { width: 300px; height: 100px; display: flex; children: #item; }
#item rect "Item" in #row { bottom: 10px; width: 40px; height: 40px; background: #333333; }`).blocks
    );
    expect(nonAbs.failedCount).toBe(1);
    expect(nonAbs.results.find((r) => !r.ok)?.error).toContain('position: "absolute"');

    const fixedPos = sandboxApplyDslBlocks(
      createEmptyDocument(),
      compileFlatDsl(`#bar frame "Bar" { position: fixed; width: 300px; height: 48px; background: #111111; }`).blocks
    );
    expect(fixedPos.failedCount).toBe(1);
    expect(fixedPos.results.find((r) => !r.ok)?.error).toContain("scroll-behavior");
  });

  it("deduplicates recon.assets and attaches usedBy layer references", () => {
    const doc = createEmptyDocument();
    doc.assets = [
      { id: "asset_dup", name: "Temple", uri: "data:image/webp;base64,AA==", width: 800, height: 600 },
      { id: "asset_dup", name: "Temple Copy", uri: "data:image/webp;base64,AA==" },
      { id: "asset_unused", name: "Unused", uri: "data:image/webp;base64,BB==" }
    ];
    doc.pages[0].children = [
      {
        id: "hero_img",
        type: "rect",
        name: "Hero Image",
        x: 0,
        y: 0,
        width: 200,
        height: 120,
        fills: [{ type: "image", assetId: "asset_dup", fit: "cover" }]
      }
    ] as unknown as DesignElement[];
    const recon = reconDocument(doc);
    expect(recon.assets).toHaveLength(2);
    const dup = recon.assets.find((a) => a.id === "asset_dup");
    expect(dup?.width).toBe(800);
    expect(dup?.usedBy).toEqual([{ id: "hero_img", name: "Hero Image" }]);
    const unused = recon.assets.find((a) => a.id === "asset_unused");
    expect(unused?.usedBy).toBeUndefined();
  });

  it("suppresses component-candidate noise on small decorative dot/primitive clusters", () => {
    const dotCol = (id: string, x: number) => ({
      id,
      type: "frame",
      name: `Col ${id}`,
      x,
      y: 0,
      width: 12,
      height: 48,
      children: [
        { id: `${id}_d1`, type: "ellipse", name: "D1", x: 0, y: 0, width: 6, height: 6 },
        { id: `${id}_d2`, type: "ellipse", name: "D2", x: 0, y: 12, width: 6, height: 6 },
        { id: `${id}_d3`, type: "ellipse", name: "D3", x: 0, y: 24, width: 6, height: 6 }
      ]
    });
    const doc = createEmptyDocument();
    doc.pages[0].children = [dotCol("dcol_4", 0), dotCol("dcol_6", 20)] as unknown as DesignElement[];
    expect(reuseSuggestions(doc)).toEqual([]);
  });

  it("rejects conflicting background/border/box-shadow: none alongside explicit fills/strokes/effects in the same block", () => {
    const conflictFill = compileFlatDsl(
      `#img { fills: [{"type":"image","assetId":"a1","fit":"cover"}]; background: none; }`
    );
    expect(conflictFill.diagnostics.some((d) => d.severity === "error" && d.message.includes("background: none"))).toBe(true);

    const conflictBefore = compileFlatDsl(
      `#img { background: none; fills: [{"type":"solid","color":"#FFFFFF"}]; }`
    );
    expect(conflictBefore.diagnostics.some((d) => d.severity === "error" && d.message.includes("fills"))).toBe(true);

    const conflictStroke = compileFlatDsl(
      `#box { strokes: [{"color":"#FFFFFF","width":1}]; border: none; }`
    );
    expect(conflictStroke.diagnostics.some((d) => d.severity === "error" && d.message.includes("strokes"))).toBe(true);
  });

  it("promotes fit: cover + crop to fit: crop in authored DSL patches without silently dropping crop", () => {
    const doc = createEmptyDocument();
    doc.assets = [{ id: "a1", name: "Photo", uri: "data:image/webp;base64,AA==", width: 800, height: 600 }];
    const built = buildDsl(
      doc,
      `#img rect "Img" { width: 300px; height: 200px; fills: [{"type":"image","assetId":"a1","fit":"cover","crop":{"x":-0.1,"y":-0.1,"scale":1.2}}]; }`
    );
    const img = getActivePage(built).children[0] as unknown as {
      fills?: Array<{ type: string; fit?: string; crop?: { x: number; y: number; scale: number } }>;
    };
    expect(img.fills?.[0]?.fit).toBe("crop");
    expect(img.fills?.[0]?.crop).toEqual({ x: -0.1, y: -0.1, scale: 1.2 });
  });
});
