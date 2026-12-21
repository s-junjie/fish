import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { isParallelReadOnlyToolCall, runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { stripThinkingBlocksFromMessages } from "../src/plugins/agent/engine/compaction";
import { createEmptyTranscript, type TranscriptState } from "../src/plugins/agent/engine/transcript";
import { getStrings } from "../src/plugins/agent/i18n";
import {
  defaultByokConfig,
  selectActiveProfile,
  updateActiveProfile,
  upsertProfileInConfig,
  type ByokConfig
} from "../src/plugins/agent/storage";
import { streamChatCompletion, type AdapterMessage } from "../src/plugins/agent/transport/adapters";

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

function makeHost(doc: DesignDocument): PluginHostContext {
  return {
    ui: {
      Button: (() => null) as never,
      SegmentedControl: (() => null) as never,
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef: { current: doc },
    primarySelected: null,
    commitSnapshot: (next) => {
      doc = next;
    },
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 })
  } as PluginHostContext;
}

type Captured = { url: string; body: Record<string, unknown> };

function captureFetch(responder: (index: number) => Response): Captured[] {
  const requests: Captured[] = [];
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    requests.push({ url: String(url), body });
    return responder(requests.length - 1);
  }) as typeof fetch;
  return requests;
}

function sseResponse(events: string[]): Response {
  return new Response(events.join("") + "data: [DONE]\n\n", {
    status: 200,
    headers: { "Content-Type": "text/event-stream" }
  });
}

function dataLine(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

function baseCfg(overrides: Partial<ByokConfig> = {}): ByokConfig {
  return {
    ...defaultByokConfig(),
    provider: "custom",
    baseUrl: "https://gw.example.com/v1",
    apiKey: "sk-test",
    model: "kimi-k2-thinking",
    modelsCache: [{ id: "kimi-k2-thinking", label: "Kimi", vision: true, contextWindow: 128_000 }],
    ...overrides
  };
}

async function turn(
  host: PluginHostContext,
  cfg: ByokConfig,
  userPrompt: string,
  transcript?: TranscriptState
) {
  return runAgentTurn({
    host,
    config: cfg,
    strings: getStrings("en"),
    ...(transcript ? { transcript } : { history: [] }),
    userPrompt,
    selectedIds: new Set(),
    signal: new AbortController().signal,
    onUpdate: () => {}
  });
}

describe("agent reasoning replay and loop polish", () => {
  it("captures OpenAI-compatible reasoning and replays it only for matching routes", async () => {
    const host = makeHost(makeDoc());
    const requests = captureFetch((index) => {
      if (index === 0) {
        return sseResponse([
          dataLine({ choices: [{ delta: { reasoning_content: "Think first" } }] }),
          dataLine({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "c1", function: { name: "inspect_node", arguments: JSON.stringify({ id: "card" }) } }
                  ]
                }
              }
            ]
          })
        ]);
      }
      return sseResponse([
        dataLine({ choices: [{ delta: { reasoning_content: "Final thought" } }] }),
        dataLine({ choices: [{ delta: { content: "Done." } }] })
      ]);
    });

    const first = await turn(host, baseCfg(), "Inspect card");
    expect(first.error).toBeUndefined();
    expect(requests).toHaveLength(2);
    const secondReq = requests[1].body.messages as Array<{ role: string; reasoning_content?: string; tool_calls?: unknown }>;
    const toolAssistant = secondReq.find((m) => m.role === "assistant" && Array.isArray(m.tool_calls));
    expect(toolAssistant?.reasoning_content).toBe("Think first");
    const transcriptAssistant = first.transcript.messages.find((m) => m.role === "assistant" && m.toolCalls);
    expect(transcriptAssistant?.role === "assistant" ? transcriptAssistant.meta : undefined).toMatchObject({
      reasoning: "Think first",
      provider: "custom",
      model: "kimi-k2-thinking"
    });
    const finalAssistant = first.transcript.messages[first.transcript.messages.length - 1];
    expect(finalAssistant.role).toBe("assistant");
    expect(finalAssistant.role === "assistant" ? finalAssistant.meta?.reasoning : undefined).toBe("Final thought");

    const strippedReq = captureFetch(() => sseResponse([dataLine({ choices: [{ delta: { content: "OK" } }] })]));
    const openAiCfg = baseCfg({
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o",
      modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true, contextWindow: 128_000 }],
      reasoningReplay: "always"
    });
    const stripped = await turn(host, openAiCfg, "Continue", first.transcript);
    expect(stripped.error).toBeUndefined();
    const strippedMessages = strippedReq[0].body.messages as Array<Record<string, unknown>>;
    expect(strippedMessages.some((m) => "reasoning_content" in m || "reasoning_details" in m)).toBe(false);
    expect(stripped.runLog.rounds[0]?.reasoningStripped).toBe(true);

    const neverReq = captureFetch((index) => {
      if (index === 0) {
        return sseResponse([
          dataLine({ choices: [{ delta: { reasoning_content: "Hidden" } }] }),
          dataLine({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "c2", function: { name: "inspect_node", arguments: JSON.stringify({ id: "card" }) } }
                  ]
                }
              }
            ]
          })
        ]);
      }
      return sseResponse([dataLine({ choices: [{ delta: { content: "Done." } }] })]);
    });
    await turn(host, baseCfg({ reasoningReplay: "never" }), "No replay");
    const noReplayMessages = neverReq[1].body.messages as Array<Record<string, unknown>>;
    expect(noReplayMessages.some((m) => "reasoning_content" in m)).toBe(false);
  });

  it("captures Anthropic thinking blocks and replays them with signatures when thinking is enabled", async () => {
    const host = makeHost(makeDoc());
    const thinkingBlocks = [
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Let me think"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig_abc"}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"inspect_node"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"id\\":\\"card\\"}"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n'
    ].join("");
    const textReply = [
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Looked at card."}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n'
    ].join("");
    const requests = captureFetch((index) =>
      new Response(index === 0 ? thinkingBlocks : textReply, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" }
      })
    );
    const cfg = baseCfg({
      provider: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "sk-ant-test",
      model: "claude-sonnet-4",
      modelsCache: [{ id: "claude-sonnet-4", label: "Claude", vision: true, contextWindow: 200_000 }],
      extendedThinking: true
    });

    const res = await turn(host, cfg, "Inspect card");
    expect(res.error).toBeUndefined();
    expect(res.assistantText).toBe("Looked at card.");
    expect(requests).toHaveLength(2);
    const firstBody = requests[0].body as { thinking?: { type: string; budget_tokens: number } };
    expect(firstBody.thinking?.type).toBe("enabled");
    expect(firstBody.thinking?.budget_tokens).toBeGreaterThanOrEqual(1024);
    const secondBody = requests[1].body as {
      messages: Array<{ role: string; content: Array<Record<string, unknown>> }>;
    };
    const assistant = secondBody.messages.find((m) => m.role === "assistant");
    expect(assistant?.content[0]).toEqual({ type: "thinking", thinking: "Let me think", signature: "sig_abc" });
    expect(assistant?.content.some((b) => b.type === "tool_use")).toBe(true);
    const stored = res.transcript.messages.find((m) => m.role === "assistant" && m.toolCalls);
    expect(stored?.role === "assistant" ? stored.meta?.thinkingBlocks : undefined).toEqual([
      { text: "Let me think", signature: "sig_abc" }
    ]);

    const noThinkReq = captureFetch(() => new Response(textReply, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
    await turn(host, { ...cfg, extendedThinking: false }, "Continue", res.transcript);
    const noThinkBody = noThinkReq[0].body as {
      thinking?: unknown;
      messages: Array<{ role: string; content: Array<Record<string, unknown>> }>;
    };
    expect(noThinkBody.thinking).toBeUndefined();
    const replayAssistant = noThinkBody.messages.filter((m) => m.role === "assistant").pop();
    expect(replayAssistant?.content.some((b) => b.type === "thinking")).toBe(false);
  });

  it("drops thinking blocks after compaction while preserving text, tools, and reasoning fields", () => {
    const withThinking: AdapterMessage = {
      role: "assistant",
      content: "step",
      toolCalls: [{ id: "c1", name: "inspect_node", arguments: { id: "card" } }],
      meta: {
        reasoning: "kept",
        thinkingBlocks: [{ text: "secret", signature: "sig" }],
        provider: "anthropic",
        model: "claude-sonnet-4"
      }
    };
    const stripped = stripThinkingBlocksFromMessages([withThinking]);
    const msg = stripped[0];
    expect(msg.role).toBe("assistant");
    expect(msg.role === "assistant" ? msg.toolCalls?.length : 0).toBe(1);
    expect(msg.role === "assistant" ? msg.meta?.reasoning : undefined).toBe("kept");
    expect(msg.role === "assistant" ? msg.meta?.thinkingBlocks : undefined).toBeUndefined();
    expect(msg.role === "assistant" ? msg.meta?.provider : undefined).toBe("anthropic");

    const onlyThinking: AdapterMessage = {
      role: "assistant",
      content: "x",
      meta: { thinkingBlocks: [{ text: "t", signature: "s" }], provider: "anthropic", model: "claude-sonnet-4" }
    };
    const plain = stripThinkingBlocksFromMessages([onlyThinking])[0];
    expect(plain.role === "assistant" ? plain.meta?.thinkingBlocks : undefined).toBeUndefined();
  });

  it("persists Gemini thought signatures across turns", async () => {
    const host = makeHost(makeDoc());
    const gemini = (payload: unknown) =>
      sseResponse([dataLine(payload)]);
    const requests = captureFetch((index) => {
      if (index === 0) {
        return gemini({
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: { name: "inspect_node", args: { id: "card" } },
                    thoughtSignature: "sig_gemini_1"
                  }
                ]
              },
              finishReason: "STOP"
            }
          ]
        });
      }
      return gemini({
        candidates: [
          { content: { parts: [{ text: index === 1 ? "Done." : "Again." }] }, finishReason: "STOP" }
        ]
      });
    });
    const cfg = baseCfg({
      provider: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "AIza-test",
      model: "gemini-4-hydrogen",
      modelsCache: [{ id: "gemini-4-hydrogen", label: "Gemini", vision: true, contextWindow: 1_000_000 }]
    });
    const first = await turn(host, cfg, "Inspect card");
    expect(first.error).toBeUndefined();
    const storedCall = first.transcript.messages.find((m) => m.role === "assistant" && m.toolCalls);
    expect(storedCall?.role === "assistant" ? storedCall.toolCalls?.[0]?.thoughtSignature : undefined).toBe("sig_gemini_1");

    const second = await turn(host, cfg, "Again", first.transcript);
    expect(second.error).toBeUndefined();
    const thirdBody = requests[2].body as { contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> };
    const modelTurn = thirdBody.contents.find(
      (c) => c.role === "model" && c.parts.some((p) => "functionCall" in p)
    );
    expect(modelTurn?.parts[0]?.thoughtSignature).toBe("sig_gemini_1");
  });

  it("classifies read-only tool calls and batches them in model order", async () => {
    expect(isParallelReadOnlyToolCall("inspect_node", {})).toBe(true);
    expect(isParallelReadOnlyToolCall("query_nodes", {})).toBe(true);
    expect(isParallelReadOnlyToolCall("get_brief", {})).toBe(true);
    expect(isParallelReadOnlyToolCall("schema_lookup", { topic: "paint" })).toBe(true);
    expect(isParallelReadOnlyToolCall("manage_comments", { action: "list" })).toBe(true);
    expect(isParallelReadOnlyToolCall("manage_comments", { action: "context", threadId: "t" })).toBe(true);
    expect(isParallelReadOnlyToolCall("manage_comments", { action: "reply" })).toBe(false);
    expect(isParallelReadOnlyToolCall("manage_comments", { action: "resolve" })).toBe(false);
    expect(isParallelReadOnlyToolCall("apply_ops", { ops: [] })).toBe(false);
    expect(isParallelReadOnlyToolCall("check_design", {})).toBe(false);
    expect(isParallelReadOnlyToolCall("capture_preview", {})).toBe(false);

    const host = makeHost(makeDoc());
    const requests = captureFetch((index) => {
      if (index === 0) {
        return sseResponse([
          dataLine({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "c1", function: { name: "inspect_node", arguments: JSON.stringify({ id: "card" }) } },
                    { index: 1, id: "c2", function: { name: "schema_lookup", arguments: JSON.stringify({ topic: "paint" }) } }
                  ]
                }
              }
            ]
          })
        ]);
      }
      return sseResponse([dataLine({ choices: [{ delta: { content: "All good." } }] })]);
    });
    const res = await turn(host, baseCfg({ reasoningReplay: "never" }), "Inspect and lookup");
    expect(res.error).toBeUndefined();
    const toolMessages = (requests[1].body.messages as Array<{ role: string; tool_call_id?: string; content: string }>).filter(
      (m) => m.role === "tool"
    );
    expect(toolMessages.map((m) => m.tool_call_id)).toEqual(["c1", "c2"]);
    expect(toolMessages[0].content).toContain("card");
    expect(toolMessages[1].content).toContain("Paints");
    expect(res.traces.map((t) => t.tool)).toEqual(["inspect_node", "schema_lookup"]);
  });

  it("reports unsupported reasoning meta as stripped on a fresh transcript", async () => {
    const host = makeHost(makeDoc());
    const transcript = createEmptyTranscript("sess_reasoning_probe");
    transcript.messages.push({
      role: "assistant",
      content: "old",
      meta: { reasoning: "old reasoning", provider: "custom", model: "kimi-k2-thinking" }
    });
    const requests = captureFetch(() => sseResponse([dataLine({ choices: [{ delta: { content: "OK" } }] })]));
    const res = await turn(host, baseCfg(), "Next", transcript);
    expect(res.runLog.rounds[0]?.reasoningStripped).toBeUndefined();
    const messages = requests[0].body.messages as Array<Record<string, unknown>>;
    const assistant = messages.find((m) => m.role === "assistant" && m.content === "old");
    expect(assistant?.reasoning_content).toBe("old reasoning");
  });

  it("preserves cache retention and reasoning settings across provider profile switches", () => {
    const base = baseCfg({
      longCacheRetention: true,
      promptCacheKeyMode: "always",
      reasoningReplay: "always",
      extendedThinking: true
    });
    const withProfile = upsertProfileInConfig(
      base,
      {
        profileId: "p_second",
        label: "Second",
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-second",
        model: "gpt-4o",
        modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }],
        modelsFetchedAt: 1
      },
      true
    );
    const switched = selectActiveProfile(withProfile, "p_second");
    expect(switched.provider).toBe("openai");
    expect(switched.longCacheRetention).toBeUndefined();

    const back = selectActiveProfile(switched, "default");
    expect(back.provider).toBe("custom");
    expect(back.longCacheRetention).toBe(true);
    expect(back.promptCacheKeyMode).toBe("always");
    expect(back.reasoningReplay).toBe("always");
    expect(back.extendedThinking).toBe(true);

    const updated = updateActiveProfile(back, { model: "kimi-k2-thinking" });
    expect(updated.reasoningReplay).toBe("always");
    expect(updated.extendedThinking).toBe(true);
  });

  it("replays DeepSeek reasoning within the same turn and strips it across user turns unless set to always", async () => {
    const host = makeHost(makeDoc());
    const requests = captureFetch((index) => {
      if (index === 0) {
        return sseResponse([
          dataLine({ choices: [{ delta: { reasoning_content: "same turn thought" } }] }),
          dataLine({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "c1", function: { name: "inspect_node", arguments: JSON.stringify({ id: "card" }) } }
                  ]
                }
              }
            ]
          })
        ]);
      }
      return sseResponse([dataLine({ choices: [{ delta: { content: "Done." } }] })]);
    });
    const deepseekCfg = baseCfg({
      provider: "deepseek",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-reasoner",
      modelsCache: [{ id: "deepseek-reasoner", label: "DeepSeek Reasoner", vision: false, contextWindow: 128_000 }]
    });
    const first = await turn(host, deepseekCfg, "First question");
    expect(first.error).toBeUndefined();
    const sameTurnReq = requests[1].body.messages as Array<Record<string, unknown>>;
    const toolAssistant = sameTurnReq.find((m) => m.role === "assistant" && Array.isArray(m.tool_calls));
    expect(toolAssistant?.reasoning_content).toBe("same turn thought");
    const stored = first.transcript.messages.find((m) => m.role === "assistant" && m.toolCalls);
    expect(stored?.role === "assistant" ? stored.meta?.turnSeq : undefined).toBe(1);
    expect(first.transcript.turnCount).toBe(1);

    const crossRequests = captureFetch(() => sseResponse([dataLine({ choices: [{ delta: { content: "Second reply." } }] })]));
    const second = await turn(host, deepseekCfg, "Next user turn", first.transcript);
    expect(second.error).toBeUndefined();
    const crossMessages = crossRequests[0].body.messages as Array<Record<string, unknown>>;
    expect(crossMessages.some((m) => "reasoning_content" in m)).toBe(false);
    expect(second.runLog.rounds[0]?.reasoningStripped).toBe(true);
    expect(second.transcript.turnCount).toBe(2);

    const alwaysRequests = captureFetch(() => sseResponse([dataLine({ choices: [{ delta: { content: "Third reply." } }] })]));
    await turn(host, { ...deepseekCfg, reasoningReplay: "always" }, "Another turn", first.transcript);
    const alwaysMessages = alwaysRequests[0].body.messages as Array<Record<string, unknown>>;
    const alwaysAssistant = alwaysMessages.find((m) => m.role === "assistant" && Array.isArray(m.tool_calls));
    expect(alwaysAssistant?.reasoning_content).toBe("same turn thought");
  });

  it("replays reasoning within the same turn for any compatible model regardless of model name", async () => {
    const host = makeHost(makeDoc());
    const requests = captureFetch((index) => {
      if (index === 0) {
        return sseResponse([
          dataLine({ choices: [{ delta: { reasoning_content: "flash model plan" } }] }),
          dataLine({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "c1", function: { name: "inspect_node", arguments: JSON.stringify({ id: "card" }) } }
                  ]
                }
              }
            ]
          })
        ]);
      }
      return sseResponse([dataLine({ choices: [{ delta: { content: "Done." } }] })]);
    });
    const flashCfg = baseCfg({
      provider: "custom",
      baseUrl: "https://api.example.com/v1",
      model: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
      modelsCache: [{ id: "deepseek-ai/DeepSeek-V4.1-Flash-1017", label: "DeepSeek Flash", vision: false, contextWindow: 128_000 }]
    });
    const first = await turn(host, flashCfg, "Design a clock app");
    expect(first.error).toBeUndefined();
    const sameTurnReq = requests[1].body.messages as Array<Record<string, unknown>>;
    const toolAssistant = sameTurnReq.find((m) => m.role === "assistant" && Array.isArray(m.tool_calls));
    expect(toolAssistant?.reasoning_content).toBe("flash model plan");
    expect(first.runLog.rounds[1]?.reasoningStripped).toBeUndefined();

    const nextRequests = captureFetch(() => sseResponse([dataLine({ choices: [{ delta: { content: "Next." } }] })]));
    const second = await turn(host, flashCfg, "Next turn", first.transcript);
    const crossMessages = nextRequests[0].body.messages as Array<Record<string, unknown>>;
    expect(crossMessages.some((m) => "reasoning_content" in m)).toBe(false);
    expect(second.runLog.rounds[0]?.reasoningStripped).toBe(true);
  });

  it("aggregates fragmented OpenRouter reasoning_details before replay", async () => {
    const host = makeHost(makeDoc());
    const requests = captureFetch((index) => {
      if (index === 0) {
        return sseResponse([
          dataLine({ choices: [{ delta: { reasoning_details: [{ index: 0, type: "reasoning.text", text: "Hel" }] } }] }),
          dataLine({ choices: [{ delta: { reasoning_details: [{ index: 0, type: "reasoning.text", text: "lo" }] } }] }),
          dataLine({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "c1", function: { name: "inspect_node", arguments: JSON.stringify({ id: "card" }) } }
                  ]
                }
              }
            ]
          })
        ]);
      }
      return sseResponse([dataLine({ choices: [{ delta: { content: "Done." } }] })]);
    });
    const cfg = baseCfg({
      provider: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "kimi-k2-thinking",
      modelsCache: [{ id: "kimi-k2-thinking", label: "Kimi", vision: true, contextWindow: 128_000 }]
    });
    const res = await turn(host, cfg, "Look at card");
    expect(res.error).toBeUndefined();
    const body = requests[1].body.messages as Array<Record<string, unknown>>;
    const assistant = body.find((m) => m.role === "assistant" && Array.isArray(m.tool_calls));
    expect(assistant?.reasoning_details).toEqual([{ index: 0, type: "reasoning.text", text: "Hello" }]);
    expect(assistant?.reasoning_content).toBeUndefined();
    const stored = res.transcript.messages.find((m) => m.role === "assistant" && m.toolCalls);
    expect(stored?.role === "assistant" ? stored.meta?.reasoningDetails : undefined).toEqual([
      { index: 0, type: "reasoning.text", text: "Hello" }
    ]);
  });

  it("captures and replays Anthropic redacted_thinking blocks in order", async () => {
    const host = makeHost(makeDoc());
    const fixture = [
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Plan"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig1"}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"enc_data"}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_2","name":"inspect_node"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"id\\":\\"card\\"}"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n'
    ].join("");
    const textReply =
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Done."}}\n\n';
    const requests = captureFetch((index) =>
      new Response(index === 0 ? fixture : textReply, { status: 200, headers: { "Content-Type": "text/event-stream" } })
    );
    const cfg = baseCfg({
      provider: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "sk-ant-test",
      model: "claude-sonnet-4",
      modelsCache: [{ id: "claude-sonnet-4", label: "Claude", vision: true, contextWindow: 200_000 }],
      extendedThinking: true
    });
    const res = await turn(host, cfg, "Inspect");
    expect(res.error).toBeUndefined();
    const body = requests[1].body as { messages: Array<{ role: string; content: Array<Record<string, unknown>> }> };
    const assistant = body.messages.find((m) => m.role === "assistant");
    expect(assistant?.content[0]).toEqual({ type: "thinking", thinking: "Plan", signature: "sig1" });
    expect(assistant?.content[1]).toEqual({ type: "redacted_thinking", data: "enc_data" });
    const stored = res.transcript.messages.find((m) => m.role === "assistant" && m.toolCalls);
    expect(stored?.role === "assistant" ? stored.meta?.thinkingBlocks : undefined).toEqual([
      { text: "Plan", signature: "sig1" },
      { type: "redacted_thinking", data: "enc_data" }
    ]);
  });

  it("keeps Anthropic thinking budget strictly below max_tokens and omits thinking when max_tokens is too small", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"OK"}}\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;
    const base = {
      provider: "anthropic" as const,
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "k",
      model: "claude-sonnet-4",
      systemPrompt: "s",
      tools: [],
      thinking: true
    };
    await streamChatCompletion(
      { ...base, messages: [{ role: "user", content: "hi" }], maxTokens: 1200 },
      () => {}
    );
    const body1 = bodies[0] as { max_tokens: number; thinking?: { type: string; budget_tokens: number } };
    expect(body1.max_tokens).toBe(1200);
    expect(body1.thinking).toEqual({ type: "enabled", budget_tokens: 1199 });

    await streamChatCompletion(
      { ...base, messages: [{ role: "user", content: "hi" }], maxTokens: 1024 },
      () => {}
    );
    const body2 = bodies[1] as { thinking?: unknown };
    expect(body2.thinking).toBeUndefined();
  });
});
