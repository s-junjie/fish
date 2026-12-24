import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext, PluginTransactionHandle } from "../src/core/plugins/plugin-contract";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import { runMcpToolCall } from "../src/plugins/agent/transport/mcp-tool-runner";

function makeExec(initial: DesignDocument) {
  let current = initial;
  const host = {
    docRef: {
      get current() {
        return current;
      }
    },
    selectedIds: new Set<string>()
  } as unknown as PluginHostContext;
  const exec: ToolExecContext = {
    host,
    selectedIds: new Set<string>(),
    beforeDoc: initial,
    getDoc: () => current,
    setDoc: (next) => {
      current = next;
    },
    tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
    markDirty: () => {}
  };
  return exec;
}

function makeMcpHost(initial: DesignDocument): PluginHostContext {
  let current = initial;
  const tx: PluginTransactionHandle = {
    preview: () => {},
    commit: (next) => {
      current = next;
    },
    cancel: () => {}
  };
  return {
    ui: {
      Button: (() => null) as unknown as PluginHostContext["ui"]["Button"],
      SegmentedControl: (() => null) as unknown as PluginHostContext["ui"]["SegmentedControl"],
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef: {
      get current() {
        return current;
      },
      set current(next) {
        current = next;
      }
    },
    primarySelected: null,
    selectedIds: new Set<string>(),
    commitSnapshot: (next: DesignDocument) => {
      current = next;
    },
    beginTransaction: () => tx,
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 })
  } as unknown as PluginHostContext;
}

describe("layout feedback prevention", () => {
  it("gives valid object/property guidance when sizing is passed as a string", async () => {
    const exec = makeExec(createEmptyDocument());
    const bad = await executeAgentTool(
      "edit_canvas",
      { dsl: `#s frame 'S' { width: 300px; display: flex; }\n#t rect 'T' in #s { width: 100px; height: 20px; sizing: "max-content"; }` },
      exec
    );
    const badOut = JSON.parse(bad.output);
    expect(badOut.ok).toBe(false);
    const msg = String(badOut.failed[0].error);
    expect(msg).toContain("expected an object");
    expect(msg).not.toContain("fill hug");
    expect(msg).not.toContain('expected "fill"');

    const good = await executeAgentTool(
      "edit_canvas",
      { dsl: `#s2 frame 'S2' { width: 300px; display: flex; }\n#t2 text 'T2' in #s2 { content: 'Hi'; font: 16px Inter, sans-serif; sizing: {"width":"max-content"}; }` },
      exec
    );
    expect(JSON.parse(good.output).ok).toBe(true);
  });

  it("points horizontal row overflow at width, not height: fit-content", async () => {
    const exec = makeExec(createEmptyDocument());
    const res = await executeAgentTool(
      "edit_canvas",
      {
        dsl: `#s frame 'Row' side-by-side { width: 300px; display: flex; flex-direction: row; gap: 16px; }\n#a rect 'A' in #s { width: 200px; height: 40px; }\n#b rect 'B' in #s { width: 200px; height: 40px; }`
      },
      exec
    );
    const out = JSON.parse(res.output);
    const overflowLine = (out.layoutWarnings ?? []).find((w: string) => w.startsWith("overflow:"));
    expect(overflowLine).toBeTruthy();
    expect(overflowLine).toContain("width: fill");
    expect(overflowLine).not.toContain("height: fit-content");
  });

  it("points vertically clipped text at height/overflow, not width: max-content", async () => {
    const exec = makeExec(createEmptyDocument());
    const res = await executeAgentTool(
      "edit_canvas",
      {
        dsl: `#s frame 'Box' side-by-side { width: 200px; height: 80px; display: flex; flex-direction: column; overflow: hidden; }\n#t text 'T' in #s { content: 'Line one two three four five six seven eight nine ten eleven twelve thirteen'; font: 16px Inter, sans-serif; width: fill; }`
      },
      exec
    );
    const out = JSON.parse(res.output);
    const clippedLine = (out.layoutWarnings ?? []).find((w: string) => w.startsWith("clipped:"));
    expect(clippedLine).toBeTruthy();
    expect(clippedLine).toContain("overflow: visible");
    expect(clippedLine).not.toContain("width: max-content");
  });

  it("explains that in belongs in the header when written inside braces", async () => {
    const exec = makeExec(createEmptyDocument());
    const bad = await executeAgentTool(
      "edit_canvas",
      { dsl: `#s frame 'S' { width: 300px; height: 200px; display: flex; }\n#t rect 'T' { in: #s; width: 20px; height: 20px; }` },
      exec
    );
    const badOut = JSON.parse(bad.output);
    expect(badOut.ok).toBe(false);
    expect(String(badOut.failed[0].error)).toContain("in #parent");
  });
});

describe("MCP page memory isolation", () => {
  it("keeps page memory for one MCP client and clears it on client switch", async () => {
    const doc = createEmptyDocument();
    const p2 = "page_second";
    doc.pages.push({ ...doc.pages[0], id: p2, name: "Second", children: [] });
    const host = makeMcpHost(doc);

    const edit = await runMcpToolCall(
      host,
      "edit_canvas",
      { pageId: p2, dsl: `#a rect 'A' { width: 20px; height: 20px; }` },
      "agentA"
    );
    expect(edit.ok).toBe(true);

    const qA = await runMcpToolCall(host, "query_nodes", { fields: ["id"] }, "agentA");
    const qaParsed = JSON.parse(qA.output);
    expect(qaParsed.nodes.some((n: { id: string }) => n.id === "a")).toBe(true);

    const qB = await runMcpToolCall(host, "query_nodes", { fields: ["id"] }, "agentB");
    const qbParsed = JSON.parse(qB.output);
    expect(qbParsed.nodes.some((n: { id: string }) => n.id === "a")).toBe(false);
  });
});
