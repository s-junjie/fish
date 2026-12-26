import type { ProviderId } from "../storage";

export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface AssistantThinkingBlock {
  type?: "thinking" | "redacted_thinking";
  text?: string;
  signature?: string;
  data?: string;
}

export interface AssistantReplayMeta {
  reasoning?: string;
  reasoningDetails?: unknown;
  thinkingBlocks?: AssistantThinkingBlock[];
  provider?: string;
  model?: string;
  turnSeq?: number;
}

export type AdapterMessage =
  | { role: "user"; content: string; images?: string[] }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[]; meta?: AssistantReplayMeta }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export interface StreamCompletionRequest {
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  messages: AdapterMessage[];
  tools: ToolSchema[];
  maxTokens?: number;
  contextWindow?: number;
  estimatedInputTokens?: number;
  cacheKey?: string;
  longCacheRetention?: boolean;
  sharedPrefixMessageIndex?: number;
  promptCacheKeyMode?: "auto" | "always" | "never";
  reasoningReplay?: "auto" | "always" | "never";
  thinking?: boolean;
  turnSeq?: number;
  signal?: AbortSignal;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
}

export interface StreamCompletionResult {
  text: string;
  toolCalls: ToolCall[];
  truncatedToolCalls?: string[];
  resolvedMaxTokens?: number;
  usage?: TokenUsage;
  finishReason?: string;
  meta?: AssistantReplayMeta;
}
