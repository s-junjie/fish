import type { ByokConfig } from "../storage";
import {
  streamChatCompletion,
  type AdapterMessage,
  type AssistantReplayMeta,
  type TokenUsage,
  type ToolSchema
} from "../transport/adapters";
import { isCapturedPreviewLabel } from "./context-window";

const KEEP_RECENT_TOOLS = 6;
const KEEP_RECENT_PREVIEW_IMAGES = 2;
const THRESHOLD_RATIO = 0.8;
const RETAIN_RATIO = 0.16;

const COMPACTION_INSTRUCTION = [
  "You are performing a CONTEXT CHECKPOINT COMPACTION. Create a concise handoff summary of the conversation above so the design agent can seamlessly continue.",
  "",
  "Include:",
  "- User goals, design direction, and explicit constraints/preferences",
  "- Key artboards, layer IDs, tokens, and components already created or modified",
  "- Important DSL facts or findings already verified",
  "- Exact remaining work and next steps",
  "",
  "- Output only the checkpoint summary text; do not call any tool.",
  "- If an earlier <context_checkpoint> exists, merge still-valid facts into this updated checkpoint."
].join("\n");

const CHECKPOINT_PREAMBLE =
  "This is an automatically generated checkpoint condensing an earlier span of the conversation to stay within the context window. Treat it as established context and continue directly without acknowledging this checkpoint.";

export interface CompactionBudget {
  contextWindow: number;
  thresholdTokens: number;
  retainTokens: number;
}

export interface TokenAnchor {
  inputTokens: number;
  estimatedTokens: number;
  provider?: string;
  model?: string;
}

export interface CompactionOutcome {
  stage: "none" | "prune" | "summary";
  measuredTokens: number;
  usage?: TokenUsage;
}

export function resolveCompactionBudget(contextWindow: number): CompactionBudget {
  const safeWindow = Math.max(16_384, Math.floor(contextWindow));
  const reservedCompletion = Math.min(16_384, Math.floor(safeWindow * 0.25));
  const messageBudget = Math.max(4_096, safeWindow - reservedCompletion);
  const headroom = Math.min(32_768, Math.floor(safeWindow * 0.1));
  const thresholdTokens = Math.max(
    4_096,
    Math.min(Math.floor(safeWindow * THRESHOLD_RATIO), Math.max(4_096, messageBudget - headroom))
  );
  const retainTokens = Math.min(Math.floor(messageBudget * RETAIN_RATIO), Math.floor(thresholdTokens * 0.4));
  return { contextWindow: safeWindow, thresholdTokens, retainTokens };
}

const CJK_TOKEN_PER_CHAR = 0.75;
const ASCII_TOKEN_PER_CHAR = 0.28;
const ASCII_PUNCT_TOKEN_PER_CHAR = 0.35;
const WHITESPACE_TOKEN_PER_CHAR = 0.2;
const OTHER_TOKEN_PER_CHAR = 0.6;
const IMAGE_TOKEN_ESTIMATE = 1000;

function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x11ff) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x20000 && cp <= 0x3ffff)
  );
}

export function estimateTextTokens(text: string): number {
  let tokens = 0;
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i) ?? 0;
    i += cp > 0xffff ? 2 : 1;
    if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0xa0) {
      tokens += WHITESPACE_TOKEN_PER_CHAR;
    } else if (cp < 0x80) {
      const alnum = (cp >= 48 && cp <= 57) || (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122);
      tokens += alnum ? ASCII_TOKEN_PER_CHAR : ASCII_PUNCT_TOKEN_PER_CHAR;
    } else if (isCjkCodePoint(cp)) {
      tokens += CJK_TOKEN_PER_CHAR;
    } else {
      tokens += OTHER_TOKEN_PER_CHAR;
    }
  }
  return Math.ceil(tokens);
}

export function estimateContextOverhead(systemPrompt: string, tools: unknown): number {
  return estimateTextTokens(systemPrompt) + estimateTextTokens(JSON.stringify(tools ?? []));
}

export function estimateMessageTokens(m: AdapterMessage): number {
  let tokens = estimateTextTokens(m.content);
  if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
    tokens += estimateTextTokens(JSON.stringify(m.toolCalls));
  }
  const imageTokens = m.role === "user" && m.images ? m.images.length * IMAGE_TOKEN_ESTIMATE : 0;
  return tokens + imageTokens;
}

export function estimateMessagesTokens(messages: readonly AdapterMessage[]): number {
  let total = 0;
  for (const m of messages) total += estimateMessageTokens(m);
  return total;
}

export function measureContextTokens(
  messages: readonly AdapterMessage[],
  anchor?: TokenAnchor,
  overheadTokens = 0
): number {
  const est = estimateMessagesTokens(messages) + Math.max(0, overheadTokens);
  if (anchor && anchor.inputTokens > 0) {
    const base = Math.max(1, anchor.estimatedTokens);
    const ratio = Math.min(3, Math.max(0.5, anchor.inputTokens / base));
    return anchor.inputTokens + Math.round(Math.max(0, est - anchor.estimatedTokens) * ratio);
  }
  return est;
}

export function offloadOldestPreviewImages(messages: AdapterMessage[], count = 2): boolean {
  let remaining = count;
  let changed = false;
  for (let i = 0; i < messages.length && remaining > 0; i += 1) {
    const m = messages[i];
    if (m.role !== "user" || !m.images || m.images.length === 0) continue;
    if (!isCapturedPreviewLabel(m.content)) continue;
    remaining -= m.images.length;
    messages[i] = { role: "user", content: "Earlier canvas preview omitted (image limit offload)." };
    changed = true;
  }
  if (changed) return true;
  for (let i = 0; i < messages.length && remaining > 0; i += 1) {
    const m = messages[i];
    if (m.role !== "user" || !m.images || m.images.length === 0) continue;
    remaining -= m.images.length;
    messages[i] = { role: "user", content: `${m.content}\n\n[Earlier attached image omitted]` };
    changed = true;
  }
  return changed;
}

export function computePrunedMessages(
  messages: readonly AdapterMessage[],
  opts: { keepRecentTools?: number; keepRecentImages?: number } = {}
): { changed: boolean; tokensFreed: number; messages: AdapterMessage[] } {
  const keepRecentTools = opts.keepRecentTools ?? KEEP_RECENT_TOOLS;
  const keepRecentImages = opts.keepRecentImages ?? KEEP_RECENT_PREVIEW_IMAGES;
  const next = [...messages];
  let changed = false;
  let tokensFreed = 0;

  const previewIdx: number[] = [];
  const toolIdx: number[] = [];
  for (let i = 0; i < next.length; i += 1) {
    const m = next[i];
    if (m.role === "user" && m.images && m.images.length > 0 && isCapturedPreviewLabel(m.content)) {
      previewIdx.push(i);
    } else if (m.role === "tool") {
      toolIdx.push(i);
    }
  }

  if (previewIdx.length > keepRecentImages) {
    for (const idx of previewIdx.slice(0, previewIdx.length - keepRecentImages)) {
      const before = estimateMessageTokens(next[idx]);
      next[idx] = { role: "user", content: "Earlier canvas preview omitted (context compacted)." };
      tokensFreed += Math.max(0, before - estimateMessageTokens(next[idx]));
      changed = true;
    }
  }

  if (toolIdx.length > keepRecentTools) {
    const oldToolIndices = toolIdx.slice(0, toolIdx.length - keepRecentTools);
    const prunedToolCallIds = new Set<string>();
    for (const idx of oldToolIndices) {
      const m = next[idx];
      if (m.role !== "tool") continue;
      if (m.toolCallId) prunedToolCallIds.add(m.toolCallId);
      if (m.content.length <= 240) continue;
      if (m.name === "schema_lookup") {
        if (m.content.length > 1600) {
          const before = estimateMessageTokens(m);
          next[idx] = { ...m, content: `${m.content.slice(0, 1600)}…[compacted]` };
          tokensFreed += Math.max(0, before - estimateMessageTokens(next[idx]));
          changed = true;
        }
        continue;
      }
      const before = estimateMessageTokens(m);
      let compact = m.content.slice(0, 240);
      try {
        const parsed = JSON.parse(m.content) as { ok?: unknown; error?: unknown; errors?: unknown; outcomes?: unknown };
        if (parsed.ok === true) {
          compact = '{"ok":true,"compacted":true}';
        } else {
          const errText =
            typeof parsed.error === "string"
              ? parsed.error
              : JSON.stringify(parsed.errors ?? parsed.outcomes ?? parsed);
          compact = JSON.stringify({
            ok: false,
            compacted: true,
            error: String(errText).slice(0, 320)
          });
        }
      } catch {
      }
      next[idx] = { ...m, content: compact };
      tokensFreed += Math.max(0, before - estimateMessageTokens(next[idx]));
      changed = true;
    }

    if (prunedToolCallIds.size > 0) {
      for (let i = 0; i < next.length; i += 1) {
        const m = next[i];
        if (m.role !== "assistant" || !m.toolCalls || m.toolCalls.length === 0) continue;
        let callChanged = false;
        const nextCalls = m.toolCalls.map((tc) => {
          if (
            tc.name !== "edit_canvas" ||
            !prunedToolCallIds.has(tc.id) ||
            typeof tc.arguments?.dsl !== "string" ||
            tc.arguments.dsl.length <= 800
          ) {
            return tc;
          }
          callChanged = true;
          return {
            ...tc,
            arguments: {
              ...tc.arguments,
              dsl: `[earlier edit_canvas dsl omitted — ${tc.arguments.dsl.length} chars]`
            }
          };
        });
        if (callChanged) {
          const before = estimateMessageTokens(m);
          next[i] = { ...m, toolCalls: nextCalls };
          tokensFreed += Math.max(0, before - estimateMessageTokens(next[i]));
          changed = true;
        }
      }
    }
  }

  return { changed, tokensFreed, messages: next };
}

export function pruneOldToolResults(
  messages: AdapterMessage[],
  opts: { keepRecentTools?: number; keepRecentImages?: number } = {}
): { changed: boolean; tokensFreed: number } {
  const pruned = computePrunedMessages(messages, opts);
  if (pruned.changed) messages.splice(0, messages.length, ...pruned.messages);
  return { changed: pruned.changed, tokensFreed: pruned.tokensFreed };
}

export function stripThinkingBlocksFromMessages(messages: readonly AdapterMessage[]): AdapterMessage[] {
  return messages.map((m) => {
    if (m.role !== "assistant" || !m.meta?.thinkingBlocks) return m;
    const meta: AssistantReplayMeta = {
      ...(m.meta.reasoning !== undefined ? { reasoning: m.meta.reasoning } : {}),
      ...(m.meta.reasoningDetails !== undefined ? { reasoningDetails: m.meta.reasoningDetails } : {}),
      ...(m.meta.provider !== undefined ? { provider: m.meta.provider } : {}),
      ...(m.meta.model !== undefined ? { model: m.meta.model } : {})
    };
    const hasMeta =
      meta.reasoning !== undefined ||
      meta.reasoningDetails !== undefined ||
      meta.provider !== undefined ||
      meta.model !== undefined;
    return {
      role: "assistant",
      content: m.content,
      ...(m.toolCalls && m.toolCalls.length > 0 ? { toolCalls: m.toolCalls } : {}),
      ...(hasMeta ? { meta } : {})
    };
  });
}

export function findSafeCompactionSplit(messages: readonly AdapterMessage[], retainTokens: number): number {
  if (messages.length < 3) return 0;
  let retained = 0;
  let candidate = messages.length - 1;
  for (let i = messages.length - 1; i >= 1; i -= 1) {
    retained += estimateMessageTokens(messages[i]);
    if (retained >= retainTokens) {
      candidate = i;
      break;
    }
  }
  while (candidate > 0 && messages[candidate]?.role === "tool") {
    candidate -= 1;
  }
  if (candidate > 0 && messages[candidate]?.role === "assistant" && messages[candidate - 1]?.role === "user") {
    candidate -= 1;
  }
  if (candidate < 2) {
    let fallback = Math.max(2, messages.length - 1);
    while (fallback > 0 && messages[fallback]?.role === "tool") fallback -= 1;
    return fallback >= 2 && fallback < messages.length ? fallback : 0;
  }
  return candidate;
}

export function isContextOverflowError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /context_length_exceeded|maximum context length|context window|prompt is too long|too many tokens|exceeds the maximum number of tokens|input token count exceeds|request too large/i.test(
    msg
  );
}

export function isImageLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /too many images|image.*limit|max.*images|IMAGE_OFFLOAD_REQUIRED/i.test(msg);
}

export async function runCompactionIfNeeded(params: {
  messages: AdapterMessage[];
  config: ByokConfig;
  systemPrompt: string;
  tools: ToolSchema[];
  contextWindow: number;
  anchor?: TokenAnchor;
  overheadTokens?: number;
  cacheKey?: string;
  force?: boolean;
  signal?: AbortSignal;
}): Promise<CompactionOutcome> {
  const { messages, config, systemPrompt, tools, contextWindow, anchor, force = false, signal, cacheKey } = params;
  const overhead = Math.max(0, params.overheadTokens ?? 0);
  const budget = resolveCompactionBudget(contextWindow);
  const measured = measureContextTokens(messages, anchor, overhead);
  if (!force && measured < budget.thresholdTokens) {
    return { stage: "none", measuredTokens: measured };
  }

  const pruned = computePrunedMessages(messages);
  const prunedHeuristic = estimateMessagesTokens(pruned.messages) + overhead;
  const prunedMeasured = measureContextTokens(pruned.messages, anchor, overhead);
  if (pruned.changed && !force && prunedMeasured < budget.thresholdTokens) {
    messages.splice(0, messages.length, ...pruned.messages);
    return { stage: "prune", measuredTokens: prunedHeuristic };
  }

  const splitIdx = findSafeCompactionSplit(
    messages,
    force ? Math.floor(budget.retainTokens * 0.5) : budget.retainTokens
  );
  if (splitIdx < 2) {
    if (pruned.changed) {
      messages.splice(0, messages.length, ...pruned.messages);
      return { stage: "prune", measuredTokens: prunedHeuristic };
    }
    return { stage: "none", measuredTokens: measured };
  }

  const prefix = messages.slice(0, splitIdx);
  const tail = messages.slice(splitIdx);
  let summaryText = "";
  let summaryUsage: TokenUsage | undefined;
  try {
    const turn = await streamChatCompletion(
      {
        provider: config.provider,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: config.model,
        systemPrompt,
        tools,
        messages: [...prefix, { role: "user", content: COMPACTION_INSTRUCTION }],
        ...(cacheKey ? { cacheKey } : {}),
        ...(config.longCacheRetention ? { longCacheRetention: true } : {}),
        ...(config.promptCacheKeyMode ? { promptCacheKeyMode: config.promptCacheKeyMode } : {}),
        signal
      },
      (delta) => {
        summaryText += delta;
      }
    );
    summaryText = (turn.text || summaryText).trim();
    summaryUsage = turn.usage;
  } catch {
    if (pruned.changed) {
      messages.splice(0, messages.length, ...pruned.messages);
      return {
        stage: "prune",
        measuredTokens: prunedHeuristic,
        ...(summaryUsage ? { usage: summaryUsage } : {})
      };
    }
    return { stage: "none", measuredTokens: measured };
  }

  if (!summaryText) {
    if (pruned.changed) {
      messages.splice(0, messages.length, ...pruned.messages);
      return {
        stage: "prune",
        measuredTokens: prunedHeuristic,
        ...(summaryUsage ? { usage: summaryUsage } : {})
      };
    }
    return { stage: "none", measuredTokens: measured, ...(summaryUsage ? { usage: summaryUsage } : {}) };
  }

  const checkpointText = `${CHECKPOINT_PREAMBLE}\n\n<context_checkpoint>\n${summaryText}\n</context_checkpoint>`;
  const nextMessages: AdapterMessage[] = [];
  if (tail[0]?.role === "user") {
    const first = tail[0];
    nextMessages.push({
      role: "user",
      content: `${checkpointText}\n\n${first.content}`,
      ...(first.images ? { images: first.images } : {})
    });
    nextMessages.push(...tail.slice(1));
  } else {
    nextMessages.push({ role: "user", content: checkpointText }, ...tail);
  }
  messages.splice(0, messages.length, ...stripThinkingBlocksFromMessages(nextMessages));

  return {
    stage: "summary",
    measuredTokens: estimateMessagesTokens(messages) + overhead,
    usage: summaryUsage
  };
}
