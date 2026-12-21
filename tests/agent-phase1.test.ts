import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig, type ByokConfig } from "../src/plugins/agent/storage";
import { fetchAvailableModels, pickDefaultModel } from "../src/plugins/agent/transport/models";
import { streamChatCompletion } from "../src/plugins/agent/transport/adapters";
import { sandboxApplyOps } from "../src/plugins/agent/engine/sandbox-commit";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of events) controller.enqueue(encoder.encode(chunk));
      controller.close();
    }
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function makeDoc(): DesignDocument {
  const doc = createEmptyDocument();
  doc.pages[0].children = [
    {
      id: "box1",
      type: "frame",
      name: "Card",
      x: 0,
      y: 0,
      width: 300,
      height: 180,
      display: "flex",
      "flex-direction": "column",
      gap: 8,
      padding: 16,
      fills: [{ type: "solid", color: "#181818" }],
      children: [
        {
          id: "title1",
          type: "text",
          name: "Title",
          x: 16,
          y: 16,
          width: 200,
          height: 24,
          content: "Hello",
          style: { fontFamily: "Inter, sans-serif", fontSize: 16, fontWeight: 600 },
          fills: [{ type: "solid", color: "#ECF3F8" }]
        }
      ]
    }
  ];
  return doc;
}

function makeHost(doc: DesignDocument) {
  const docRef = { current: doc };
  const previews: DesignDocument[] = [];
  const commits: DesignDocument[] = [];
  let cancels = 0;

  const host: PluginHostContext = {
    ui: {
      Button: (() => null) as never,
      SegmentedControl: (() => null) as never,
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef,
    primarySelected: null,
    selectedIds: new Set(["box1"]),
    commitSnapshot: (d) => {
      docRef.current = d;
      commits.push(d);
    },
    beginTransaction: () => ({
      preview: (d) => {
        docRef.current = d;
        previews.push(d);
      },
      commit: (d) => {
        docRef.current = d;
        commits.push(d);
      },
      cancel: () => {
        cancels += 1;
      }
    }),
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    checkLive: async () => ({
      ok: true,
      counts: { error: 0, warning: 0, info: 0 },
      repairs: [],
      lossyRepairs: 0,
      findings: [],
      failReason: ""
    })
  };

  return { host, previews, commits, getCancels: () => cancels };
}

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("Phase 1 BYOK models & SSE adapters", () => {
  it("fetches, filters non-chat models, and annotates OpenRouter models", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: "openai/text-embedding-3-small", name: "Embed" },
            { id: "openai/whisper-1", name: "Whisper" },
            { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash", architecture: { input_modalities: ["text", "image"] } },
            { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", architecture: { input_modalities: ["text", "image"] } }
          ]
        }),
        { status: 200 }
      )) as typeof fetch;

    const models = await fetchAvailableModels({
      provider: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "sk-or-test"
    });
    expect(models.map((m) => m.id)).toEqual(["anthropic/claude-sonnet-4", "google/gemini-2.5-flash"]);
    expect(models[0].vision).toBe(true);
    expect(models[1].vision).toBe(true);

    expect(pickDefaultModel(models)).toBe("anthropic/claude-sonnet-4");
  });

  it("treats OpenAI-compatible models like DeepSeek as vision-capable unless explicitly text-only", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: "deepseek-ai/DeepSeek-V3.2" },
            { id: "text-only/model", architecture: { input_modalities: ["text"] } }
          ]
        }),
        { status: 200 }
      )) as typeof fetch;

    const models = await fetchAvailableModels({
      provider: "custom",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test"
    });
    const deepseek = models.find((m) => m.id === "deepseek-ai/DeepSeek-V3.2");
    const textOnly = models.find((m) => m.id === "text-only/model");
    expect(deepseek?.vision).toBe(true);
    expect(textOnly?.vision).toBe(false);
  });

  it("fetches Gemini models filtering out embedding models", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          models: [
            { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
            { name: "models/gemini-2.5-flash", displayName: "Gemini 2.5 Flash", supportedGenerationMethods: ["generateContent"] }
          ]
        }),
        { status: 200 }
      )) as typeof fetch;

    const models = await fetchAvailableModels({
      provider: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "AIza-test"
    });
    expect(models.map((m) => m.id)).toEqual(["gemini-2.5-flash"]);
  });

  it("streams OpenAI-compatible text and tool_calls chunks", async () => {
    globalThis.fetch = (async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"Updating "}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"apply_ops","arguments":"{\\"ops\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"[]}"}}]}}]}\n\n',
        "data: [DONE]\n\n"
      ])) as typeof fetch;

    let text = "";
    const res = await streamChatCompletion(
      {
        provider: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-or-test",
        model: "anthropic/claude-sonnet-4",
        systemPrompt: "sys",
        messages: [{ role: "user", content: "hi" }],
        tools: []
      },
      (d) => {
        text += d;
      }
    );
    expect(text).toBe("Updating ");
    expect(res.toolCalls).toEqual([{ id: "c1", name: "apply_ops", arguments: { ops: [] } }]);
  });

  it("streams Anthropic tool_use blocks", async () => {
    globalThis.fetch = (async () =>
      sseResponse([
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"query_nodes"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"type\\":\\"text\\"}"}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n'
      ])) as typeof fetch;

    const res = await streamChatCompletion(
      {
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-ant-test",
        model: "claude-sonnet-4",
        systemPrompt: "sys",
        messages: [{ role: "user", content: "find text" }],
        tools: []
      },
      () => {}
    );
    expect(res.toolCalls).toEqual([{ id: "tu_1", name: "query_nodes", arguments: { type: "text" } }]);
  });
});

describe("Phase 1 sandbox & single-transaction agent loop", () => {
  it("rejects invalid props in sandbox without mutating document", () => {
    const doc = makeDoc();
    const bad = sandboxApplyOps(doc, [{ op: "patch", targetId: "box1", props: { badProp: 42 } }]);
    expect(bad.ok).toBe(false);
    expect(bad.doc).toBe(doc);
  });

  it("uses the configured model directly, recovers from sandbox rejection, and commits once", async () => {
    const doc = makeDoc();
    const { host, previews, commits, getCancels } = makeHost(doc);
    const seenModels: string[] = [];
    let callNum = 0;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { model: string };
      seenModels.push(body.model);
      callNum += 1;
      if (callNum === 1) {
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"box1\\",\\"props\\":{\\"notAProp\\":1}}]}"}}]}}]}\n\n',
          "data: [DONE]\n\n"
        ]);
      }
      if (callNum === 2) {
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c2","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"box1\\",\\"props\\":{\\"padding\\":24,\\"gap\\":12}}]}"}}]}}]}\n\n',
          "data: [DONE]\n\n"
        ]);
      }
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"Updated @box1 spacing."}}]}\n\n',
        "data: [DONE]\n\n"
      ]);
    }) as typeof fetch;

    const cfg: ByokConfig = {
      ...defaultByokConfig(),
      apiKey: "sk-or-test",
      model: "anthropic/claude-sonnet-4",
      modelsCache: [
        { id: "anthropic/claude-sonnet-4", label: "Claude Sonnet 4", vision: true },
        { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", vision: true }
      ]
    };

    const result = await runAgentTurn({
      host,
      config: cfg,
      strings: getStrings("en"),
      history: [],
      userPrompt: "Tighten spacing",
      selectedIds: new Set(["box1"]),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(seenModels.every((m) => m === "anthropic/claude-sonnet-4")).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.mutated).toBe(true);
    expect(previews.length).toBeGreaterThanOrEqual(1);
    expect(commits.length).toBe(1);
    expect(getCancels()).toBe(0);
    expect(result.traces.some((t) => t.tool === "check_design" && t.status === "done")).toBe(true);
  });

  it("cancels transaction on network error so canvas is never polluted", async () => {
    const doc = makeDoc();
    const { host, commits, getCancels } = makeHost(doc);

    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;

    const cfg: ByokConfig = {
      ...defaultByokConfig(),
      apiKey: "sk-or-test",
      model: "anthropic/claude-sonnet-4",
      modelsCache: [{ id: "anthropic/claude-sonnet-4", label: "Claude Sonnet 4", vision: true }]
    };

    const res = await runAgentTurn({
      host,
      config: cfg,
      strings: getStrings("en"),
      history: [],
      userPrompt: "Change color",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.mutated).toBe(false);
    expect(res.error).toContain("Failed to fetch");
    expect(commits.length).toBe(0);
    expect(getCancels()).toBe(1);
  });
});
