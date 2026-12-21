import type { ToolCall, TokenUsage } from "./contracts";
import { parseLenientToolJson } from "./tool-json";

export function readNum(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

export function parseOpenAiUsage(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>;
  const inputTokens = readNum(u.prompt_tokens ?? u.input_tokens);
  const outputTokens = readNum(u.completion_tokens ?? u.output_tokens);
  const totalTokens = readNum(u.total_tokens) || inputTokens + outputTokens;
  const details = (u.prompt_tokens_details ?? u.input_tokens_details) as Record<string, unknown> | undefined;
  const cachedTokens = readNum(
    details?.cached_tokens ?? u.cached_tokens ?? u.prompt_cache_hit_tokens ?? u.cache_read_input_tokens
  );
  if (totalTokens === 0 && inputTokens === 0 && outputTokens === 0) return undefined;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cachedTokens > 0 ? { cachedTokens } : {})
  };
}

export function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  const parsed = parseLenientToolJson(raw);
  if (!parsed.ok) {
    return { _raw: raw, _parseError: parsed.error };
  }
  const v = parsed.value;
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : { value: v };
}

export function splitDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  return m ? { mimeType: m[1], data: m[2] } : null;
}

export function isLengthTruncated(finishReason?: string): boolean {
  if (!finishReason) return false;
  const r = finishReason.toLowerCase();
  return r === "length" || r === "max_tokens";
}

export function finalizeToolCalls(
  calls: ToolCall[],
  finishReason?: string
): { toolCalls: ToolCall[]; truncatedToolCalls?: string[] } {
  if (isLengthTruncated(finishReason) && calls.length > 0) {
    return { toolCalls: [], truncatedToolCalls: calls.map((c) => c.name) };
  }
  return { toolCalls: calls };
}
