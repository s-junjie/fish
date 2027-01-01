import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  estimateContextOverhead,
  estimateMessageTokens,
  estimateMessagesTokens,
  estimateTextTokens,
  measureContextTokens,
  resolveCompactionBudget,
  runCompactionIfNeeded
} from "../src/plugins/agent/engine/compaction";
import { AGENT_SYSTEM_PROMPT } from "../src/plugins/agent/engine/prompts";
import { AGENT_TOOLS } from "../src/plugins/agent/engine/tool-schemas";
import type { AdapterMessage, ToolSchema } from "../src/plugins/agent/transport/adapters";
import { defaultByokConfig } from "../src/plugins/agent/storage";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("agent token estimation", () => {
  it("estimates CJK text far above the legacy chars/3.5 heuristic", () => {
    const zh = "设计".repeat(500);
    const tokens = estimateTextTokens(zh);
    expect(zh.length).toBe(1000);
    expect(tokens).toBe(750);
    expect(tokens).toBeGreaterThan(Math.ceil(zh.length / 3.5) * 2);
  });

  it("estimates ASCII, mixed, and JSON text sensibly", () => {
    const ascii = "a".repeat(350);
    const asciiTokens = estimateTextTokens(ascii);
    expect(asciiTokens).toBeGreaterThanOrEqual(90);
    expect(asciiTokens).toBeLessThanOrEqual(115);

    const mixed = "Build 一个 landing page 布局 with 24 cards 和 3 sections 样式与配色";
    const mixedTokens = estimateTextTokens(mixed);
    expect(mixedTokens).toBeGreaterThan(Math.ceil(mixed.length / 3.5));
    expect(mixedTokens).toBeLessThan(mixed.length);

    const json = JSON.stringify({ op: "patch", targetId: "card_1", props: { padding: 16, gap: 12 } });
    const jsonTokens = estimateTextTokens(json);
    expect(jsonTokens).toBeGreaterThan(10);
    expect(jsonTokens).toBeLessThan(json.length);
  });

  it("counts toolCalls, images, and context overhead separately", () => {
    const imageMsg: AdapterMessage = { role: "user", content: "", images: ["data:image/png;base64,AAA"] };
    expect(estimateMessageTokens(imageMsg)).toBe(1000);

    const toolAssistant: AdapterMessage = {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "apply_ops", arguments: { ops: [{ op: "patch", targetId: "x", props: { padding: 8 } }] } }]
    };
    expect(estimateMessageTokens(toolAssistant)).toBeGreaterThan(20);

    const tools: ToolSchema[] = [{ name: "apply_ops", description: "apply", parameters: { type: "object" } }];
    const overhead = estimateContextOverhead("You are FISH Agent.", tools);
    expect(overhead).toBeGreaterThan(20);
    const msgs: AdapterMessage[] = [{ role: "user", content: "你好" }];
    expect(measureContextTokens(msgs, undefined, overhead)).toBe(estimateMessagesTokens(msgs) + overhead);
  });

  it("calibrates delta estimates with the anchor ratio and clamps outliers", () => {
    const msgs: AdapterMessage[] = [{ role: "user", content: "设计稿".repeat(200) }];
    const est = estimateMessagesTokens(msgs);
    const anchor = { inputTokens: 20000, estimatedTokens: 10000 };
    const measured = measureContextTokens(msgs, anchor);
    expect(measured).toBe(20000 + Math.max(0, est - 10000) * 2);

    const high = measureContextTokens(msgs, { inputTokens: 50000, estimatedTokens: 5000 });
    expect(high).toBe(50000 + Math.max(0, est - 5000) * 3);

    const low = measureContextTokens(msgs, { inputTokens: 1000, estimatedTokens: 4000 });
    expect(low).toBeGreaterThanOrEqual(1000);
  });

  it("triggers compaction on a CJK conversation that the legacy heuristic would miss", async () => {
    const contextWindow = 16384;
    const budget = resolveCompactionBudget(contextWindow);
    const messages: AdapterMessage[] = [
      { role: "user", content: "设计".repeat(4000) },
      { role: "assistant", content: "已更新。" },
      { role: "user", content: "布局".repeat(4000) },
      { role: "assistant", content: "继续。" }
    ];
    const legacyEstimate = messages.reduce((sum, m) => sum + Math.ceil(m.content.length / 3.5), 0);
    expect(legacyEstimate).toBeLessThan(budget.thresholdTokens);
    expect(estimateMessagesTokens(messages)).toBeGreaterThanOrEqual(budget.thresholdTokens);

    let captured: { messages?: unknown[]; tools?: unknown[] } = {};
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      captured = JSON.parse(String(init?.body ?? "{}")) as typeof captured;
      return new Response(
        'data: {"choices":[{"delta":{"content":"摘要：保留卡片布局与配色。"}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const tools: ToolSchema[] = [{ name: "apply_ops", description: "apply", parameters: { type: "object" } }];
    const outcome = await runCompactionIfNeeded({
      messages,
      config: { ...defaultByokConfig(), provider: "openai", baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "gpt-4o" },
      systemPrompt: "SYS_EXACT",
      tools,
      contextWindow
    });
    expect(outcome.stage).toBe("summary");
    expect(captured.tools?.length).toBe(1);
    expect(messages[0].role).toBe("user");
    expect(messages[0].content).toContain("<context_checkpoint>");
    expect(messages[0].content).toContain("摘要：保留卡片布局与配色。");
    expect(messages.length).toBeLessThan(4);
  });

  it("counts fixed overhead when deciding pressure", async () => {
    const contextWindow = 16384;
    const budget = resolveCompactionBudget(contextWindow);
    const messages: AdapterMessage[] = [
      { role: "user", content: "a".repeat(12000) },
      { role: "assistant", content: "done" },
      { role: "user", content: "b".repeat(12000) },
      { role: "assistant", content: "done" }
    ];
    const base = estimateMessagesTokens(messages);
    expect(base).toBeLessThan(budget.thresholdTokens);
    const overhead = budget.thresholdTokens - base + 16;
    globalThis.fetch = (async () =>
      new Response('data: {"choices":[{"delta":{"content":"checkpoint"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { "Content-Type": "text/event-stream" }
      })) as typeof fetch;
    const outcome = await runCompactionIfNeeded({
      messages,
      config: { ...defaultByokConfig(), provider: "openai", baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "gpt-4o" },
      systemPrompt: "SYS",
      tools: [],
      contextWindow,
      overheadTokens: overhead
    });
    expect(outcome.stage).not.toBe("none");
  });

  it("enforces token and character budget gates on AGENT_TOOLS and AGENT_SYSTEM_PROMPT", () => {
    const toolsJson = JSON.stringify(AGENT_TOOLS);
    const toolsTokens = estimateTextTokens(toolsJson);
    expect(toolsJson.length).toBeLessThanOrEqual(10500);
    expect(toolsTokens).toBeLessThanOrEqual(3500);
    expect(AGENT_SYSTEM_PROMPT.length).toBeLessThanOrEqual(4500);
  });
});
