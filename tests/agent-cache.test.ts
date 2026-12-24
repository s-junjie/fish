import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import {
  estimateMessagesTokens,
  measureContextTokens,
  runCompactionIfNeeded
} from "../src/plugins/agent/engine/compaction";
import { shouldPreviewStreamPage } from "../src/plugins/agent/engine/stream-ops";
import { buildTurnContext } from "../src/plugins/agent/engine/context-builder";
import { createEmptyTranscript, type TranscriptState } from "../src/plugins/agent/engine/transcript";
import { streamChatCompletion } from "../src/plugins/agent/transport/adapters";
import { getStrings } from "../src/plugins/agent/i18n";
import {
  defaultByokConfig,
  IMG_REF_PREFIX,
  loadThread,
  loadThreadSession,
  rehydrateTranscriptImages,
  saveThread,
  saveThreadSession,
  splitTranscriptImagesForStorage,
  type ByokConfig,
  type ChatMessage
} from "../src/plugins/agent/storage";
import type { AdapterMessage, ToolSchema } from "../src/plugins/agent/transport/adapters";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeDoc(): DesignDocument {
  const doc = createEmptyDocument();
  doc.pages = [
    {
      id: "page_1",
      name: "Home",
      canvas: { width: 1200, height: 800, unit: "px", background: { type: "solid", color: "#ffffff" } },
      children: [
        {
          id: "card",
          type: "frame",
          name: "Card",
          display: "flex",
          x: 0,
          y: 0,
          width: 240,
          height: 160,
          children: []
        }
      ]
    }
  ] as unknown as DesignDocument["pages"];
  doc.activePageId = "page_1";
  return doc;
}

function makeHost(initial: DesignDocument): { host: PluginHostContext; current: () => DesignDocument } {
  let doc = initial;
  const docRef = { current: initial };
  const host = {
    ui: {
      Button: (() => null) as never,
      SegmentedControl: (() => null) as never,
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef,
    primarySelected: null,
    commitSnapshot: (next: DesignDocument) => {
      doc = next;
      docRef.current = next;
    },
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 })
  } as PluginHostContext;
  return { host, current: () => doc };
}

function config(overrides: Partial<ByokConfig> = {}): ByokConfig {
  return {
    ...defaultByokConfig(),
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "sk-test",
    model: "gpt-4o",
    modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true, contextWindow: 128_000 }],
    ...overrides
  };
}

function openAiSse(chunks: unknown[]): Response {
  const payload = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(payload, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function textChunk(text: string, usage?: Record<string, unknown>): unknown {
  return {
    choices: [{ delta: { content: text } }],
    ...(usage ? { usage } : {})
  };
}

function toolChunk(id: string, name: string, args: Record<string, unknown>): unknown {
  return {
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }]
        }
      }
    ]
  };
}

type Captured = { url: string; body: Record<string, unknown> };

function captureFetch(responder: (index: number, body: Record<string, unknown>) => Response): {
  requests: Captured[];
} {
  const requests: Captured[] = [];
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    requests.push({ url: String(url), body });
    return responder(requests.length - 1, body);
  }) as typeof fetch;
  return { requests };
}

async function runTurn(params: {
  host: PluginHostContext;
  cfg: ByokConfig;
  transcript?: TranscriptState;
  userPrompt: string;
  selectedIds?: string[];
}) {
  return runAgentTurn({
    host: params.host,
    config: params.cfg,
    strings: getStrings("en"),
    ...(params.transcript ? { transcript: params.transcript } : { history: [] }),
    userPrompt: params.userPrompt,
    selectedIds: new Set(params.selectedIds ?? []),
    signal: new AbortController().signal,
    onUpdate: () => {}
  });
}

describe("agent transcript and cache behavior", () => {
  it("keeps requests append-only within a turn and stores raw prompt plus snapshot separately", async () => {
    const { host } = makeHost(makeDoc());
    const { requests } = captureFetch((index) => {
      if (index === 0) {
        return openAiSse([toolChunk("c1", "apply_ops", { ops: [{ op: "patch", targetId: "card", props: { padding: 16 } }] })]);
      }
      return openAiSse([
        textChunk("Updated.", {
          prompt_tokens: 1200,
          completion_tokens: 30,
          total_tokens: 1230,
          prompt_tokens_details: { cached_tokens: 900 }
        })
      ]);
    });

    const res = await runTurn({ host, cfg: config(), userPrompt: "Make it breathe" });
    expect(res.error).toBeUndefined();
    expect(res.mutated).toBe(true);
    expect(requests).toHaveLength(2);

    const first = requests[0].body.messages as Array<{ role: string; content: string }>;
    const second = requests[1].body.messages as Array<{ role: string; content: string }>;
    expect(first[0].role).toBe("system");
    expect(first[1]).toEqual({ role: "user", content: "Make it breathe" });
    expect(first[2].role).toBe("user");
    expect(first[2].content).toContain("<system-reminder>");
    expect(first[2].content).toContain("The following information describes your current session:");
    expect(first[2].content).not.toContain("<scene_context>");
    expect(second.slice(0, first.length)).toEqual(first);
    expect(requests[1].body.tools).toEqual(requests[0].body.tools);

    expect(res.transcript.sessionId).toBeTruthy();
    expect(res.transcript.contextKey).toBeTruthy();
    expect(res.transcript.snapshotCount).toBe(1);
    expect(res.transcript.anchor).toMatchObject({
      provider: "openai",
      model: "gpt-4o",
      inputTokens: 1200
    });
    expect(res.transcript.messages.map((m) => m.role)).toEqual(["user", "user", "assistant", "tool", "assistant"]);
    expect(res.transcript.messages[0]).toMatchObject({ role: "user", content: "Make it breathe" });
    expect(String(res.transcript.messages[1].content)).toContain("<system-reminder>");
    expect(res.usage.cachedTokens).toBe(900);
  });

  it("extends the previous request prefix across turns and skips unchanged snapshots", async () => {
    const { host } = makeHost(makeDoc());
    const { requests } = captureFetch((index) => openAiSse([textChunk(`Reply ${index + 1}`)]));
    const first = await runTurn({ host, cfg: config(), userPrompt: "First ask" });
    const firstReq = requests[0].body.messages as Array<{ role: string; content: string }>;

    const second = await runTurn({ host, cfg: config(), transcript: first.transcript, userPrompt: "Second ask" });
    expect(requests).toHaveLength(2);
    const secondReq = requests[1].body.messages as Array<{ role: string; content: string }>;
    expect(secondReq.slice(0, firstReq.length)).toEqual(firstReq);
    expect(secondReq.length).toBe(firstReq.length + 2);
    expect(secondReq[secondReq.length - 2]).toEqual({ role: "assistant", content: "Reply 1" });
    expect(secondReq[secondReq.length - 1]).toEqual({ role: "user", content: "Second ask" });
    expect(second.transcript.snapshotCount).toBe(1);
    expect(requests[1].body.prompt_cache_key).toBe(first.transcript.sessionId);

    const third = await runTurn({
      host,
      cfg: config(),
      transcript: second.transcript,
      userPrompt: "Third ask",
      selectedIds: ["card"]
    });
    const thirdReq = requests[2].body.messages as Array<{ role: string; content: string }>;
    expect(thirdReq.slice(0, secondReq.length)).toEqual(secondReq);
    expect(thirdReq.length).toBe(secondReq.length + 3);
    expect(thirdReq[secondReq.length]).toEqual({ role: "assistant", content: "Reply 2" });
    expect(thirdReq[secondReq.length + 1]).toEqual({ role: "user", content: "Third ask" });
    const thirdSnapshot = thirdReq[secondReq.length + 2];
    expect(thirdSnapshot.role).toBe("user");
    expect(thirdSnapshot.content).toContain("<system-reminder>");
    expect(thirdSnapshot.content).toContain("It replaces earlier versions of this context");
    expect(third.transcript.snapshotCount).toBe(2);
  });

  it("keeps legacy history beyond 20 entries and injects prior turn summaries", async () => {
    const { host } = makeHost(makeDoc());
    const { requests } = captureFetch(() => openAiSse([textChunk("OK")]));
    const history: ChatMessage[] = [];
    for (let i = 0; i < 13; i += 1) {
      history.push({ id: `u${i}`, role: "user", content: `Question ${i}`, createdAt: i * 2 });
      history.push({
        id: `a${i}`,
        role: "assistant",
        content: `Answer ${i}`,
        createdAt: i * 2 + 1,
        ...(i === 12 ? { turnSummary: "modified: card" } : {})
      });
    }
    await runAgentTurn({
      host,
      config: config(),
      strings: getStrings("en"),
      history,
      userPrompt: "Next",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });
    const body = requests[0].body.messages as Array<{ role: string; content: string }>;
    const userContents = body.filter((m) => m.role === "user").map((m) => m.content);
    expect(userContents).toContain("Question 0");
    expect(userContents).toContain("Question 12");
    const assistants = body.filter((m) => m.role === "assistant");
    expect(assistants[assistants.length - 1]?.content).toContain("<turn_record>modified: card</turn_record>");
  });

  it("sends session cache controls per route capability", async () => {
    const { host } = makeHost(makeDoc());
    const { requests } = captureFetch(() => openAiSse([textChunk("OK")]));
    const transcript = createEmptyTranscript("sess_cache_1");
    await runTurn({
      host,
      cfg: config({ longCacheRetention: true }),
      transcript,
      userPrompt: "Hi"
    });
    expect(requests[0].body.prompt_cache_key).toBe("sess_cache_1");
    expect(requests[0].body.prompt_cache_retention).toBe("24h");

    await runTurn({
      host,
      cfg: config({ provider: "custom", baseUrl: "https://gw.example.com/v1" }),
      transcript: createEmptyTranscript("sess_cache_2"),
      userPrompt: "Hi"
    });
    expect(requests[1].body.prompt_cache_key).toBeUndefined();
    expect(requests[1].body.prompt_cache_retention).toBeUndefined();

    await runTurn({
      host,
      cfg: config({ provider: "custom", baseUrl: "https://gw.example.com/v1", promptCacheKeyMode: "always" }),
      transcript: createEmptyTranscript("sess_cache_3"),
      userPrompt: "Hi"
    });
    expect(requests[2].body.prompt_cache_key).toBe("sess_cache_3");
    expect(requests[2].body.prompt_cache_retention).toBeUndefined();
  });

  it("uses 1h Anthropic cache TTL on stable breakpoints only when long retention is enabled", async () => {
    const anthropicSse = () =>
      new Response(
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"OK"}}\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    const { host } = makeHost(makeDoc());
    const { requests } = captureFetch(() => anthropicSse());
    const anthropicCfg = (extra: Partial<ByokConfig> = {}): ByokConfig =>
      config({
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-4",
        modelsCache: [{ id: "claude-sonnet-4", label: "Claude", vision: true, contextWindow: 200_000 }],
        ...extra
      });

    await runTurn({ host, cfg: anthropicCfg({ longCacheRetention: true }), transcript: createEmptyTranscript("s_a1"), userPrompt: "Hi" });
    const longBody = requests[0].body as {
      system: Array<{ cache_control?: Record<string, unknown> }>;
      tools: Array<{ cache_control?: Record<string, unknown> }>;
      messages: Array<{ content: unknown }>;
    };
    expect(longBody.system[0].cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
    expect(longBody.tools[longBody.tools.length - 1].cache_control).toEqual({ type: "ephemeral", ttl: "1h" });

    await runTurn({ host, cfg: anthropicCfg(), transcript: createEmptyTranscript("s_a2"), userPrompt: "Hi" });
    const shortBody = requests[1].body as typeof longBody;
    expect(shortBody.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(shortBody.tools[shortBody.tools.length - 1].cache_control).toEqual({ type: "ephemeral" });
  });

  it("batches pruning once and summarizes on the unpruned warm prefix when pruning is insufficient", async () => {
    const threshold = 10_650;
    const baseTools: ToolSchema[] = [{ name: "apply_ops", description: "apply", parameters: { type: "object" } }];
    const cfg = config({ contextWindowOverride: 16384 });
    const toolMsgs: AdapterMessage[] = Array.from({ length: 12 }, (_, i) => ({
      role: "tool" as const,
      toolCallId: `c${i}`,
      name: "inspect_node",
      content: `{"ok":true,"payload":"${"x".repeat(2950)}"}`
    }));
    const prunable: AdapterMessage[] = [
      { role: "user", content: "u".repeat(3000) },
      ...toolMsgs,
      { role: "assistant", content: "done" }
    ];
    expect(prunable.reduce((s, m) => s + m.content.length, 0) * 0.28).toBeGreaterThan(threshold);
    const prunedRun = await runCompactionIfNeeded({
      messages: prunable,
      config: cfg,
      systemPrompt: "SYS",
      tools: baseTools,
      contextWindow: 16384
    });
    expect(prunedRun.stage).toBe("prune");
    const afterPrune = [...prunable];
    const beforeContent = afterPrune.map((m) => m.content);
    expect(afterPrune[1].content.length).toBeLessThan(500);
    const second = await runCompactionIfNeeded({
      messages: prunable,
      config: cfg,
      systemPrompt: "SYS",
      tools: baseTools,
      contextWindow: 16384
    });
    expect(second.stage).toBe("none");
    expect(prunable.map((m) => m.content)).toEqual(beforeContent);
    expect(afterPrune.length).toBe(prunable.length);

    const summaryMessages: AdapterMessage[] = [
      { role: "user", content: "A".repeat(8000) },
      { role: "assistant", content: "B".repeat(12000) },
      { role: "user", content: "C".repeat(8000) },
      { role: "assistant", content: "D".repeat(12000) }
    ];
    const { requests } = captureFetch(() => openAiSse([textChunk("checkpoint summary")]));
    const summarized = await runCompactionIfNeeded({
      messages: summaryMessages,
      config: cfg,
      systemPrompt: "SYS_EXACT",
      tools: baseTools,
      contextWindow: 16384
    });
    expect(summarized.stage).toBe("summary");
    expect(requests).toHaveLength(1);
    const sent = requests[0].body as {
      messages: Array<{ role: string; content: string }>;
      tools: Array<{ function: { name: string } }>;
    };
    expect(sent.messages[0]).toEqual({ role: "system", content: "SYS_EXACT" });
    expect(sent.messages[1]).toEqual({ role: "user", content: "A".repeat(8000) });
    expect(sent.messages[2]).toEqual({ role: "assistant", content: "B".repeat(12000) });
    expect(sent.messages[3].content).toContain("CONTEXT CHECKPOINT COMPACTION");
    expect(sent.tools.map((t) => t.function.name)).toEqual(["apply_ops"]);
    expect(summaryMessages[0].role).toBe("user");
    expect(summaryMessages[0].content).toContain("<context_checkpoint>");
    expect(summaryMessages[0].content).toContain("checkpoint summary");
    expect(summaryMessages.length).toBeLessThan(4);
  });

  it("compacts a persisted transcript across turns and re-emits the snapshot afterwards", async () => {
    const doc = makeDoc();
    const { host } = makeHost(doc);
    const cfg = config({ contextWindowOverride: 20_000 });
    const contextKey = buildTurnContext(host, new Set());
    const big = (ch: string): AdapterMessage => ({ role: "user", content: ch.repeat(16000) });
    const transcript: TranscriptState = {
      version: 1,
      sessionId: "sess_compact",
      contextKey,
      snapshotCount: 1,
      messages: [
        { ...big("A"), source: "user" },
        { role: "assistant", content: "noted ".repeat(500), source: "assistant" },
        { ...big("B"), source: "user" },
        { role: "assistant", content: "ok ".repeat(500), source: "assistant" }
      ]
    };
    const { requests } = captureFetch((index) => {
      if (index === 0) return openAiSse([textChunk("CHECKPOINT")]);
      return openAiSse([textChunk("Continued.")]);
    });

    const res = await runTurn({ host, cfg, transcript, userPrompt: "Continue please" });
    expect(res.error).toBeUndefined();
    expect(requests.length).toBeGreaterThanOrEqual(2);
    const summaryReq = requests[0].body.messages as Array<{ role: string; content: string }>;
    expect(summaryReq[summaryReq.length - 1].content).toContain("CONTEXT CHECKPOINT COMPACTION");
    const actualReq = requests[1].body.messages as Array<{ role: string; content: string }>;
    expect(actualReq[0].role).toBe("system");
    expect(actualReq[1].content).toContain("<context_checkpoint>");
    expect(actualReq[1].content).toContain("CHECKPOINT");
    expect(res.transcript.contextKey).toBeUndefined();
    expect(res.transcript.compactions).toBe(1);
    expect(res.transcript.snapshotCount).toBe(1);

    const nextCapture = captureFetch(() => openAiSse([textChunk("Again.")]));
    const next = await runTurn({ host, cfg, transcript: res.transcript, userPrompt: "Next step" });
    const nextReq = nextCapture.requests[0].body.messages as Array<{ role: string; content: string }>;
    const nextUser = nextReq[nextReq.length - 2];
    const last = nextReq[nextReq.length - 1];
    expect(nextUser).toEqual({ role: "user", content: "Next step" });
    expect(last.role).toBe("user");
    expect(last.content).toContain("<system-reminder>");
    expect(last.content).toContain("It replaces earlier versions of this context");
    expect(next.transcript.snapshotCount).toBe(2);
  });

  it("persists transcript sessions and migrates legacy thread records", async () => {
    const transcript: TranscriptState = {
      version: 1,
      sessionId: "sess_store_1",
      contextKey: "ctx",
      snapshotCount: 2,
      messages: [
        { role: "user", content: "hello", source: "user" },
        { role: "assistant", content: "hi", source: "assistant" }
      ]
    };
    const messages: ChatMessage[] = [
      { id: "u1", role: "user", content: "hello", createdAt: 1 },
      { id: "a1", role: "assistant", content: "hi", createdAt: 2 }
    ];
    await saveThreadSession("file_session_test", { messages, transcript });
    const loaded = await loadThreadSession("file_session_test");
    expect(loaded.messages).toEqual(messages);
    expect(loaded.transcript).toEqual(transcript);

    await saveThread("file_legacy_test", messages);
    const legacy = await loadThreadSession("file_legacy_test");
    expect(legacy.transcript.migrated).toBe(true);
    expect(legacy.transcript.messages.some((m) => m.role === "user" && m.content === "hello")).toBe(true);
    expect(await loadThread("file_legacy_test")).toEqual(messages);
  });

  it("keeps a strict prefix when a failed turn ends on an unanswered user message", async () => {
    const { host } = makeHost(makeDoc());
    const cfg = config();
    const failedRequests: Captured[] = [];
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      failedRequests.push({ url: String(url), body });
      return new Response(JSON.stringify({ error: { message: "bad request" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;
    const first = await runTurn({ host, cfg, userPrompt: "First try" });
    expect(first.error).toContain("HTTP 400");
    expect(failedRequests).toHaveLength(1);
    const firstReq = failedRequests[0].body.messages as Array<{ role: string; content: string }>;
    expect(first.transcript.messages.map((m) => m.role)).toEqual(["user", "user"]);

    const { requests: retryRequests } = captureFetch(() => openAiSse([textChunk("Recovered.")]));
    const second = await runTurn({ host, cfg, transcript: first.transcript, userPrompt: "Retry request" });
    expect(second.error).toBeUndefined();
    const secondReq = retryRequests[0].body.messages as Array<{ role: string; content: string }>;
    expect(secondReq.slice(0, firstReq.length)).toEqual(firstReq);
    expect(secondReq.length).toBe(firstReq.length + 1);
    expect(secondReq[secondReq.length - 1]).toEqual({ role: "user", content: "Retry request" });
  });

  it("keeps append-only prefix across synthetic empty-response retry prompts", async () => {
    const { host } = makeHost(makeDoc());
    const { requests } = captureFetch((index) => {
      if (index === 0) return openAiSse([{ choices: [{ delta: {} }] }]);
      return openAiSse([textChunk("Recovered.")]);
    });
    const res = await runTurn({ host, cfg: config(), userPrompt: "Start" });
    expect(res.error).toBeUndefined();
    expect(requests).toHaveLength(2);
    const first = requests[0].body.messages as Array<{ role: string; content: string }>;
    const second = requests[1].body.messages as Array<{ role: string; content: string }>;
    expect(second.slice(0, first.length)).toEqual(first);
    expect(second.length).toBe(first.length + 1);
    expect(second[second.length - 1].role).toBe("user");
    expect(second[second.length - 1].content).toContain("no text or tool call");
    expect(res.transcript.messages.filter((m) => m.role === "user").length).toBe(3);
  });

  it("merges consecutive user turns at block/parts level for Anthropic and Gemini but keeps OpenAI user turns separate", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      if (String(_url).includes("/messages")) {
        return new Response(
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"OK"}}\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      if (String(_url).includes("generativelanguage")) {
        return new Response(
          'data: {"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return openAiSse([textChunk("OK")]);
    }) as typeof fetch;
    const tools: ToolSchema[] = [];
    const base = { apiKey: "k", model: "m", systemPrompt: "sys", tools, messages: [] };
    await streamChatCompletion(
      {
        ...base,
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        messages: [{ role: "user", content: "A" }, { role: "user", content: "B" }]
      },
      () => {}
    );
    await streamChatCompletion(
      {
        ...base,
        provider: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        messages: [{ role: "user", content: "A" }, { role: "user", content: "B" }]
      },
      () => {}
    );
    await streamChatCompletion(
      {
        ...base,
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        messages: [{ role: "user", content: "A" }, { role: "user", content: "B" }]
      },
      () => {}
    );
    const anthropicMessages = bodies[0].messages as Array<{ role: string; content: unknown }>;
    expect(anthropicMessages).toHaveLength(1);
    const anthropicBlocks = anthropicMessages[0].content as Array<{ type: string; text?: string }>;
    expect(anthropicBlocks.map((b) => b.text)).toEqual(["A", "B"]);
    expect(anthropicBlocks[0].type).toBe("text");
    const geminiContents = bodies[1].contents as Array<{ role: string; parts: Array<{ text?: string }> }>;
    expect(geminiContents).toHaveLength(1);
    expect(geminiContents[0].parts.map((p) => p.text)).toEqual(["A", "B"]);
    const openAiMessages = bodies[2].messages as Array<{ role: string; content: string }>;
    expect(openAiMessages.filter((m) => m.role === "user").map((m) => m.content)).toEqual(["A", "B"]);
  });

  it("does not double-count fixed overhead when an anchor is present", () => {
    const msgs: AdapterMessage[] = [{ role: "user", content: "hello" }];
    const msgTokens = estimateMessagesTokens(msgs);
    const overhead = 1200;
    const measured = measureContextTokens(
      msgs,
      { inputTokens: 100, estimatedTokens: msgTokens + overhead },
      overhead
    );
    expect(measured).toBe(100);
  });

  it("builds an identical runtime snapshot regardless of selected id insertion order", () => {
    const doc = makeDoc();
    (doc.pages[0].children as unknown[]).push({
      id: "card2",
      type: "frame",
      name: "Card 2",
      display: "flex",
      x: 300,
      y: 0,
      width: 240,
      height: 160,
      children: []
    });
    const { host } = makeHost(doc);
    const a = buildTurnContext(host, new Set(["card", "card2"]));
    const b = buildTurnContext(host, new Set(["card2", "card"]));
    expect(a).toBe(b);
  });

  it("spools large base64 images out of thread records and rehydrates them on load", async () => {
    const big = `data:image/png;base64,${"A".repeat(3000)}`;
    const small = "data:image/png;base64,abc";
    const transcript: TranscriptState = {
      version: 1,
      sessionId: "sess_image_store",
      snapshotCount: 0,
      messages: [{ role: "user", content: "see image", images: [big, small], source: "user" }]
    };
    const { stored, images } = splitTranscriptImagesForStorage(transcript);
    expect(images).toHaveLength(1);
    expect(stored.messages[0].role === "user" ? stored.messages[0].images?.[0] : "").toBe(
      `${IMG_REF_PREFIX}${images[0].id}`
    );
    const rehydrated = rehydrateTranscriptImages(stored, (id) => images.find((img) => img.id === id)?.dataUrl);
    expect(rehydrated.messages[0].role === "user" ? rehydrated.messages[0].images : []).toEqual([big, small]);

    await saveThreadSession("file_image_spool_test", { messages: [], transcript });
    const loaded = await loadThreadSession("file_image_spool_test");
    expect(loaded.transcript.messages[0].role === "user" ? loaded.transcript.messages[0].images : []).toEqual([
      big,
      small
    ]);
  });

  it("only previews streamed ops on the active page when a document has multiple pages", () => {
    const multi = makeDoc();
    multi.pages.push({
      id: "page_kit",
      name: "Components",
      canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#ffffff" } },
      children: []
    });
    expect(shouldPreviewStreamPage(multi, undefined)).toBe(false);
    expect(shouldPreviewStreamPage(multi, "Home")).toBe(true);
    expect(shouldPreviewStreamPage(multi, "page_1")).toBe(true);
    expect(shouldPreviewStreamPage(multi, "Components")).toBe(false);
    expect(shouldPreviewStreamPage(createEmptyDocument(), undefined)).toBe(true);
  });
});
