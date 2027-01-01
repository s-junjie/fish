import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { AGENT_SYSTEM_PROMPT, MCP_SYSTEM_INSTRUCTIONS } from "../src/plugins/agent/engine/prompts";
import { AGENT_TOOLS, executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import { getStrings } from "../src/plugins/agent/i18n";

const ROOT = path.resolve(__dirname, "..");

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

function makeExec(overrides: Partial<PluginHostContext> = {}): ToolExecContext {
  const doc = createEmptyDocument();
  doc.pages = [
    {
      id: "page_1",
      name: "Home",
      canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#ffffff" } },
      children: [
        { id: "box_1", type: "frame", name: "Box", x: 0, y: 0, width: 120, height: 80, children: [] }
      ]
    }
  ] as unknown as DesignDocument["pages"];
  doc.activePageId = "page_1";
  const host = makeHost(doc, overrides);
  return {
    host,
    selectedIds: new Set<string>(),
    beforeDoc: doc,
    getDoc: () => doc,
    setDoc: () => {},
    tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
    markDirty: () => {}
  };
}

function parseFailure(output: string): { ok: boolean; error: string; hint: string; pages?: unknown[] } {
  const parsed = JSON.parse(output) as { ok: boolean; error: string; hint: string; pages?: unknown[] };
  return parsed;
}

describe("agent tool contracts", () => {
  it("gives every tool a four-part description and described parameters", () => {
    expect(AGENT_TOOLS.map((t) => t.name).sort()).toEqual([
      "capture_preview",
      "check_design",
      "edit_canvas",
      "get_brief",
      "import_svg",
      "inspect_node",
      "manage_comments",
      "query_nodes",
      "read_code_component",
      "schema_lookup",
      "write_code_component"
    ]);
    for (const tool of AGENT_TOOLS) {
      expect(tool.description, tool.name).toContain("Purpose:");
      expect(tool.description, tool.name).toContain("When:");
      expect(tool.description, tool.name).toContain("Don't:");
      expect(tool.description, tool.name).toContain("Returns:");
      const props = ((tool.parameters as { properties?: Record<string, { description?: string; type?: string }> }).properties ?? {});
      for (const [key, prop] of Object.entries(props)) {
        expect(typeof prop.description === "string" && prop.description.trim().length > 0, `${tool.name}.${key}`).toBe(true);
        expect(typeof prop.type === "string", `${tool.name}.${key}`).toBe(true);
      }
    }
  });

  it("exposes pageId on every page-scoped tool", () => {
    for (const name of ["edit_canvas", "import_svg", "get_brief", "inspect_node", "query_nodes", "check_design", "capture_preview"]) {
      const tool = AGENT_TOOLS.find((t) => t.name === name)!;
      const props = (tool.parameters as { properties?: Record<string, { description?: string }> }).properties ?? {};
      expect(props.pageId?.description, name).toBeTruthy();
    }
  });

  it("returns an error plus actionable hint for every failure branch", async () => {
    const basic = makeExec();
    const noBridgeHost = makeExec({ comments: undefined });
    const withCommentBridge = makeExec({
      comments: {
        getDocument: () => ({ version: "0.1", threads: [] }),
        reply: () => {},
        resolve: () => {}
      }
    });
    const cases: Array<[string, Record<string, unknown>, ToolExecContext]> = [
      ["edit_canvas", { dsl: "" }, basic],
      ["edit_canvas", { dsl: "#a frame {}", pageId: "Nope" }, basic],
      ["apply_ops", { ops: [] }, basic],
      ["apply_ops", { ops: [{ op: "patch", targetId: "box_1", props: { padding: 8 } }], pageId: "Nope" }, basic],
      ["inspect_node", {}, basic],
      ["inspect_node", { id: "missing_id" }, basic],
      ["query_nodes", { pageId: "Nope" }, basic],
      ["get_brief", { pageId: "Nope" }, basic],
      ["check_design", {}, makeExec({ checkLive: undefined })],
      ["check_design", { pageId: "Nope" }, makeExec({ checkLive: async () => ({ ok: true, counts: { error: 0, warning: 0, info: 0 }, findings: [], repairs: [], lossyRepairs: 0, failReason: "" }) as never })],
      ["capture_preview", {}, makeExec({ exportCanvasPng: undefined })],
      ["capture_preview", { elementId: "missing_id" }, makeExec({ exportCanvasPng: async () => "data:image/png;base64,AAA" })],
      ["capture_preview", { pageId: "Nope" }, makeExec({ exportCanvasPng: async () => "data:image/png;base64,AAA" })],
      ["manage_comments", { action: "reply" }, withCommentBridge],
      ["manage_comments", { action: "bogus" }, withCommentBridge],
      ["schema_lookup", { topic: "does-not-exist" }, basic],
      ["not_a_tool", {}, basic]
    ];
    for (const [name, args, exec] of cases) {
      const res = await executeAgentTool(name, args, exec);
      expect(res.ok, `${name} ${JSON.stringify(args)}`).toBe(false);
      const parsed = parseFailure(res.output);
      expect(parsed.ok, name).toBe(false);
      expect(typeof parsed.error === "string" && parsed.error.length > 0, `${name} error`).toBe(true);
      expect(typeof parsed.hint === "string" && parsed.hint.length > 0, `${name} hint`).toBe(true);
    }
    const missingBridge = await executeAgentTool("manage_comments", { action: "list" }, noBridgeHost);
    expect(missingBridge.ok).toBe(false);
    expect(parseFailure(missingBridge.output).hint).toBeTruthy();
  });

  it("keeps prompt, get_brief wording, MCP instructions, and user-facing strings in sync", () => {
    expect(AGENT_SYSTEM_PROMPT).not.toContain("without calling `get_brief`");
    expect(AGENT_SYSTEM_PROMPT).toContain("## Untrusted data");
    expect(MCP_SYSTEM_INSTRUCTIONS).toContain("list_open_documents");
    expect(MCP_SYSTEM_INSTRUCTIONS).toContain("## Untrusted data");
    expect(JSON.stringify(AGENT_TOOLS).length).toBeLessThanOrEqual(10500);
    const strings = getStrings("en");
    expect(strings.doneDefault).toBeTruthy();
    expect(strings.sandboxRejected).toBeTruthy();
    const loopSource = fs.readFileSync(path.join(ROOT, "src/plugins/agent/engine/agent-loop.ts"), "utf8");
    const summarySource = fs.readFileSync(path.join(ROOT, "src/plugins/agent/engine/step-summary.ts"), "utf8");
    expect(loopSource).not.toContain('|| "Done."');
    expect(summarySource).not.toContain('"sandbox rejected"');
    expect(summarySource).not.toContain("match(es)");
    expect(summarySource).not.toContain("op(s) applied");
    expect(summarySource).not.toContain("err ·");
    expect(loopSource).toContain("strings.doneDefault");
    expect(summarySource).toContain("strings.sandboxRejected");
    expect(summarySource).toContain("strings.stepMatches");
    expect(summarySource).toContain("strings.dslAppliedSummary");
    expect(summarySource).toContain("strings.stepCheckCounts");
    expect(summarySource).toContain("strings.stepOk");
  });
});
