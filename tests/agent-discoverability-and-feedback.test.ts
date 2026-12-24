import { describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, DesignElement } from "../src/core/dsl/types";
import { reuseSuggestions } from "../src/core/component-suggestions";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { resolveDeclarativeAssetOps } from "../src/plugins/_shared/agent-core/asset-ops";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { buildLayoutWarnings } from "../src/plugins/agent/engine/layout-receipt";
import { AGENT_SYSTEM_PROMPT } from "../src/plugins/agent/engine/prompts";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-dsl";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";

describe("AI agent discoverability and feedback", () => {
  it("documents arcs, 3D perspective, patterns, effects, masking, icon forwarding, and instance coords in system prompt", () => {
    expect(AGENT_SYSTEM_PROMPT.length).toBeLessThan(4500);
    expect(AGENT_SYSTEM_PROMPT).toContain("ellipse");
    expect(AGENT_SYSTEM_PROMPT).toContain("sweep/start-angle/inner-radius/gap");
    expect(AGENT_SYSTEM_PROMPT).toContain("perspective");
    expect(AGENT_SYSTEM_PROMPT).toContain("rotateX/Y");
    expect(AGENT_SYSTEM_PROMPT).toContain("pattern");
    expect(AGENT_SYSTEM_PROMPT).toContain("liquid-glass");
    expect(AGENT_SYSTEM_PROMPT).toContain("isMask");
    expect(AGENT_SYSTEM_PROMPT).toContain("position/left/top/rotate");
    expect(AGENT_SYSTEM_PROMPT).toContain("world coords");
  });

  it("surfaces hidden capabilities via schema_lookup synonyms and snippets", () => {
    for (const q of ["arc", "sector", "donut", "ring"]) {
      const res = lookupSchema(q);
      expect(res.snippets.arc, q).toContain("sweep");
      expect(res.properties.some((p) => p.key === "sweep" && p.note?.includes("ellipse")), q).toBe(true);
    }
    for (const q of ["perspective", "3d", "tilt"]) {
      const res = lookupSchema(q);
      expect(res.snippets.transform, q).toContain("rotateX");
      expect(res.properties.some((p) => p.key === "perspective"), q).toBe(true);
    }
    expect(lookupSchema("hatch").snippets.pattern).toContain("diagonal-stripes");
    expect(lookupSchema("liquid glass").enums.effectTypes).toContain("liquid-glass");
    expect(lookupSchema("tear").enums.effectTypes).toContain("tear");
    expect(lookupSchema("mask").snippets.mask).toContain("isMask");
    expect(lookupSchema("linecap").snippets.stroke).toContain("cap");
    expect(lookupSchema("hover").snippets.interactions).toContain("hover");
  });

  it("forwards position, left, top, rotate, opacity, and strokeWidth on icon creation", async () => {
    const compiled = compileFlatDsl(
      `#ic_clip icon 'Clipboard' in #dial { icon: lucide:clipboard; size: 30px; color: #8C8F97; position: absolute; left: 382.6px; top: 127.4px; rotate: 45deg; opacity: 0.7; stroke-width: 1.5; }`
    );
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const op = compiled.blocks[0].ops[0];
    expect(op.op).toBe("insert-icon");
    expect(op.position).toBeUndefined();
    expect(op.elementProps).toEqual({ position: "absolute" });

    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "dial", type: "frame", name: "Dial", x: 0, y: 0, width: 540, height: 540, children: [] }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const fetchMock = vi.fn(async () => ({
      ok: true,
      text: async () =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4 H20 V20 H4 Z"/></svg>`,
      json: async () => ({
        prefix: "lucide",
        icons: { clipboard: { body: `<path fill="none" stroke="currentColor" stroke-width="2" d="M4 4 H20 V20 H4 Z"/>` } }
      })
    }));
    vi.stubGlobal("fetch", fetchMock);
    let resolved;
    try {
      resolved = await resolveDeclarativeAssetOps(doc, [op]);
    } finally {
      vi.unstubAllGlobals();
    }
    const inserted = resolved.ops[0] as { op: string; parentId?: string; element: Record<string, unknown> };
    expect(inserted.op).toBe("insert");
    expect(inserted.parentId).toBe("dial");
    expect(inserted.element.position).toBe("absolute");
    expect(inserted.element.left).toBe(382.6);
    expect(inserted.element.top).toBe(127.4);
    expect(inserted.element.rotate).toBe("45deg");
    expect(inserted.element.opacity).toBe(0.7);
    expect(inserted.element.strokes).toEqual([{ color: "#8C8F97", width: 1.5, cap: "round", join: "round" }]);

    const applied = applyOps(resolved.doc, resolved.ops);
    expect(applied.outcomes[0].ok).toBe(true);
    const dial = applied.doc.pages[0].children[0] as unknown as { children: DesignElement[] };
    const icon = dial.children[0] as unknown as Record<string, unknown>;
    expect(icon.id).toBe("ic_clip");
    expect(icon.position).toBe("absolute");
    expect(icon.x).toBe(382.6);
    expect(icon.y).toBe(127.4);
    expect(icon.rotation).toBe(45);
    expect(icon.opacity).toBe(0.7);
  });

  it("warns on no-op patches and reports local + world coords on instantiate", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "host",
        type: "frame",
        name: "Host",
        x: 100,
        y: 200,
        width: 400,
        height: 400,
        children: [
          {
            id: "box",
            type: "rect",
            name: "Box",
            x: 10,
            y: 20,
            width: 50,
            height: 50,
            opacity: 0.5,
            fills: [{ type: "solid", color: "#111111" }]
          }
        ]
      },
      { id: "master", type: "component", name: "Master", x: 0, y: 0, width: 40, height: 40, children: [] }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const noop = compileFlatDsl(`#box { opacity: 0.5; }`);
    const noopRes = sandboxApplyDslBlocks(doc, noop.blocks);
    expect(noopRes.ok).toBe(true);
    expect(noopRes.warnings.some((w) => w.includes("made no change"))).toBe(true);

    const inst = applyOps(doc, [{ op: "instantiate", componentId: "master", parentId: "host", position: { x: 150, y: 260 } }]);
    expect(inst.outcomes[0].ok).toBe(true);
    expect(inst.outcomes[0].detail).toContain("local (50, 60)");
    expect(inst.outcomes[0].detail).toContain("world (150, 260)");
  });

  it("supports batch crops in capture_preview", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "screen", type: "frame", name: "Screen", x: 100, y: 50, width: 800, height: 600, children: [] }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const captured: string[] = [];
    const exportCanvasPng = vi.fn(async ({ bounds }: { bounds: { x: number; y: number; width: number; height: number } }) => {
      return `data:image/png;base64,${bounds.x}_${bounds.y}_${bounds.width}x${bounds.height}`;
    });
    const ctx: ToolExecContext = {
      host: { exportCanvasPng } as unknown as ToolExecContext["host"],
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {},
      onImageCaptured: (url) => captured.push(url)
    };

    const res = await executeAgentTool(
      "capture_preview",
      {
        elementId: "screen",
        crops: [
          { x: 0, y: 0, width: 200, height: 100, label: "title" },
          { x: 200, y: 100, width: 300, height: 300, label: "dial" }
        ]
      },
      ctx
    );
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(res.output);
    expect(parsed.count).toBe(2);
    expect(parsed.crops.map((c: { label: string }) => c.label)).toEqual(["title", "dial"]);
    expect(captured).toHaveLength(2);
    expect(exportCanvasPng).toHaveBeenCalledTimes(2);
  });

  it("includes matching sibling ids and @extract/@swap hint in component-candidate", () => {
    const card = (id: string, x: number) => ({
      id,
      type: "frame",
      name: `Card ${id}`,
      x,
      y: 0,
      width: 120,
      height: 60,
      children: [
        { id: `${id}_i`, type: "rect", name: "Icon", x: 0, y: 0, width: 16, height: 16 },
        { id: `${id}_t`, type: "text", name: "Label", x: 20, y: 0, width: 80, height: 20, content: "Item" }
      ]
    });
    const doc = createEmptyDocument();
    doc.pages[0].children = [card("c1", 0), card("c2", 140), card("c3", 280), card("c4", 420)] as unknown as DesignDocument["pages"][0]["children"];
    const suggestions = reuseSuggestions(doc);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].code).toBe("component-candidate");
    expect(suggestions[0].message).toContain("#c2, #c3, #c4");
    expect(suggestions[0].message).toContain("@extract #c1 as #c1_master to 'Components'");
    expect(suggestions[0].message).toContain("@swap #c2 of #c1_master");

    const flexRow = (id: string, y: number, label: string, labelW: number) => ({
      id,
      type: "frame",
      name: `Row ${id}`,
      display: "flex",
      x: 0,
      y,
      width: 300,
      height: 44,
      children: [
        { id: `${id}_i`, type: "rect", name: "Icon", x: 0, y: 0, width: 20, height: 20 },
        { id: `${id}_t`, type: "text", name: "Label", x: 28, y: 0, width: labelW, height: 20, content: label },
        { id: `${id}_s`, type: "rect", name: "Spacer", x: 0, y: 0, width: 300 - labelW, height: 20, sizing: { width: "fill" } }
      ]
    });
    const flexDoc = createEmptyDocument();
    flexDoc.pages[0].children = [
      flexRow("r1", 0, "Short", 48),
      flexRow("r2", 52, "Much Longer Label", 142)
    ] as unknown as DesignDocument["pages"][0]["children"];
    const flexSuggestions = reuseSuggestions(flexDoc);
    expect(flexSuggestions).toHaveLength(1);
    expect(flexSuggestions[0].message).not.toContain("cannot be overridden");
    expect(flexSuggestions[0].message).not.toContain("fixed child sizes differ");

    const fixedDoc = createEmptyDocument();
    fixedDoc.pages[0].children = [
      {
        id: "f1",
        type: "frame",
        name: "Box 1",
        x: 0,
        y: 0,
        width: 200,
        height: 60,
        children: [
          { id: "f1_a", type: "rect", x: 0, y: 0, width: 80, height: 20 },
          { id: "f1_b", type: "rect", x: 90, y: 0, width: 40, height: 20 },
          { id: "f1_c", type: "text", x: 0, y: 30, width: 100, height: 20, content: "One" }
        ]
      },
      {
        id: "f2",
        type: "frame",
        name: "Box 2",
        x: 0,
        y: 80,
        width: 240,
        height: 60,
        children: [
          { id: "f2_a", type: "rect", x: 0, y: 0, width: 120, height: 20 },
          { id: "f2_b", type: "rect", x: 130, y: 0, width: 40, height: 20 },
          { id: "f2_c", type: "text", x: 0, y: 30, width: 100, height: 20, content: "Two" }
        ]
      }
    ] as unknown as DesignDocument["pages"][0]["children"];
    const fixedSuggestions = reuseSuggestions(fixedDoc);
    expect(fixedSuggestions).toHaveLength(1);
    expect(fixedSuggestions[0].message).toContain("sizeOverride: true");
  });

  it("returns accurate interactions/pattern snippets, projects CLI hints for in-app dsl-guide, and indexes document topic", async () => {
    const inter = lookupSchema("navigate");
    expect(inter.snippets.interactions).toContain('"frame"');
    expect(inter.snippets.interactions).not.toContain("targetId");

    const pat = lookupSchema("pattern");
    expect(pat.snippets.pattern).toContain('"tile"');
    expect(pat.snippets.pattern).toContain('"weight"');
    expect(pat.snippets.pattern).toContain('"foreground"');
    expect(pat.snippets.pattern).not.toContain("strokeWidth");

    const doc = createEmptyDocument();
    const ctx: ToolExecContext = {
      host: {} as unknown as ToolExecContext["host"],
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    };

    const docSec = await executeAgentTool("schema_lookup", { topic: "document" }, ctx);
    expect(docSec.ok).toBe(true);
    expect(JSON.parse(docSec.output).content).toContain("## Document Structure");

    const layoutSec = await executeAgentTool("schema_lookup", { topic: "layout" }, ctx);
    expect(layoutSec.ok).toBe(true);
    const layoutContent = JSON.parse(layoutSec.output).content as string;
    expect(layoutContent).not.toContain("./tools/fish schema");
    expect(layoutContent).toContain("schema_lookup");
  });

  it("supports cross-page inspect_node dsl, batch ids, query_nodes fontSizeMin/Max, and batch capture_preview elementIds", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "t_small", type: "text", name: "Small", x: 0, y: 0, width: 100, height: 20, content: "Small", style: { fontSize: 12 } },
      { id: "t_big", type: "text", name: "Big", x: 0, y: 30, width: 100, height: 40, content: "Big", style: { fontSize: 28 } }
    ] as unknown as DesignDocument["pages"][0]["children"];
    doc.pages.push({
      id: "page_2",
      name: "Components",
      canvas: { ...doc.canvas },
      children: [
        { id: "p2_card", type: "frame", name: "Card", x: 10, y: 20, width: 240, height: 120, children: [] }
      ] as unknown as DesignDocument["pages"][0]["children"]
    });

    const captured: string[] = [];
    const exportCanvasPng = vi.fn(async ({ bounds }: { bounds: { x: number; y: number; width: number; height: number } }) => {
      return `data:image/png;base64,${bounds.width}x${bounds.height}`;
    });
    const ctx: ToolExecContext = {
      host: { exportCanvasPng } as unknown as ToolExecContext["host"],
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {},
      onImageCaptured: (url) => captured.push(url)
    };

    const crossPage = await executeAgentTool("inspect_node", { id: "p2_card" }, ctx);
    expect(crossPage.ok).toBe(true);
    expect(JSON.parse(crossPage.output).dsl).toContain("#p2_card");

    const batchInspect = await executeAgentTool("inspect_node", { ids: ["t_small", "p2_card", "missing_id"] }, ctx);
    expect(batchInspect.ok).toBe(true);
    const batchParsed = JSON.parse(batchInspect.output);
    expect(batchParsed.count).toBe(2);
    expect(batchParsed.missing).toEqual(["missing_id"]);

    const fontRange = await executeAgentTool("query_nodes", { fontSizeMin: 20, fontSizeMax: 32 }, ctx);
    expect(fontRange.ok).toBe(true);
    expect(JSON.parse(fontRange.output).nodes.map((n: { id: string }) => n.id)).toEqual(["t_big"]);

    const batchCapture = await executeAgentTool("capture_preview", { elementIds: ["t_small", "p2_card"] }, ctx);
    expect(batchCapture.ok).toBe(true);
    expect(JSON.parse(batchCapture.output).count).toBe(2);
    expect(captured).toHaveLength(2);
  });

  it("includes actionable Flat DSL fix hints in layoutWarnings for overlap, off-parent, and non-active pages", () => {
    const doc = createEmptyDocument();
    doc.pages.push({
      id: "page_2",
      name: "Page 2",
      canvas: { ...doc.canvas },
      children: [
        {
          id: "card",
          type: "frame",
          name: "Card",
          x: 0,
          y: 0,
          width: 200,
          height: 100,
          children: [
            { id: "a", type: "rect", name: "A", x: 10, y: 10, width: 60, height: 40 },
            { id: "b", type: "rect", name: "B", x: 20, y: 20, width: 60, height: 40 },
            { id: "out", type: "rect", name: "Out", x: 300, y: 10, width: 40, height: 40 }
          ]
        }
      ] as unknown as DesignDocument["pages"][0]["children"]
    });
    const warnings = buildLayoutWarnings(doc, new Set(["a", "b", "out"]));
    expect(warnings.some((w) => w.startsWith("overlap:") && w.includes("display: flex on #card"))).toBe(true);
    expect(warnings.some((w) => w.startsWith("off-parent:") && w.includes("local to #card"))).toBe(true);
  });
});
