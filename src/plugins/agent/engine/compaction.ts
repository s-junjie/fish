import type { ByokConfig } from "../storage";
import {
  streamChatCompletion,
  type AdapterMessage,
  type AssistantReplayMeta,
  type TokenUsage,
  type ToolSchema
} from "../transport/adapters";
import { isCapturedPreviewLabel } from "./context-window";
import { toWireMessages, type TranscriptMessage } from "./transcript";

const KEEP_RECENT_TOOLS = 6;
const KEEP_RECENT_PREVIEW_IMAGES = 2;
const THRESHOLD_RATIO = 0.8;
const RETAIN_RATIO = 0.16;
const MAX_SUMMARY_OMISSIONS = 2;
const SUMMARY_MIN_MAX_TOKENS = 1024;
const SUMMARY_MAX_MAX_TOKENS = 4096;
const SUMMARY_ROOM_THRESHOLD = 1536;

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
  degradationLevel?: 0 | 1 | 2;
}

export function cpSlice(str: string, start: number, end?: number): string {
  const cps = Array.from(str);
  return cps.slice(start, end).join("");
}

export function pruneHeadTail(str: string, head = 2000, tail = 600): string {
  const cps = Array.from(str);
  if (cps.length <= head + tail + 32) return str;
  return `${cps.slice(0, head).join("")}\n…[middle pruned]…\n${cps.slice(cps.length - tail).join("")}`;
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

function extractPageLabel(parsed: Record<string, unknown>): string | undefined {
  if (typeof parsed.page === "string" && parsed.page) return parsed.page;
  if (parsed.page && typeof parsed.page === "object") {
    const p = parsed.page as { name?: unknown; id?: unknown };
    if (typeof p.name === "string" && p.name) return p.name;
    if (typeof p.id === "string" && p.id) return p.id;
  }
  if (typeof parsed.pageId === "string" && parsed.pageId) return parsed.pageId;
  return undefined;
}

export function compactToolResultJson(_toolName: string, content: string): string {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    if (parsed.ok === true) {
      const out: Record<string, unknown> = { ok: true, compacted: true };
      if (typeof parsed.appliedCount === "number") out.appliedCount = parsed.appliedCount;
      const rawIds = Array.isArray(parsed.appliedIds)
        ? parsed.appliedIds
        : Array.isArray(parsed.ids)
          ? parsed.ids
          : null;
      if (rawIds && rawIds.length > 0) {
        out.appliedIds = rawIds.filter((x): x is string => typeof x === "string").slice(0, 12);
      }
      const pageLabel = extractPageLabel(parsed);
      if (pageLabel) out.page = pageLabel;
      if (typeof parsed.count === "number") out.count = parsed.count;
      return JSON.stringify(out);
    }
    const errText =
      typeof parsed.error === "string"
        ? parsed.error
        : JSON.stringify(parsed.errors ?? parsed.outcomes ?? parsed);
    return JSON.stringify({
      ok: false,
      compacted: true,
      error: cpSlice(String(errText), 0, 320)
    });
  } catch {
    return cpSlice(content, 0, 240);
  }
}

export const IMAGE_BUDGET_MAX_BYTES = 15 * 1024 * 1024;
export const IMAGE_BUDGET_MAX_IMAGES = 50;
export const IMAGE_BUDGET_OFFLOAD_BYTES = 8 * 1024 * 1024;
export const IMAGE_BUDGET_OFFLOAD_MIN_IMAGES = 10;

export function offloadPreviewImagesIfOverBudget(
  messages: TranscriptMessage[],
  opts: {
    maxBytes?: number;
    maxImages?: number;
    offloadBytesTarget?: number;
    offloadMinImages?: number;
    keepRecentPreviews?: number;
  } = {}
): { offloaded: number; bytesFreed: number } {
  const maxBytes = opts.maxBytes ?? IMAGE_BUDGET_MAX_BYTES;
  const maxImages = opts.maxImages ?? IMAGE_BUDGET_MAX_IMAGES;
  const offloadBytesTarget = opts.offloadBytesTarget ?? IMAGE_BUDGET_OFFLOAD_BYTES;
  const offloadMinImages = opts.offloadMinImages ?? IMAGE_BUDGET_OFFLOAD_MIN_IMAGES;
  const keepRecentPreviews = opts.keepRecentPreviews ?? KEEP_RECENT_PREVIEW_IMAGES;

  let totalBytes = 0;
  let totalImages = 0;
  const previewEntries: Array<{ msgIdx: number; imgIdx: number; bytes: number }> = [];

  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m.role !== "user" || !m.images || m.images.length === 0) continue;
    const isToolPreview = m.source === "tool-preview" || (m.source !== "user" && isCapturedPreviewLabel(m.content));
    for (let j = 0; j < m.images.length; j += 1) {
      const bytes = m.images[j].length;
      totalBytes += bytes;
      totalImages += 1;
      if (isToolPreview) {
        previewEntries.push({ msgIdx: i, imgIdx: j, bytes });
      }
    }
  }

  if (totalBytes <= maxBytes && totalImages <= maxImages) {
    return { offloaded: 0, bytesFreed: 0 };
  }

  const offloadableCount = Math.max(0, previewEntries.length - keepRecentPreviews);
  if (offloadableCount === 0) {
    return { offloaded: 0, bytesFreed: 0 };
  }

  let offloaded = 0;
  let bytesFreed = 0;
  const dropByMsg = new Map<number, Set<number>>();

  for (let k = 0; k < offloadableCount; k += 1) {
    const entry = previewEntries[k];
    let set = dropByMsg.get(entry.msgIdx);
    if (!set) {
      set = new Set<number>();
      dropByMsg.set(entry.msgIdx, set);
    }
    set.add(entry.imgIdx);
    offloaded += 1;
    bytesFreed += entry.bytes;
    const withinBudget = totalBytes - bytesFreed <= maxBytes && totalImages - offloaded <= maxImages;
    const metQuantum = bytesFreed >= offloadBytesTarget || offloaded >= offloadMinImages;
    if (withinBudget && metQuantum) break;
  }

  for (const [msgIdx, dropped] of dropByMsg) {
    const m = messages[msgIdx];
    if (m.role !== "user" || !m.images) continue;
    const remaining = m.images.filter((_, idx) => !dropped.has(idx));
    if (remaining.length === 0) {
      messages[msgIdx] = {
        role: "user",
        content: "Earlier canvas preview omitted (image budget offload).",
        ...(m.source ? { source: m.source } : {})
      };
    } else {
      messages[msgIdx] = {
        ...m,
        images: remaining
      };
    }
  }

  return { offloaded, bytesFreed };
}

export function offloadOldestPreviewImages(messages: TranscriptMessage[], count = 2): boolean {
  let remaining = count;
  let changed = false;
  for (let i = 0; i < messages.length && remaining > 0; i += 1) {
    const m = messages[i];
    if (m.role !== "user" || !m.images || m.images.length === 0) continue;
    if (!isCapturedPreviewLabel(m.content)) continue;
    remaining -= m.images.length;
    messages[i] = {
      role: "user",
      content: "Earlier canvas preview omitted (image limit offload).",
      ...(m.source ? { source: m.source } : {})
    };
    changed = true;
  }
  if (changed) return true;
  for (let i = 0; i < messages.length && remaining > 0; i += 1) {
    const m = messages[i];
    if (m.role !== "user" || !m.images || m.images.length === 0) continue;
    remaining -= m.images.length;
    messages[i] = {
      role: "user",
      content: `${m.content}\n\n[Earlier attached image omitted]`,
      ...(m.source ? { source: m.source } : {})
    };
    changed = true;
  }
  return changed;
}

export function computePrunedMessages(
  messages: readonly TranscriptMessage[],
  opts: { keepRecentTools?: number; keepRecentImages?: number } = {}
): { changed: boolean; tokensFreed: number; messages: TranscriptMessage[] } {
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
      const prev = next[idx];
      const before = estimateMessageTokens(prev);
      next[idx] = {
        role: "user",
        content: "Earlier canvas preview omitted (context compacted).",
        ...(prev.source ? { source: prev.source } : {})
      };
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
        if (m.content.length > 6000) {
          const before = estimateMessageTokens(m);
          next[idx] = { ...m, content: pruneHeadTail(m.content, 4000, 1500) };
          tokensFreed += Math.max(0, before - estimateMessageTokens(next[idx]));
          changed = true;
        }
        continue;
      }
      const before = estimateMessageTokens(m);
      const compact = compactToolResultJson(m.name, m.content);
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

export function stripThinkingBlocksFromMessages(messages: readonly TranscriptMessage[]): TranscriptMessage[] {
  return messages.map((m) => {
    if (m.role !== "assistant" || !m.meta?.thinkingBlocks) return m;
    const meta: AssistantReplayMeta = {
      ...(m.meta.reasoning !== undefined ? { reasoning: m.meta.reasoning } : {}),
      ...(m.meta.reasoningDetails !== undefined ? { reasoningDetails: m.meta.reasoningDetails } : {}),
      ...(m.meta.provider !== undefined ? { provider: m.meta.provider } : {}),
      ...(m.meta.model !== undefined ? { model: m.meta.model } : {}),
      ...(m.meta.turnSeq !== undefined ? { turnSeq: m.meta.turnSeq } : {})
    };
    const hasMeta =
      meta.reasoning !== undefined ||
      meta.reasoningDetails !== undefined ||
      meta.provider !== undefined ||
      meta.model !== undefined ||
      meta.turnSeq !== undefined;
    return {
      role: "assistant",
      content: m.content,
      ...(m.toolCalls && m.toolCalls.length > 0 ? { toolCalls: m.toolCalls } : {}),
      ...(hasMeta ? { meta } : {}),
      ...(m.source ? { source: m.source } : {})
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

function prunePrefixForOverflow(prefix: readonly TranscriptMessage[]): TranscriptMessage[] {
  return prefix.map((m) => {
    if (m.role === "tool" && m.content.length > 2632) {
      return { ...m, content: pruneHeadTail(m.content, 2000, 600) };
    }
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      let touched = false;
      const nextCalls = m.toolCalls.map((tc) => {
        if (tc.name === "edit_canvas" && typeof tc.arguments?.dsl === "string" && tc.arguments.dsl.length > 2632) {
          touched = true;
          return { ...tc, arguments: { ...tc.arguments, dsl: pruneHeadTail(tc.arguments.dsl, 2000, 600) } };
        }
        return tc;
      });
      if (touched) return { ...m, toolCalls: nextCalls };
    }
    return m;
  });
}

function omitOldestTurnFromPrefix(prefix: readonly TranscriptMessage[]): TranscriptMessage[] | null {
  const hasLeadingCheckpoint =
    prefix[0]?.role === "user" && prefix[0].content.includes("<context_checkpoint>");
  const start = hasLeadingCheckpoint ? 1 : 0;
  if (prefix.length - start <= 2) return null;
  let cut = start + 1;
  while (cut < prefix.length && (prefix[cut].role === "tool" || prefix[cut].role === "assistant")) {
    cut += 1;
  }
  if (cut >= prefix.length) cut = start + 1;
  if (cut >= prefix.length) return null;
  const head = hasLeadingCheckpoint ? [prefix[0]] : [];
  const rest = prefix.slice(cut);
  const marker: TranscriptMessage = {
    role: "user",
    content: "[Earlier turns omitted due to context limit]",
    source: "control"
  };
  return [...head, marker, ...rest];
}

function extractRecentActionsSummary(prefix: readonly TranscriptMessage[]): string {
  const ids: string[] = [];
  const pages = new Set<string>();
  const seenIds = new Set<string>();
  for (const m of prefix) {
    if (m.source === "control" || m.source === "runtime-context") continue;
    if (m.role !== "tool") continue;
    try {
      const parsed = JSON.parse(m.content) as Record<string, unknown>;
      const pageLabel = extractPageLabel(parsed);
      if (pageLabel) pages.add(pageLabel);
      const arr = Array.isArray(parsed.appliedIds)
        ? parsed.appliedIds
        : Array.isArray(parsed.ids)
          ? parsed.ids
          : [];
      for (const raw of arr) {
        if (typeof raw === "string" && !seenIds.has(raw)) {
          seenIds.add(raw);
          ids.push(`#${raw}`);
        }
      }
    } catch {
    }
  }
  if (ids.length === 0 && pages.size === 0) return "";
  const parts: string[] = [];
  if (pages.size > 0) parts.push(`pages: ${[...pages].slice(0, 6).join(", ")}`);
  if (ids.length > 0) parts.push(`ids: ${ids.slice(-24).join(", ")}`);
  return `<recent_actions>${parts.join(" | ")}</recent_actions>`;
}

export async function runCompactionIfNeeded(params: {
  messages: TranscriptMessage[];
  config: ByokConfig;
  systemPrompt: string;
  tools: ToolSchema[];
  contextWindow: number;
  anchor?: TokenAnchor;
  overheadTokens?: number;
  cacheKey?: string;
  turnSeq?: number;
  force?: boolean;
  signal?: AbortSignal;
}): Promise<CompactionOutcome> {
  const { messages, config, systemPrompt, tools, contextWindow, anchor, force = false, signal, cacheKey, turnSeq } =
    params;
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

  const rawPrefix = messages.slice(0, splitIdx);
  const tail = messages.slice(splitIdx);
  let activePrefix: TranscriptMessage[] = rawPrefix;
  let degradationLevel: 0 | 1 | 2 = 0;

  const prefixTokens = measureContextTokens(activePrefix, anchor, overhead);
  if (contextWindow - prefixTokens < SUMMARY_ROOM_THRESHOLD) {
    activePrefix = prunePrefixForOverflow(activePrefix);
    degradationLevel = 1;
  }

  let summaryText = "";
  let summaryUsage: TokenUsage | undefined;
  let omissions = 0;

  while (true) {
    const estPrefix = estimateMessagesTokens(activePrefix) + overhead;
    const room = contextWindow - estPrefix;
    const summaryMaxTokens = Math.max(
      SUMMARY_MIN_MAX_TOKENS,
      Math.min(SUMMARY_MAX_MAX_TOKENS, room - 512)
    );
    summaryText = "";
    try {
      const turn = await streamChatCompletion(
        {
          provider: config.provider,
          baseUrl: config.baseUrl,
          apiKey: config.apiKey,
          model: config.model,
          systemPrompt,
          tools,
          messages: toWireMessages([
            ...activePrefix,
            { role: "user", content: COMPACTION_INSTRUCTION, source: "control" }
          ]),
          maxTokens: summaryMaxTokens,
          contextWindow,
          estimatedInputTokens: estPrefix,
          ...(cacheKey ? { cacheKey } : {}),
          ...(config.longCacheRetention ? { longCacheRetention: true } : {}),
          ...(config.promptCacheKeyMode ? { promptCacheKeyMode: config.promptCacheKeyMode } : {}),
          ...(config.reasoningReplay ? { reasoningReplay: config.reasoningReplay } : {}),
          ...(config.extendedThinking ? { thinking: true } : {}),
          ...(turnSeq !== undefined ? { turnSeq } : {}),
          signal
        },
        (delta) => {
          summaryText += delta;
        }
      );
      summaryText = (turn.text || summaryText).trim();
      summaryUsage = turn.usage;
      break;
    } catch (err) {
      if (isContextOverflowError(err)) {
        if (degradationLevel === 0) {
          activePrefix = prunePrefixForOverflow(activePrefix);
          degradationLevel = 1;
          continue;
        }
        if (omissions < MAX_SUMMARY_OMISSIONS) {
          const omitted = omitOldestTurnFromPrefix(activePrefix);
          if (omitted) {
            activePrefix = omitted;
            degradationLevel = 2;
            omissions += 1;
            continue;
          }
        }
      }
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

  const recentActions = extractRecentActionsSummary(rawPrefix);
  const checkpointBody = recentActions ? `${summaryText}\n\n${recentActions}` : summaryText;
  const checkpointText = `${CHECKPOINT_PREAMBLE}\n\n<context_checkpoint>\n${checkpointBody}\n</context_checkpoint>`;
  const nextMessages: TranscriptMessage[] = [];
  if (tail[0]?.role === "user") {
    const first = tail[0];
    nextMessages.push({
      role: "user",
      content: `${checkpointText}\n\n${first.content}`,
      ...(first.images ? { images: first.images } : {}),
      source: "compaction"
    });
    nextMessages.push(...tail.slice(1));
  } else {
    nextMessages.push({ role: "user", content: checkpointText, source: "compaction" }, ...tail);
  }
  messages.splice(0, messages.length, ...stripThinkingBlocksFromMessages(nextMessages));

  return {
    stage: "summary",
    measuredTokens: estimateMessagesTokens(messages) + overhead,
    usage: summaryUsage,
    degradationLevel
  };
}
