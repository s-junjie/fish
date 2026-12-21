import { DEFAULT_ENDPOINTS } from "../storage";
import type { StreamCompletionRequest, StreamCompletionResult } from "./contracts";
import { streamOpenAiCompat, parseAffordableMaxTokens } from "./openai";
import { streamAnthropic, parseAnthropicMaxTokensCeiling } from "./anthropic";
import { streamGemini } from "./gemini";
import { isLengthTruncated } from "./shared";

export type {
  AdapterMessage,
  AssistantReplayMeta,
  AssistantThinkingBlock,
  StreamCompletionRequest,
  StreamCompletionResult,
  TokenUsage,
  ToolCall,
  ToolSchema
} from "./contracts";
export { parseAffordableMaxTokens, parseAnthropicMaxTokensCeiling, isLengthTruncated };

export async function streamChatCompletion(
  req: StreamCompletionRequest,
  onTextDelta: (delta: string) => void,
  onToolArgsDelta?: (toolName: string, buffer: string) => void,
  onThinkingDelta?: (delta: string) => void
): Promise<StreamCompletionResult> {
  const base = (req.baseUrl.trim() || DEFAULT_ENDPOINTS[req.provider]).replace(/\/+$/, "");
  if (!req.model) throw new Error("Model is not selected");
  if (req.provider === "anthropic") {
    return streamAnthropic(base, req, onTextDelta, onToolArgsDelta, onThinkingDelta);
  }
  if (req.provider === "gemini") {
    return streamGemini(base, req, onTextDelta, onToolArgsDelta, onThinkingDelta);
  }
  return streamOpenAiCompat(base, req, onTextDelta, onToolArgsDelta, onThinkingDelta);
}
