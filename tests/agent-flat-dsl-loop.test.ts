import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import type { DesignDocument, FrameElement } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { runCheckWith } from "../src/core/check-report-core";
import { normalizeRuntimeDocument } from "../src/core/dsl/normalize/runtime-document";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { AGENT_SYSTEM_PROMPT } from "../src/plugins/agent/engine/prompts";
import { FlatDslStreamScanner } from "../src/plugins/agent/engine/stream-dsl";
import { executeAgentTool } from "../src/plugins/agent/engine/tools";
import { NODE_BLOCK_TYPES } from "../src/plugins/_shared/agent-core/flat-dsl/types";
import { FLAT_DSL_AT_RULES } from "../src/plugins/_shared/agent-core/flat-dsl/grammar";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig } from "../src/plugins/agent/storage";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`));
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ finish_reason: "stop", delta: {} }] })}\n\n`));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } }
  );
}

function makeHost(initial: DesignDocument) {
  let doc = initial;
  const previews: DesignDocument[] = [];
  const docRef = { current: initial };
  const host: PluginHostContext = {
    ui: { Button: (() => null) as never, SegmentedControl: (() => null) as never, checkerboardStyle: {}, injectStyles: () => {} },
    docRef,
    primarySelected: null,
    selectedIds: new Set(),
    commitSnapshot: (d) => {
      doc = d;
      docRef.current = d;
    },
    beginTransaction: () => ({
      preview: (d) => {
        previews.push(d);
        docRef.current = d;
      },
      commit: (d) => {
        doc = d;
        docRef.current = d;
      },
      cancel: () => {
        docRef.current = doc;
      }
    }),
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    checkLive: async (opts) => runCheckWith(docRef.current, { geometry: opts?.geometry ?? true }, normalizeRuntimeDocument).report
  };
  return { host, previews, getDoc: () => doc };
}

describe("Phase 3 Flat DSL agent loop integration", () => {
  it("stays well inside system prompt length budget", () => {
    expect(AGENT_SYSTEM_PROMPT.length).toBeLessThanOrEqual(4500);
  });

  it("streams ```fish blocks with live preview, commits cleanly, and runs auto-check", async () => {
    const { host, previews, getDoc } = makeHost(createEmptyDocument());
    globalThis.fetch = (async () =>
      makeSseResponse([
        "Creating card:\n```fish\n",
        '#card frame "Card" { width: 200px; height: 120px; display: flex; flex-direction: column; background: #1A1C24; }\n',
        '#lbl text "Label" in #card { content: "Hi"; font-size: 16px; color: #FFFFFF; }\n',
        "```\nDone."
      ])) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings(),
      userPrompt: "Make a card",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      allowTextDslFences: true,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    expect(previews.length).toBeGreaterThan(0);
    const card = getActivePage(getDoc()).children.find((e) => e.id === "card") as FrameElement;
    expect(card).toBeDefined();
    expect(card.children[0].id).toBe("lbl");
    expect(res.traces.some((t) => t.tool === "flat_dsl" && t.status === "done")).toBe(true);
  });

  it("commits valid blocks on partial failure, preserves prompt cache prefix on retry, and succeeds on round 2", async () => {
    const { host, getDoc } = makeHost(createEmptyDocument());
    const sentBodies: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
    let round = 0;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
      round += 1;
      if (round === 1) {
        return makeSseResponse([
          '```fish\n#good frame "Good" { width: 120px; height: 80px; background: #112233; }\n#bad frame "Bad" { width: 120px; height: 80px; bogus: 1; }\n```'
        ]);
      }
      return makeSseResponse([
        '```fish\n#bad frame "Bad" { width: 120px; height: 80px; background: #445566; }\n```'
      ]);
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings(),
      userPrompt: "Build two boxes",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      allowTextDslFences: true,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[1].messages.slice(0, sentBodies[0].messages.length)).toEqual(sentBodies[0].messages);
    const ids = getActivePage(getDoc()).children.map((e) => e.id);
    expect(ids).toContain("good");
    expect(ids).toContain("bad");
  });

  it("mutates Page 2 via @page without switching active viewport page", async () => {
    const doc = createEmptyDocument();
    doc.pages.push({ id: "page_2", name: "Page 2", canvas: { ...doc.canvas }, children: [] });
    const { host, getDoc } = makeHost(doc);
    globalThis.fetch = (async () =>
      makeSseResponse([
        '```fish page="Page 2"\n#p2_card frame "P2 Card" { width: 180px; height: 100px; background: #223344; }\n```'
      ])) as typeof fetch;

    await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings(),
      userPrompt: "Add card on Page 2",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      allowTextDslFences: true,
      onUpdate: () => {}
    });

    const finalDoc = getDoc();
    expect(finalDoc.activePageId).toBe(doc.activePageId);
    expect(finalDoc.pages[0].children).toHaveLength(0);
    expect(finalDoc.pages[1].children.map((e) => e.id)).toEqual(["p2_card"]);
  });

  it("serves the Flat DSL syntax section with code-derived grammar tables", async () => {
    const doc = createEmptyDocument();
    const res = await executeAgentTool("schema_lookup", { topic: "syntax" }, {
      host: makeHost(doc).host,
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    });
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(res.output) as {
      topic: string;
      content: string;
      grammar?: { nodeTypes: string[]; atRules: string[]; blockForms: string[] };
    };
    expect(parsed.topic).toBe("syntax");
    expect(parsed.content).toContain("## Flat DSL");
    expect(parsed.grammar?.nodeTypes).toEqual([...NODE_BLOCK_TYPES]);
    expect(parsed.grammar?.atRules).toEqual([...FLAT_DSL_AT_RULES]);
    expect(parsed.grammar?.blockForms.length).toBeGreaterThan(5);
  });

  it("defaults inspect_node to Flat DSL format", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "hero", type: "frame", name: "Hero", x: 0, y: 0, width: 320, height: 180, fills: [{ type: "solid", color: "#112233" }], children: [] } as FrameElement
    ];
    const res = await executeAgentTool("inspect_node", { id: "hero" }, {
      host: makeHost(doc).host,
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    });
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(res.output) as { dsl: string; css?: unknown };
    expect(parsed.dsl).toContain('#hero frame "Hero"');
    expect(parsed.css).toBeUndefined();
  });

  it("ignores apostrophes inside comments and handles newline-terminated @page in FlatDslStreamScanner", () => {
    const scanner = new FlatDslStreamScanner();
    const blocks = scanner.feed([
      "```fish\n",
      "// user's header comment\n",
      "/* don't break on quotes */\n",
      '@page "Page 2"\n',
      '#hdr frame "Header" { width: 390px; height: 64px; }\n',
      "```\n"
    ].join(""));
    expect(blocks).toHaveLength(1);
    expect(blocks[0].page).toBe("Page 2");
    expect(blocks[0].source).toContain('#hdr frame "Header"');
  });

  it("does not mutate canvas from plain-text ```fish fences by default and preserves TranscriptSource", async () => {
    const { host, previews, getDoc } = makeHost(createEmptyDocument());
    globalThis.fetch = (async () =>
      makeSseResponse([
        'Here is an example:\n```fish\n#example frame "Example" { width: 120px; height: 80px; }\n```\nHope that helps.'
      ])) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings(),
      userPrompt: "Show me an example of Flat DSL",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    expect(res.mutated).toBe(false);
    expect(previews).toHaveLength(0);
    expect(getActivePage(getDoc()).children).toHaveLength(0);
    expect(res.transcript.messages.map((m) => m.source)).toEqual(["user", "runtime-context", "assistant"]);
  });
});
