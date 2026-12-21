import type { AssistantReplayMeta, StreamCompletionRequest } from "./contracts";

export function supportsOpenAiCacheKey(req: StreamCompletionRequest, base: string): boolean {
  const mode = req.promptCacheKeyMode ?? "auto";
  if (mode === "never") return false;
  if (mode === "always") return true;
  if (req.provider === "openai") return true;
  try {
    return new URL(base).hostname.toLowerCase() === "api.openai.com";
  } catch {
    return false;
  }
}

export function metaMatchesRoute(
  meta: AssistantReplayMeta,
  req: Pick<StreamCompletionRequest, "provider" | "model">
): boolean {
  if (meta.provider && meta.provider !== req.provider) return false;
  if (meta.model && meta.model !== req.model) return false;
  return true;
}

export type ReasoningRoute = Pick<StreamCompletionRequest, "provider" | "model" | "reasoningReplay" | "turnSeq">;

export function isReplayCandidateMeta(meta: AssistantReplayMeta | undefined): boolean {
  return Boolean(meta && (meta.reasoning !== undefined || meta.reasoningDetails !== undefined));
}

export function shouldReplayReasoningForRoute(
  req: ReasoningRoute,
  meta: AssistantReplayMeta | undefined
): boolean {
  if (!isReplayCandidateMeta(meta) || !meta) return false;
  if (!metaMatchesRoute(meta, req)) return false;
  const mode = req.reasoningReplay ?? "auto";
  if (mode === "never") return false;
  if (mode === "always") return true;
  if (req.provider === "openai" || req.provider === "anthropic") return false;
  if (meta.turnSeq !== undefined && req.turnSeq !== undefined && meta.turnSeq !== req.turnSeq) return false;
  return true;
}

export function thinkingBudgetFor(activeMaxTokens: number): number | null {
  if (!Number.isFinite(activeMaxTokens) || activeMaxTokens <= 1024) return null;
  return Math.max(1024, Math.min(4096, activeMaxTokens - 1));
}
