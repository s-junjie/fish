import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { executeAgentTool } from "../src/plugins/agent/engine/tools";
import { validatePreviewDoc } from "../src/plugins/agent/engine/sandbox-commit";
import { resolveHtmlAssetsInOps } from "../src/plugins/agent/engine/asset-resolver";
import { streamChatCompletion } from "../src/plugins/agent/transport/adapters";
import { streamSse } from "../src/plugins/agent/transport/sse-client";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig, type ByokConfig } from "../src/plugins/agent/storage";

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
  const commits: DesignDocument[] = [];
  const previews: DesignDocument[] = [];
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
    selectedIds: new Set(),
    commitSnapshot: (d) => {
      commits.push(d);
      docRef.current = d;
    },
    beginTransaction: () => ({
      preview: (d) => {
        previews.push(d);
        docRef.current = d;
      },
      commit: (d) => {
        commits.push(d);
        docRef.current = d;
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
  return { host, commits, previews, getCancels: () => cancels };
}

function config(): ByokConfig {
  return {
    ...defaultByokConfig(),
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "sk-test",
    model: "gpt-4o",
    modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }]
  };
}

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("agent efficiency and recovery", () => {
  it("keeps completed edits when a later round fails and records a turn summary", async () => {
    const doc = makeDoc();
    const { host, commits, getCancels } = makeHost(doc);
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        return new Response(
          [
            'data: {"choices":[{"delta":{"content":"Applying spacing.","tool_calls":[{"index":0,"id":"c1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"box1\\",\\"props\\":{\\"padding\\":24}}]}"}}]}}]}\n\n',
            "data: [DONE]\n\n"
          ].join(""),
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(JSON.stringify({ error: { message: "bad request" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: config(),
      strings: getStrings("en"),
      history: [],
      userPrompt: "Increase padding",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.mutated).toBe(true);
    expect(res.error).toContain("HTTP 400: bad request");
    expect(getCancels()).toBe(0);
    expect(commits.length).toBe(1);
    expect((commits[0].pages[0].children[0] as { padding?: number }).padding).toBe(24);
    expect(res.turnSummary).toContain("box1");
  });

  it("injects prior turn summaries into the next request", async () => {
    const doc = makeDoc();
    const { host } = makeHost(doc);
    let captured = "";
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      captured = String(init?.body ?? "");
      return new Response(JSON.stringify({ error: { message: "stop" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;

    await runAgentTurn({
      host,
      config: config(),
      strings: getStrings("en"),
      history: [
        { id: "u1", role: "user", content: "Make card wider", createdAt: 1 },
        {
          id: "a1",
          role: "assistant",
          content: "Updated the card.",
          createdAt: 2,
          turnSummary: "modified: box1"
        }
      ],
      userPrompt: "Now change its color",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    const body = JSON.parse(captured) as { messages: Array<{ role: string; content: string }> };
    const assistant = body.messages.find((m) => m.role === "assistant");
    expect(assistant?.content).toContain("<turn_record>modified: box1</turn_record>");
  });

  it("returns compact apply_ops results without inline live check", async () => {
    const doc = makeDoc();
    const { host } = makeHost(doc);
    let current = doc;
    const res = await executeAgentTool(
      "apply_ops",
      { ops: [{ op: "patch", targetId: "box1", props: { padding: 24 } }] },
      {
        host,
        selectedIds: new Set(),
        getDoc: () => current,
        setDoc: (next) => {
          current = next;
        },
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      }
    );
    const parsed = JSON.parse(res.output) as {
      ok: boolean;
      applied: number;
      outcomes: Array<Record<string, unknown>>;
      check?: { errorCount: number; warningCount: number };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.applied).toBe(1);
    expect(parsed.outcomes.length).toBe(1);
    expect(parsed.outcomes[0].detail).toBeUndefined();
    expect(parsed.check).toBeUndefined();
  });

  it("validates preview documents before an abort commits them", () => {
    const doc = makeDoc();
    const valid = {
      ...doc,
      pages: [{ ...doc.pages[0], children: [{ ...(doc.pages[0].children[0] as object), padding: 24 } as never] }]
    };
    expect(validatePreviewDoc(doc, valid)).not.toBeNull();
    const invalid = {
      ...doc,
      pages: [
        {
          ...doc.pages[0],
          children: [
            ...doc.pages[0].children,
            {
              id: "broken_inst",
              type: "instance",
              name: "Broken",
              x: 0,
              y: 0,
              width: 100,
              height: 100,
              componentId: "missing_master"
            } as never
          ]
        }
      ]
    };
    expect(validatePreviewDoc(doc, invalid)).toBeNull();
  });
});

describe("agent transport cache, metrics, and retries", () => {
  it("parses cached prompt tokens from OpenAI-compatible usage", async () => {
    globalThis.fetch = (async () =>
      new Response(
        [
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":20,"total_tokens":1020,"prompt_tokens_details":{"cached_tokens":800}}}\n\n',
          "data: [DONE]\n\n"
        ].join(""),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      )) as typeof fetch;

    const res = await streamChatCompletion(
      {
        provider: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-or-test",
        model: "deepseek/deepseek-chat",
        systemPrompt: "sys",
        messages: [{ role: "user", content: "hi" }],
        tools: []
      },
      () => {}
    );
    expect(res.usage).toMatchObject({ inputTokens: 1000, outputTokens: 20, cachedTokens: 800 });
  });

  it("adds Anthropic cache breakpoints and reports cache read/write usage", async () => {
    let captured: Record<string, unknown> = {};
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      captured = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        [
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":400,"cache_creation_input_tokens":500}}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":20}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        ].join(""),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const res = await streamChatCompletion(
      {
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-ant-test",
        model: "claude-sonnet-4",
        systemPrompt: "sys",
        messages: [{ role: "user", content: "hi" }],
        tools: [{ name: "get_brief", description: "brief", parameters: { type: "object" } }]
      },
      () => {}
    );

    const system = captured.system as Array<{ cache_control?: { type: string } }>;
    expect(system[0]?.cache_control?.type).toBe("ephemeral");
    const tools = captured.tools as Array<{ cache_control?: { type: string } }>;
    expect(tools[tools.length - 1]?.cache_control?.type).toBe("ephemeral");
    const messages = captured.messages as Array<{ content: Array<{ cache_control?: { type: string } }> }>;
    expect(messages[messages.length - 1]?.content[0]?.cache_control?.type).toBe("ephemeral");
    expect(res.usage).toMatchObject({
      inputTokens: 1000,
      outputTokens: 20,
      totalTokens: 1020,
      cachedTokens: 400,
      cacheWriteTokens: 500
    });
  });

  it("preserves Gemini thought signatures and streams tool arguments and cached usage", async () => {
    let captured: Record<string, unknown> = {};
    const argDeltas: Array<{ name: string; buffer: string }> = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      captured = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"query_nodes","args":{"type":"text"}},"thoughtSignature":"sigABC"}]}}],"usageMetadata":{"promptTokenCount":200,"candidatesTokenCount":20,"totalTokenCount":220,"cachedContentTokenCount":150}}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const res = await streamChatCompletion(
      {
        provider: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "AIza-test",
        model: "gemini-2.5-flash",
        systemPrompt: "sys",
        messages: [
          { role: "user", content: "hi" },
          {
            role: "assistant",
            content: "",
            toolCalls: [{ id: "g1", name: "apply_ops", arguments: { ops: [] }, thoughtSignature: "sigPrev" }]
          },
          { role: "tool", toolCallId: "g1", name: "apply_ops", content: "{}" }
        ],
        tools: []
      },
      () => {},
      (name, buffer) => argDeltas.push({ name, buffer })
    );

    const contents = captured.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    expect(contents[1]?.parts[0]?.thoughtSignature).toBe("sigPrev");
    expect(res.toolCalls[0]?.thoughtSignature).toBe("sigABC");
    expect(argDeltas.some((d) => d.name === "query_nodes" && d.buffer.includes('"type":"text"'))).toBe(true);
    expect(res.usage).toMatchObject({ inputTokens: 200, cachedTokens: 150, totalTokens: 220 });
    expect((captured.generationConfig as { maxOutputTokens?: number })?.maxOutputTokens).toBeUndefined();
  });

  it("retries transient server errors in streamSse", async () => {
    let attempts = 0;
    globalThis.fetch = (async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: { message: "temporary" } }), {
          status: 500,
          headers: { "Retry-After": "0.01" }
        });
      }
      return new Response('data: {"ok":true}\n\ndata: [DONE]\n\n', { status: 200 });
    }) as typeof fetch;
    const events: string[] = [];
    await streamSse("https://api.example.com/v1/chat/completions", { method: "POST" }, (ev) => events.push(ev.data));
    expect(attempts).toBe(2);
    expect(events).toEqual(['{"ok":true}']);
  });
});

describe("agent asset resolution efficiency", () => {
  it("caches resolved icons and photos across calls", async () => {
    let fetches = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetches += 1;
      const url = String(input);
      if (url.includes("api.iconify.design/lucide.json")) {
        return new Response(
          JSON.stringify({ prefix: "lucide", icons: { star: { body: '<path d="M12 2L15 9L22 9L16 14L18 21L12 17L6 21L8 14L2 9L9 9Z"/>' } } }),
          { status: 200 }
        );
      }
      if (url.includes("api.iconify.design")) {
        return new Response(JSON.stringify({ prefix: "lucide", uncategorized: ["star"] }), { status: 200 });
      }
      if (url.includes("api.openverse.org")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "ov_cache",
                title: "Cache Cafe",
                url: "https://images.example.com/cache-cafe.jpg",
                width: 800,
                height: 600,
                creator: "Studio"
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const ops = [
      {
        op: "insert-html",
        html: '<div style="width:300px;height:160px;"><i data-fish-icon="lucide:star"></i><div data-fish-photo="cache cafe unique"></div></div>'
      }
    ];
    const first = await resolveHtmlAssetsInOps(createEmptyDocument(), ops);
    expect(first.resolvedIcons).toBe(1);
    expect(first.resolvedPhotos).toBe(1);
    expect(first.doc.assets?.length).toBe(1);
    const afterFirst = fetches;
    expect(afterFirst).toBeGreaterThan(0);

    const second = await resolveHtmlAssetsInOps(createEmptyDocument(), ops);
    expect(second.resolvedIcons).toBe(1);
    expect(second.resolvedPhotos).toBe(1);
    expect(second.doc.assets?.length).toBe(1);
    expect(fetches).toBe(afterFirst);
  });
});
