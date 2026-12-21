import { streamSse, TransportError } from "./sse-client";
import type {
  AssistantThinkingBlock,
  StreamCompletionRequest,
  StreamCompletionResult,
  ToolCall
} from "./contracts";
import { metaMatchesRoute, thinkingBudgetFor } from "./capabilities";
import { finalizeToolCalls, readNum, safeJsonParse, splitDataUrl } from "./shared";

const ANTHROPIC_MAX_TOKENS = 256_000;
const anthropicModelCaps = new Map<string, number>();

export function parseAnthropicMaxTokensCeiling(err: unknown): number | null {
  const status = err instanceof TransportError ? err.status : undefined;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (status !== undefined && status !== 400) return null;
  if (!/max_tokens|output\s+tokens/i.test(msg)) return null;
  const m =
    /max_tokens[^0-9]*\d+\s*>\s*(\d+)/i.exec(msg) ??
    /max_tokens[^0-9]*(?:<=|at most|cannot exceed|exceeds?)\s*(\d+)/i.exec(msg) ??
    /maximum allowed(?:\s+number of)?\s+(?:output\s+)?tokens[^0-9]*(\d+)/i.exec(msg);
  if (!m) return null;
  const cap = Number(m[1]);
  if (!Number.isFinite(cap) || cap < 256 || cap >= ANTHROPIC_MAX_TOKENS) return null;
  return cap;
}

function markLastAnthropicCacheBlock(messages: unknown[]): void {
  const last = messages[messages.length - 1] as { role?: string; content?: unknown } | undefined;
  if (!last) return;
  const cache = { type: "ephemeral" };
  if (typeof last.content === "string") {
    last.content = [{ type: "text", text: last.content, cache_control: cache }];
    return;
  }
  if (Array.isArray(last.content) && last.content.length > 0) {
    const blocks = last.content as Record<string, unknown>[];
    const tail = blocks[blocks.length - 1];
    if (tail && typeof tail === "object") blocks[blocks.length - 1] = { ...tail, cache_control: cache };
  }
}

function buildAnthropicMessages(req: StreamCompletionRequest, allowThinking: boolean): unknown[] {
  const built: unknown[] = [];
  const pushUserBlocks = (blocks: unknown[]) => {
    const last = built[built.length - 1] as { role?: string; content?: unknown } | undefined;
    if (last && last.role === "user") {
      if (!Array.isArray(last.content)) {
        last.content = [{ type: "text", text: String(last.content ?? "") }];
      }
      (last.content as unknown[]).push(...blocks);
      return;
    }
    built.push({ role: "user", content: blocks });
  };
  for (const m of req.messages) {
    if (m.role === "user") {
      const blocks: unknown[] = [];
      for (const url of m.images ?? []) {
        const parsed = splitDataUrl(url);
        if (parsed) {
          blocks.push({ type: "image", source: { type: "base64", media_type: parsed.mimeType, data: parsed.data } });
        }
      }
      if (m.content || blocks.length === 0) blocks.push({ type: "text", text: m.content });
      pushUserBlocks(blocks);
    } else if (m.role === "assistant") {
      const blocks: unknown[] = [];
      if (allowThinking && m.meta?.thinkingBlocks && metaMatchesRoute(m.meta, req)) {
        for (const tb of m.meta.thinkingBlocks) {
          if (tb.type === "redacted_thinking") {
            blocks.push({ type: "redacted_thinking", data: tb.data ?? "" });
          } else if (tb.signature) {
            blocks.push({ type: "thinking", thinking: tb.text ?? "", signature: tb.signature });
          }
        }
      }
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const tc of m.toolCalls ?? []) {
        blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.arguments });
      }
      built.push({ role: "assistant", content: blocks.length > 0 ? blocks : [{ type: "text", text: "" }] });
    } else {
      pushUserBlocks([{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }]);
    }
  }
  return built;
}

export async function streamAnthropic(
  base: string,
  req: StreamCompletionRequest,
  onTextDelta: (delta: string) => void,
  onToolArgsDelta?: (toolName: string, buffer: string) => void,
  onThinkingDelta?: (delta: string) => void
): Promise<StreamCompletionResult> {
  const capKey = `${base}::${req.model}`;
  let activeMaxTokens = req.maxTokens ?? anthropicModelCaps.get(capKey) ?? ANTHROPIC_MAX_TOKENS;
  let text = "";
  let finishReason: string | undefined;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  let cacheWriteTokens = 0;
  const blocks = new Map<
    number,
    { type: string; id: string; name: string; json: string; text: string; signature: string; data: string }
  >();
  const cache = { type: "ephemeral" };
  const stableCache: Record<string, unknown> = req.longCacheRetention ? { type: "ephemeral", ttl: "1h" } : cache;
  const tools = req.tools.map((t, i) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
    ...(i === req.tools.length - 1 ? { cache_control: stableCache } : {})
  }));

  for (let capAttempt = 0; capAttempt < 2; capAttempt += 1) {
    text = "";
    finishReason = undefined;
    inputTokens = 0;
    outputTokens = 0;
    cachedTokens = 0;
    cacheWriteTokens = 0;
    blocks.clear();
    const budget = req.thinking ? thinkingBudgetFor(activeMaxTokens) : null;
    const allowThinking = Boolean(req.thinking) && budget !== null;
    const messages = buildAnthropicMessages(req, allowThinking);
    markLastAnthropicCacheBlock(messages);

    try {
      await streamSse(
        `${base}/messages`,
        {
          method: "POST",
          signal: req.signal,
          headers: {
            "Content-Type": "application/json",
            "x-api-key": req.apiKey.trim(),
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
          },
          body: JSON.stringify({
            model: req.model,
            max_tokens: activeMaxTokens,
            stream: true,
            ...(allowThinking && budget !== null
              ? { thinking: { type: "enabled", budget_tokens: budget } }
              : {}),
            system: [{ type: "text", text: req.systemPrompt, cache_control: stableCache }],
            messages,
            tools
          })
        },
        (ev) => {
          let chunk: Record<string, unknown>;
          try {
            chunk = JSON.parse(ev.data) as Record<string, unknown>;
          } catch {
            return;
          }
          const absorbUsage = (u: Record<string, unknown> | undefined) => {
            if (!u) return;
            const inp = readNum(u.input_tokens);
            const out = readNum(u.output_tokens);
            const read = readNum(u.cache_read_input_tokens);
            const write = readNum(u.cache_creation_input_tokens);
            if (inp) inputTokens = inp;
            if (out) outputTokens = out;
            if (read) cachedTokens = read;
            if (write) cacheWriteTokens = write;
          };
          if (chunk.type === "message_start") {
            const msg = chunk.message as { usage?: Record<string, unknown> } | undefined;
            absorbUsage(msg?.usage);
          } else if (chunk.type === "message_delta") {
            absorbUsage(chunk.usage as Record<string, unknown> | undefined);
            const delta = chunk.delta as { stop_reason?: unknown } | undefined;
            if (typeof delta?.stop_reason === "string" && delta.stop_reason) finishReason = delta.stop_reason;
          } else if (chunk.type === "content_block_start") {
            const idx = typeof chunk.index === "number" ? chunk.index : 0;
            const cb = chunk.content_block as Record<string, unknown> | undefined;
            if (cb?.type === "tool_use") {
              const name = String(cb.name ?? "");
              blocks.set(idx, {
                type: "tool_use",
                id: String(cb.id ?? `call_${idx}`),
                name,
                json: "",
                text: "",
                signature: "",
                data: ""
              });
              if (name && onToolArgsDelta) onToolArgsDelta(name, "");
            } else if (cb?.type === "thinking") {
              blocks.set(idx, {
                type: "thinking",
                id: "",
                name: "",
                json: "",
                text: typeof cb.thinking === "string" ? cb.thinking : "",
                signature: typeof cb.signature === "string" ? cb.signature : "",
                data: ""
              });
            } else if (cb?.type === "redacted_thinking") {
              blocks.set(idx, {
                type: "redacted_thinking",
                id: "",
                name: "",
                json: "",
                text: "",
                signature: "",
                data: typeof cb.data === "string" ? cb.data : ""
              });
            }
          } else if (chunk.type === "content_block_delta") {
            const idx = typeof chunk.index === "number" ? chunk.index : 0;
            const delta = chunk.delta as Record<string, unknown> | undefined;
            if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") {
              const entry = blocks.get(idx);
              if (entry && entry.type === "thinking") entry.text += delta.thinking;
              onThinkingDelta?.(delta.thinking);
            } else if (delta?.type === "signature_delta" && typeof delta.signature === "string") {
              const entry = blocks.get(idx);
              if (entry && entry.type === "thinking") entry.signature += delta.signature;
            } else if (delta?.type === "text_delta" && typeof delta.text === "string") {
              text += delta.text;
              onTextDelta(delta.text);
            } else if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
              const entry = blocks.get(idx);
              if (entry) {
                entry.json += delta.partial_json;
                if (entry.name && onToolArgsDelta) onToolArgsDelta(entry.name, entry.json);
              }
            }
          }
        }
      );
      break;
    } catch (err) {
      const cap = parseAnthropicMaxTokensCeiling(err);
      if (capAttempt < 1 && cap !== null && cap < activeMaxTokens) {
        anthropicModelCaps.set(capKey, cap);
        activeMaxTokens = cap;
        continue;
      }
      throw err;
    }
  }

  const orderedBlocks = [...blocks.entries()].sort((a, b) => a[0] - b[0]);
  const parsedCalls: ToolCall[] = orderedBlocks
    .filter(([, b]) => b.type === "tool_use" && b.name)
    .map(([, b]) => ({
      id: b.id,
      name: b.name,
      arguments: safeJsonParse(b.json)
    }));
  const thinkingBlocks: AssistantThinkingBlock[] = [];
  for (const [, b] of orderedBlocks) {
    if (b.type === "thinking" && b.signature) thinkingBlocks.push({ text: b.text, signature: b.signature });
    else if (b.type === "redacted_thinking" && b.data) thinkingBlocks.push({ type: "redacted_thinking", data: b.data });
  }
  const { toolCalls, truncatedToolCalls } = finalizeToolCalls(parsedCalls, finishReason);

  const totalInput = inputTokens + cachedTokens + cacheWriteTokens;
  const totalTokens = totalInput + outputTokens;
  const usage =
    totalTokens > 0
      ? {
          inputTokens: totalInput,
          outputTokens,
          totalTokens,
          ...(cachedTokens > 0 ? { cachedTokens } : {}),
          ...(cacheWriteTokens > 0 ? { cacheWriteTokens } : {})
        }
      : undefined;
  return {
    text,
    toolCalls,
    ...(truncatedToolCalls ? { truncatedToolCalls } : {}),
    ...(usage ? { usage } : {}),
    ...(finishReason ? { finishReason } : {}),
    ...(thinkingBlocks.length > 0 ? { meta: { thinkingBlocks } } : {})
  };
}
