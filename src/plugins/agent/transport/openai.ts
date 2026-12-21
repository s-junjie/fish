import { streamSse, TransportError } from "./sse-client";
import type {
  StreamCompletionRequest,
  StreamCompletionResult,
  TokenUsage,
  ToolCall
} from "./contracts";
import { shouldReplayReasoningForRoute, supportsOpenAiCacheKey } from "./capabilities";
import {
  finalizeToolCalls,
  parseOpenAiUsage,
  safeJsonParse
} from "./shared";

const MIN_AFFORDABLE_MAX_TOKENS = 512;

export function parseAffordableMaxTokens(err: unknown): number | null {
  const status = err instanceof TransportError ? err.status : undefined;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (status !== undefined && status !== 402) return null;
  const m = /can only afford\s+(\d+)/i.exec(msg);
  if (!m) return null;
  const raw = Number(m[1]);
  if (!Number.isFinite(raw) || raw < MIN_AFFORDABLE_MAX_TOKENS) return null;
  return Math.max(MIN_AFFORDABLE_MAX_TOKENS, Math.floor(raw * 0.95));
}

function mergeDetailField(existing: Record<string, unknown>, key: string, value: unknown): void {
  if (typeof value !== "string" || !["text", "summary", "data", "signature"].includes(key)) {
    existing[key] = value;
    return;
  }
  const prev = typeof existing[key] === "string" ? (existing[key] as string) : "";
  if (!prev) existing[key] = value;
  else if (value === prev) existing[key] = prev;
  else if (value.startsWith(prev)) existing[key] = value;
  else existing[key] = prev + value;
}

function mergeReasoningDetail(details: Array<Record<string, unknown>>, item: unknown): void {
  if (!item || typeof item !== "object") return;
  const rec = item as Record<string, unknown>;
  let pos = -1;
  if (rec.index !== undefined) {
    pos = details.findIndex(
      (d) => d.index === rec.index && (rec.type === undefined || d.type === rec.type)
    );
  } else if (rec.id !== undefined) {
    pos = details.findIndex(
      (d) => d.id === rec.id && (rec.type === undefined || d.type === rec.type)
    );
  } else if (typeof rec.text === "string" || typeof rec.summary === "string") {
    for (let i = details.length - 1; i >= 0; i -= 1) {
      if (details[i].type === rec.type) {
        pos = i;
        break;
      }
    }
  }
  if (pos < 0) {
    details.push({ ...rec });
    return;
  }
  const existing = details[pos];
  for (const [k, v] of Object.entries(rec)) mergeDetailField(existing, k, v);
}

function reasoningUiTextFromDetails(items: unknown[]): string {
  let out = "";
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.text === "string") out += rec.text;
    else if (typeof rec.summary === "string") out += rec.summary;
  }
  return out;
}

export async function streamOpenAiCompat(
  base: string,
  req: StreamCompletionRequest,
  onTextDelta: (delta: string) => void,
  onToolArgsDelta?: (toolName: string, buffer: string) => void,
  onThinkingDelta?: (delta: string) => void
): Promise<StreamCompletionResult> {
  const messages: unknown[] = [{ role: "system", content: req.systemPrompt }];
  for (const m of req.messages) {
    if (m.role === "user") {
      if (m.images && m.images.length > 0) {
        const parts: unknown[] = [{ type: "text", text: m.content }];
        for (const url of m.images) parts.push({ type: "image_url", image_url: { url } });
        messages.push({ role: "user", content: parts });
      } else {
        messages.push({ role: "user", content: m.content });
      }
    } else if (m.role === "assistant") {
      const entry: Record<string, unknown> = { role: "assistant", content: m.content || null };
      if (m.toolCalls && m.toolCalls.length > 0) {
        entry.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) }
        }));
      }
      if (shouldReplayReasoningForRoute(req, m.meta)) {
        if (m.meta?.reasoning) entry.reasoning_content = m.meta.reasoning;
        if (m.meta?.reasoningDetails !== undefined) entry.reasoning_details = m.meta.reasoningDetails;
      }
      messages.push(entry);
    } else {
      messages.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
    }
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (req.apiKey.trim()) headers.Authorization = `Bearer ${req.apiKey.trim()}`;
  if (req.provider === "openrouter") {
    headers["X-Title"] = "FISH";
  }

  let text = "";
  let metaReasoning = "";
  let metaDetails: Array<Record<string, unknown>> = [];
  let usage: TokenUsage | undefined;
  let finishReason: string | undefined;
  const pendingCalls = new Map<number, { id: string; name: string; args: string }>();
  let activeMaxTokens = req.maxTokens;
  const baseBody: Record<string, unknown> = {
    model: req.model,
    stream: true,
    stream_options: { include_usage: true },
    messages,
    tools: req.tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters }
    })),
    tool_choice: "auto"
  };
  if (req.cacheKey && supportsOpenAiCacheKey(req, base)) {
    baseBody.prompt_cache_key = req.cacheKey;
    if (req.longCacheRetention && req.provider === "openai") baseBody.prompt_cache_retention = "24h";
  }

  for (let capAttempt = 0; capAttempt < 3; capAttempt += 1) {
    text = "";
    metaReasoning = "";
    metaDetails = [];
    usage = undefined;
    finishReason = undefined;
    pendingCalls.clear();
    const body: Record<string, unknown> = { ...baseBody };
    if (activeMaxTokens !== undefined) {
      if (req.provider === "openai") body.max_completion_tokens = activeMaxTokens;
      else body.max_tokens = activeMaxTokens;
    }

    try {
      await streamSse(
        `${base}/chat/completions`,
        {
          method: "POST",
          headers,
          signal: req.signal,
          body: JSON.stringify(body)
        },
        (ev) => {
          let chunk: Record<string, unknown>;
          try {
            chunk = JSON.parse(ev.data) as Record<string, unknown>;
          } catch {
            return;
          }
          const chunkUsage = parseOpenAiUsage(chunk.usage);
          if (chunkUsage) usage = chunkUsage;
          const choices = Array.isArray(chunk.choices) ? (chunk.choices as Array<Record<string, unknown>>) : [];
          if (typeof choices[0]?.finish_reason === "string" && choices[0].finish_reason) {
            finishReason = choices[0].finish_reason;
          }
          const delta = choices[0]?.delta as Record<string, unknown> | undefined;
          if (!delta) return;
          const directReasoning =
            typeof delta.reasoning_content === "string"
              ? delta.reasoning_content
              : typeof delta.reasoning === "string"
                ? delta.reasoning
                : "";
          if (directReasoning) {
            metaReasoning += directReasoning;
            if (onThinkingDelta) onThinkingDelta(directReasoning);
          }
          if (Array.isArray(delta.reasoning_details)) {
            const items = delta.reasoning_details as unknown[];
            for (const item of items) mergeReasoningDetail(metaDetails, item);
            const uiText = reasoningUiTextFromDetails(items);
            if (!directReasoning && uiText && onThinkingDelta) onThinkingDelta(uiText);
          }
          if (typeof delta.content === "string" && delta.content) {
            text += delta.content;
            onTextDelta(delta.content);
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const rawTc of delta.tool_calls as Array<Record<string, unknown>>) {
              const idx = typeof rawTc.index === "number" ? rawTc.index : 0;
              const acc = pendingCalls.get(idx) ?? { id: "", name: "", args: "" };
              if (typeof rawTc.id === "string" && rawTc.id) acc.id = rawTc.id;
              const fn = rawTc.function as { name?: string; arguments?: string } | undefined;
              if (fn?.name) {
                acc.name += fn.name;
                if (onToolArgsDelta && !fn.arguments) onToolArgsDelta(acc.name, acc.args);
              }
              if (fn?.arguments) {
                acc.args += fn.arguments;
                if (acc.name && onToolArgsDelta) onToolArgsDelta(acc.name, acc.args);
              }
              pendingCalls.set(idx, acc);
            }
          }
        }
      );
      break;
    } catch (err) {
      const affordable = parseAffordableMaxTokens(err);
      if (capAttempt < 2 && affordable !== null && (activeMaxTokens === undefined || affordable < activeMaxTokens)) {
        activeMaxTokens = affordable;
        continue;
      }
      throw err;
    }
  }

  const parsedCalls: ToolCall[] = [...pendingCalls.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, tc]) => Boolean(tc.name))
    .map(([idx, tc]) => ({
      id: tc.id || `call_${idx}`,
      name: tc.name,
      arguments: safeJsonParse(tc.args)
    }));
  const { toolCalls, truncatedToolCalls } = finalizeToolCalls(parsedCalls, finishReason);

  return {
    text,
    toolCalls,
    ...(truncatedToolCalls ? { truncatedToolCalls } : {}),
    ...(activeMaxTokens !== undefined && activeMaxTokens !== req.maxTokens
      ? { resolvedMaxTokens: activeMaxTokens }
      : {}),
    ...(usage ? { usage } : {}),
    ...(finishReason ? { finishReason } : {}),
    ...(metaReasoning || metaDetails.length > 0
      ? {
          meta: {
            ...(metaReasoning ? { reasoning: metaReasoning } : {}),
            ...(metaDetails.length > 0 ? { reasoningDetails: metaDetails } : {})
          }
        }
      : {})
  };
}
