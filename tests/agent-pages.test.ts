import { describe, it, expect } from "vitest";
import type { CheckReport } from "../src/core/check-report-core";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import { resolvePageExportBounds } from "../src/core/geometry/page-bounds";
import { resolveExportDocument } from "../src/core/export";
import { flattenLayout } from "../src/core/dsl/layout-flat";
import { normalizeRuntimeDocument } from "../src/plugins/_host";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import { previewStreamedOps } from "../src/plugins/agent/engine/stream-ops";

function makeDoc(): DesignDocument {
  const doc = createEmptyDocument();
  doc.pages = [
    {
      id: "page_1",
      name: "Home",
      canvas: { width: 1200, height: 800, unit: "px", background: { type: "solid", color: "#ffffff" } },
      children: [
        { id: "home_box", type: "frame", name: "Home Box", display: "flex", x: 0, y: 0, width: 120, height: 80, children: [] }
      ]
    },
    {
      id: "page_kit",
      name: "Components",
      canvas: { width: 1600, height: 900, unit: "px", background: { type: "solid", color: "#f5f5f5" } },
      children: [
        { id: "kit_box", type: "frame", name: "Kit Box", display: "flex", x: 5000, y: 0, width: 300, height: 200, children: [] }
      ]
    }
  ] as unknown as DesignDocument["pages"];
  doc.activePageId = "page_1";
  return doc;
}

function makeHost(doc: DesignDocument, overrides: Partial<PluginHostContext> = {}): PluginHostContext {
  return {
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
    dropTopLeft: () => ({ x: 0, y: 0 }),
    ...overrides
  } as PluginHostContext;
}

function makeExec(doc: DesignDocument, overrides: Partial<ToolExecContext> = {}): {
  exec: ToolExecContext;
  getDoc: () => DesignDocument;
  previews: DesignDocument[];
  touched: string[];
} {
  let current = doc;
  const previews: DesignDocument[] = [];
  const touched: string[] = [];
  const host = makeHost(doc);
  const exec: ToolExecContext = {
    host,
    selectedIds: new Set<string>(),
    beforeDoc: doc,
    getDoc: () => current,
    setDoc: (next) => {
      current = next;
      host.docRef.current = next;
    },
    tx: {
      preview: (next) => previews.push(next),
      commit: () => {},
      cancel: () => {}
    },
    markDirty: () => {},
    recordTouchedIds: (ids) => {
      for (const id of ids) touched.push(id);
    },
    ...overrides
  };
  return { exec, getDoc: () => current, previews, touched };
}

describe("agent multi-page tools", () => {
  it("apply_ops edits a non-active page by name or id and restores activePageId", async () => {
    const doc = makeDoc();
    const { exec, getDoc, previews, touched } = makeExec(doc);
    const byName = await executeAgentTool(
      "apply_ops",
      { pageId: "Components", ops: [{ op: "patch", targetId: "kit_box", props: { padding: 20 } }] },
      exec
    );
    expect(byName.ok).toBe(true);
    const byNameOutput = JSON.parse(byName.output) as { ok: boolean; applied: number };
    expect(byNameOutput.applied).toBe(1);
    expect(getDoc().activePageId).toBe("page_1");
    expect((getDoc().pages[1].children[0] as { padding?: number }).padding).toBe(20);
    expect((getDoc().pages[0].children[0] as { padding?: number }).padding).toBeUndefined();
    expect(previews.every((p) => p.activePageId === "page_1")).toBe(true);
    expect(touched).toContain("kit_box");

    const byId = await executeAgentTool(
      "apply_ops",
      { pageId: "page_kit", ops: [{ op: "patch", targetId: "kit_box", props: { gap: 8 } }] },
      exec
    );
    expect(byId.ok).toBe(true);
    expect(getDoc().activePageId).toBe("page_1");
    expect((getDoc().pages[1].children[0] as { gap?: number }).gap).toBe(8);
  });

  it("apply_ops on another page is atomic when one op fails", async () => {
    const doc = makeDoc();
    const { exec, getDoc } = makeExec(doc);
    const res = await executeAgentTool(
      "apply_ops",
      {
        pageId: "Components",
        ops: [
          { op: "patch", targetId: "kit_box", props: { padding: 24 } },
          { op: "patch", targetId: "missing_id", props: { padding: 10 } }
        ]
      },
      exec
    );
    expect(res.ok).toBe(false);
    const parsed = JSON.parse(res.output) as { ok: boolean; hint: string; sandboxRejected?: boolean };
    expect(parsed.ok).toBe(false);
    expect(parsed.hint.length).toBeGreaterThan(0);
    expect(parsed.sandboxRejected).toBe(true);
    expect(getDoc()).toBe(doc);
    expect(getDoc().activePageId).toBe("page_1");
    expect((getDoc().pages[1].children[0] as { padding?: number }).padding).toBeUndefined();
  });

  it("unknown pageId fails with hint and page list for every page-scoped tool", async () => {
    const doc = makeDoc();
    const captured: Array<Record<string, unknown>> = [];
    const host = makeHost(doc, {
      checkLive: async () => {
        captured.push({});
        return { ok: true, counts: { error: 0, warning: 0, info: 0 }, findings: [], repairs: [], lossyRepairs: 0, failReason: "" } as CheckReport;
      },
      exportCanvasPng: async (opts) => {
        captured.push(opts as Record<string, unknown>);
        return "data:image/png;base64,AAA";
      }
    });
    const { exec } = makeExec(doc, { host });
    for (const [name, args] of [
      ["apply_ops", { pageId: "Nope", ops: [{ op: "patch", targetId: "home_box", props: { padding: 8 } }] }],
      ["get_brief", { pageId: "Nope" }],
      ["inspect_node", { pageId: "Nope", id: "home_box" }],
      ["query_nodes", { pageId: "Nope", type: "frame" }],
      ["check_design", { pageId: "Nope" }],
      ["capture_preview", { pageId: "Nope" }]
    ] as Array<[string, Record<string, unknown>]>) {
      const res = await executeAgentTool(name, args, exec);
      expect(res.ok, name).toBe(false);
      const parsed = JSON.parse(res.output) as { error: string; hint: string; pages?: Array<{ id: string }> };
      expect(parsed.error, name).toContain("Nope");
      expect(parsed.hint, name).toContain("Home");
      expect(parsed.pages?.map((p) => p.id), name).toEqual(["page_1", "page_kit"]);
    }
    expect(captured).toEqual([]);
  });

  it("get_brief, query_nodes, and inspect_node scope to pageId", async () => {
    const doc = makeDoc();
    const { exec } = makeExec(doc);
    const brief = await executeAgentTool("get_brief", { pageId: "Components" }, exec);
    expect(brief.ok).toBe(true);
    const briefJson = JSON.parse(brief.output) as {
      activePage: { id: string };
      scopedPage?: { id: string };
      pages: Array<{ id: string; active?: boolean }>;
      outline: Array<{ id: string }>;
    };
    expect(briefJson.activePage.id).toBe("page_1");
    expect(briefJson.scopedPage?.id).toBe("page_kit");
    expect(briefJson.outline.map((n) => n.id)).toEqual(["kit_box"]);
    expect(briefJson.pages.find((p) => p.id === "page_1")?.active).toBe(true);
    expect(briefJson.pages.filter((p) => p.active).map((p) => p.id)).toEqual(["page_1"]);

    const listed = await executeAgentTool("query_nodes", { pageId: "page_kit", type: "frame" }, exec);
    expect(listed.ok).toBe(true);
    expect((JSON.parse(listed.output) as { nodes: Array<{ id: string }> }).nodes.map((n) => n.id)).toEqual(["kit_box"]);

    const defaultListed = await executeAgentTool("query_nodes", { type: "frame" }, exec);
    expect((JSON.parse(defaultListed.output) as { nodes: Array<{ id: string }> }).nodes.map((n) => n.id)).toEqual([
      "home_box"
    ]);

    const inspected = await executeAgentTool("inspect_node", { pageId: "Components", id: "kit_box" }, exec);
    expect(inspected.ok).toBe(true);
    expect((JSON.parse(inspected.output) as { page: string }).page).toBe("Components");

    const wrongPage = await executeAgentTool("inspect_node", { pageId: "Home", id: "kit_box" }, exec);
    expect(wrongPage.ok).toBe(false);
    expect((JSON.parse(wrongPage.output) as { hint: string }).hint).toContain("query_nodes");
  });

  it("remembers the page reached by @add-page/@page across edit_canvas calls and scopes read tools to it", async () => {
    const doc = makeDoc();
    const { exec, getDoc } = makeExec(doc);
    const first = await executeAgentTool(
      "edit_canvas",
      {
        dsl: [
          "@add-page 'Card Library' as #page_cards;",
          "#board frame 'Board' { width: 300px; height: 200px; }",
          "#card_1 frame 'Card 1' in #board { width: 120px; height: 80px; }"
        ].join("\n")
      },
      exec
    );
    expect(first.ok, first.output).toBe(true);
    const firstOut = JSON.parse(first.output) as { page?: { id: string; name: string } };
    expect(firstOut.page).toEqual({ id: "page_cards", name: "Card Library" });
    expect(getDoc().activePageId).toBe("page_1");

    const second = await executeAgentTool(
      "edit_canvas",
      { dsl: "#card_2 frame 'Card 2' in #board { width: 120px; height: 80px; }" },
      exec
    );
    expect(second.ok, second.output).toBe(true);
    const secondOut = JSON.parse(second.output) as { page?: { id: string; name: string } };
    expect(secondOut.page?.id).toBe("page_cards");
    const cardsPage = getDoc().pages.find((p) => p.id === "page_cards")!;
    const board = cardsPage.children.find((c) => c.id === "board") as { children?: Array<{ id: string }> };
    expect(board.children?.map((c) => c.id)).toEqual(["card_1", "card_2"]);

    const queried = await executeAgentTool("query_nodes", { type: "frame" }, exec);
    expect((JSON.parse(queried.output) as { nodes: Array<{ id: string }> }).nodes.map((n) => n.id)).toEqual([
      "board",
      "card_1",
      "card_2"
    ]);
    const brief = await executeAgentTool("get_brief", {}, exec);
    const briefJson = JSON.parse(brief.output) as {
      activePage: { id: string };
      scopedPage?: { id: string };
      pages: Array<{ id: string; active?: boolean }>;
    };
    expect(briefJson.activePage.id).toBe("page_1");
    expect(briefJson.scopedPage?.id).toBe("page_cards");
    expect(briefJson.pages.find((p) => p.active)?.id).toBe("page_1");

    const switched = await executeAgentTool(
      "edit_canvas",
      { dsl: "@page 'Home';\n#home_note frame 'Note' { width: 40px; height: 40px; opacity: 0.5; }" },
      exec
    );
    expect(switched.ok, switched.output).toBe(true);
    expect((JSON.parse(switched.output) as { page?: { id: string } }).page?.id).toBe("page_1");
    const homeNote = getDoc().pages[0].children.find((c) => c.id === "home_note") as { opacity?: number };
    expect(homeNote?.opacity).toBe(0.5);
    const afterSwitch = await executeAgentTool("edit_canvas", { dsl: "#home_note { opacity: 0.75; }" }, exec);
    expect(afterSwitch.ok, afterSwitch.output).toBe(true);
    expect((getDoc().pages[0].children.find((c) => c.id === "home_note") as { opacity?: number }).opacity).toBe(0.75);

    exec.setDoc({ ...getDoc(), activePageId: "page_kit" });
    const manualSwitch = await executeAgentTool("query_nodes", { type: "frame" }, exec);
    expect((JSON.parse(manualSwitch.output) as { nodes: Array<{ id: string }> }).nodes.map((n) => n.id)).toEqual([
      "kit_box"
    ]);
  });

  it("check_design and capture_preview respect pageId", async () => {
    const base = makeDoc();
    const kitBox = base.pages[1].children[0] as unknown as Record<string, unknown> & { children: unknown[] };
    kitBox.children = [{ id: "kit_overflow", type: "rect", x: 0, y: 0, width: 600, height: 40, fills: [{ type: "solid", color: "#ff0000" }] }];
    Object.assign(kitBox, flattenLayout({ mode: "flex", direction: "row" }));
    const doc = normalizeRuntimeDocument(base).document;
    let checkLiveCalls = 0;
    let capturedBounds: { x: number; y: number; width: number; height: number } | undefined;
    let capturedPageId: string | undefined;
    const shots: string[] = [];
    const host = makeHost(doc, {
      checkLive: async () => {
        checkLiveCalls += 1;
        return {
        ok: false,
        counts: { error: 1, warning: 1, info: 0 },
        repairs: [],
        lossyRepairs: 0,
        failReason: "",
        findings: [
          { source: "geometry", level: "error", elementId: "home_box", message: "home overflow" },
          { source: "ink", level: "warning", elementId: "kit_box", message: "kit ink" }
        ]
      };
      },
      exportCanvasPng: async (options) => {
        capturedBounds = options?.bounds;
        capturedPageId = options?.pageId;
        return "data:image/png;base64,AAA";
      }
    });
    const { exec } = makeExec(doc, {
      host,
      beforeDoc: createEmptyDocument(),
      onImageCaptured: (url) => shots.push(url)
    });

    const kitCheck = await executeAgentTool("check_design", { pageId: "Components", scope: "all" }, exec);
    expect(kitCheck.ok).toBe(true);
    expect(checkLiveCalls).toBe(0);
    const kitSummary = JSON.parse(kitCheck.output) as {
      errorCount: number;
      warningCount: number;
      inkSkipped?: string;
      findings: Array<{ elementId?: string; message: string; level: string; code?: string }>;
    };
    expect(kitSummary.errorCount).toBe(0);
    expect(kitSummary.warningCount).toBe(0);
    expect(kitSummary.inkSkipped).toBe("inactive-page");
    expect(kitSummary.findings.some((f) => Boolean(f.elementId?.startsWith("kit_")))).toBe(true);
    expect(
      kitSummary.findings.some(
        (f) => f.code === "ink-skipped-inactive-page" && f.level === "info" && f.message.includes("Components")
      )
    ).toBe(true);

    const kitSilent = await executeAgentTool("check_design", { pageId: "Components", scope: "all", ink: false }, exec);
    const kitSilentSummary = JSON.parse(kitSilent.output) as { findings: Array<{ code?: string }> };
    expect(kitSilentSummary.findings.some((f) => f.code === "ink-skipped-inactive-page")).toBe(false);

    const homeCheck = await executeAgentTool("check_design", { pageId: "Home", scope: "all" }, exec);
    expect(homeCheck.ok).toBe(false);
    expect(checkLiveCalls).toBe(1);
    const homeSummary = JSON.parse(homeCheck.output) as {
      errorCount: number;
      warningCount: number;
      inkSkipped?: string;
      findings: Array<{ elementId?: string }>;
    };
    expect(homeSummary.errorCount).toBe(1);
    expect(homeSummary.warningCount).toBe(0);
    expect(homeSummary.inkSkipped).toBeUndefined();
    expect(homeSummary.findings.map((f) => f.elementId)).toEqual(["home_box"]);

    const shot = await executeAgentTool("capture_preview", { pageId: "Components" }, exec);
    expect(shot.ok).toBe(true);
    expect(shots).toEqual(["data:image/png;base64,AAA"]);
    expect(capturedPageId).toBe("page_kit");
    expect(capturedBounds).toEqual(resolvePageExportBounds(doc, doc.pages[1]));
    expect(capturedBounds).not.toEqual(resolvePageExportBounds(doc, doc.pages[0]));
    capturedPageId = undefined;
    const shotByElement = await executeAgentTool("capture_preview", { elementId: "kit_box" }, exec);
    expect(shotByElement.ok).toBe(true);
    expect(capturedPageId).toBe("page_kit");
    expect(resolveExportDocument(doc, "Components")?.activePageId).toBe("page_kit");
    expect(resolveExportDocument(doc, "Home")?.activePageId).toBe("page_1");
    expect(resolveExportDocument(doc, "Missing")).toBeNull();
    expect(resolveExportDocument(doc)?.activePageId).toBe("page_1");
  });

  it("streamed op preview applies on the target page without switching active page", () => {
    const doc = makeDoc();
    const preview = previewStreamedOps(doc, [{ op: "patch", targetId: "kit_box", props: { padding: 16 } }], "Components");
    expect(preview).not.toBeNull();
    expect(preview!.doc.activePageId).toBe("page_1");
    expect((preview!.doc.pages[1].children[0] as { padding?: number }).padding).toBe(16);
    expect((preview!.doc.pages[0].children[0] as { padding?: number }).padding).toBeUndefined();

    const missing = previewStreamedOps(doc, [{ op: "patch", targetId: "kit_box", props: { padding: 16 } }], "Nope");
    expect(missing).toBeNull();
  });

  it("removes pages with @remove-page and guards non-empty, last, and referenced pages", async () => {
    const doc = makeDoc();
    doc.pages.push({
      id: "page_probe",
      name: "MCP Probe",
      canvas: { width: 1200, height: 800, unit: "px", background: { type: "solid", color: "#ffffff" } },
      children: []
    } as unknown as DesignDocument["pages"][number]);
    const { exec, getDoc } = makeExec(doc);

    const removedEmpty = await executeAgentTool("edit_canvas", { dsl: "@remove-page 'MCP Probe';" }, exec);
    expect(removedEmpty.ok, removedEmpty.output).toBe(true);
    expect(getDoc().pages.map((p) => p.id)).toEqual(["page_1", "page_kit"]);

    const refusedNonEmpty = await executeAgentTool("edit_canvas", { dsl: "@remove-page 'Components';" }, exec);
    expect(refusedNonEmpty.ok).toBe(false);
    expect(refusedNonEmpty.output).toContain("not empty");
    expect(getDoc().pages.map((p) => p.id)).toEqual(["page_1", "page_kit"]);

    const forced = await executeAgentTool("edit_canvas", { dsl: "@remove-page #page_kit force;" }, exec);
    expect(forced.ok, forced.output).toBe(true);
    expect(getDoc().pages.map((p) => p.id)).toEqual(["page_1"]);

    const refusedLast = await executeAgentTool("edit_canvas", { dsl: "@remove-page 'Home' force;" }, exec);
    expect(refusedLast.ok).toBe(false);
    expect(refusedLast.output).toContain("only page");

    const refDoc = makeDoc();
    refDoc.pages[1].children = [
      { id: "master_btn", type: "component", name: "Btn", x: 0, y: 0, width: 80, height: 32, children: [] } as never
    ];
    refDoc.pages[0].children = [
      { id: "inst_btn", type: "instance", name: "Btn", componentId: "master_btn", x: 0, y: 0, width: 80, height: 32 } as never
    ];
    const refRun = makeExec(refDoc);
    const refusedRef = await executeAgentTool("edit_canvas", { dsl: "@remove-page 'Components';" }, refRun.exec);
    expect(refusedRef.ok).toBe(false);
    expect(refusedRef.output).toContain("referenced from other pages");
    expect(refusedRef.output).toContain("inst_btn→master_btn");

    const activeRemoval = makeExec(makeDoc());
    const delActive = await executeAgentTool("edit_canvas", { dsl: "@remove-page 'Home' force;" }, activeRemoval.exec);
    expect(delActive.ok, delActive.output).toBe(true);
    expect(activeRemoval.getDoc().activePageId).toBe("page_kit");
  });

  it("returns ink metrics from inspect_node when includeInk is true", async () => {
    const doc = makeDoc();
    doc.pages[0].children = [
      { id: "home_text", type: "text", name: "Title", content: "Hello", x: 10, y: 20, width: 100, height: 40, style: { fontSize: 16, fontFamily: "Inter, sans-serif" } } as never
    ];
    doc.pages[1].children = [
      { id: "kit_text", type: "text", name: "Kit Title", content: "Kit", x: 0, y: 0, width: 100, height: 40, style: { fontSize: 16, fontFamily: "Inter, sans-serif" } } as never
    ];
    const sampleInk = {
      canvas: { x: 12, y: 28, width: 38, height: 14 },
      offset: { left: 2, top: 8, right: 60, bottom: 18 }
    };
    const host = makeHost(doc, {
      measureTextInk: async (id) => (id === "home_text" ? sampleInk : null)
    });
    const { exec } = makeExec(doc, { host });

    const defaultInspect = await executeAgentTool("inspect_node", { id: "home_text" }, exec);
    expect(defaultInspect.ok).toBe(true);
    expect(JSON.parse(defaultInspect.output).ink).toBeUndefined();

    const withInk = await executeAgentTool("inspect_node", { id: "home_text", includeInk: true }, exec);
    expect(withInk.ok).toBe(true);
    expect(JSON.parse(withInk.output).ink).toEqual(sampleInk);

    const inactiveInk = await executeAgentTool("inspect_node", { id: "kit_text", includeInk: true }, exec);
    expect(inactiveInk.ok).toBe(true);
    expect(JSON.parse(inactiveInk.output).inkSkipped).toBe("inactive-page");

    const unavailable = await executeAgentTool(
      "inspect_node",
      { id: "home_text", includeInk: true },
      makeExec(doc).exec
    );
    expect(unavailable.ok).toBe(true);
    expect(JSON.parse(unavailable.output).inkSkipped).toBe("unavailable");
  });

  it("does not hijack rememberedToolPage on @extract to another page and emits scopedPageNotice on remembered background page", async () => {
    const doc = makeDoc();
    const { exec, getDoc } = makeExec(doc);

    const extracted = await executeAgentTool(
      "edit_canvas",
      { dsl: "@extract #home_box as #master_home to 'Components';" },
      exec
    );
    expect(extracted.ok, extracted.output).toBe(true);

    const followUp = await executeAgentTool(
      "edit_canvas",
      { dsl: "#after_extract frame 'After' { width: 80px; height: 40px; }" },
      exec
    );
    expect(followUp.ok, followUp.output).toBe(true);
    expect(getDoc().pages[0].children.some((c) => c.id === "after_extract")).toBe(true);
    expect(getDoc().pages[1].children.some((c) => c.id === "after_extract")).toBe(false);

    const switchPage = await executeAgentTool(
      "edit_canvas",
      { dsl: "@page 'Components';\n#kit_extra frame 'Extra' { width: 60px; height: 60px; }" },
      exec
    );
    expect(switchPage.ok, switchPage.output).toBe(true);

    const rememberedBrief = await executeAgentTool("get_brief", {}, exec);
    expect(rememberedBrief.ok).toBe(true);
    const briefJson = JSON.parse(rememberedBrief.output) as { scopedPageNotice?: string };
    expect(briefJson.scopedPageNotice).toContain("Components");

    const rememberedQuery = await executeAgentTool("query_nodes", { type: "frame" }, exec);
    expect(rememberedQuery.ok).toBe(true);
    const queryJson = JSON.parse(rememberedQuery.output) as { scopedPageNotice?: string };
    expect(queryJson.scopedPageNotice).toContain("Components");
  });
});
