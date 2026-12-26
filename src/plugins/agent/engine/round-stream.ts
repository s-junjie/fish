import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginTransactionHandle } from "../../../core/plugins/plugin-contract";
import type { DeclaredParentMap } from "../../_shared/agent-core/flat-dsl";
import type { ByokConfig } from "../storage";
import {
  streamChatCompletion,
  type StreamCompletionResult,
  type TokenUsage,
  type ToolSchema
} from "../transport/adapters";
import {
  isContextOverflowError,
  isImageLimitError,
  measureContextTokens,
  offloadOldestPreviewImages,
  runCompactionIfNeeded,
  type TokenAnchor
} from "./compaction";
import { FlatDslStreamScanner, previewStreamedDslBlocks, type StreamedDslBlock } from "./stream-dsl";
import { extractStreamingDslArg, scanRawDslBlocks } from "./stream-dsl-arg";
import { AGENT_TOOLS } from "./tools";
import { toWireMessages, type TranscriptMessage } from "./transcript";

export interface RoundStreamLive {
  thinking?: string;
  streamingTool?: string;
  streamingOps?: number;
}

export async function executeRoundStream(opts: {
  config: ByokConfig;
  model: string;
  systemPrompt: string;
  messages: TranscriptMessage[];
  tools?: ToolSchema[];
  cacheRequestFields: {
    cacheKey: string;
    longCacheRetention?: boolean;
    promptCacheKeyMode?: ByokConfig["promptCacheKeyMode"];
  };
  sessionId: string;
  turnNumber: number;
  turnMaxTokens?: number;
  contextWindow: number;
  overheadTokens: number;
  tokenAnchor?: TokenAnchor;
  sharedPrefixMessageIndex?: number;
  currentDoc: DesignDocument;
  pendingParents?: DeclaredParentMap;
  allowTextDslFences?: boolean;
  tx: PluginTransactionHandle | null;
  signal: AbortSignal;
  onTextDelta: (delta: string) => void;
  onThinkingDelta: (delta: string) => void;
  onToolCallDelta?: () => void;
  onLiveChange: (live: RoundStreamLive) => void;
  onStreamDoc: (doc: DesignDocument) => void;
  onCompaction: (stage: "summary" | "prune" | "none", usage: TokenUsage | undefined, nextAllowedAt: number) => void;
  onImageOffload: () => void;
}): Promise<{ turn: StreamCompletionResult; streamPreviewDoc: DesignDocument }> {
  const activeTools = opts.tools ?? AGENT_TOOLS;
  const dslScanner = opts.allowTextDslFences ? new FlatDslStreamScanner() : null;
  let streamPreviewDoc = opts.currentDoc;
  let lastLiveTool: string | undefined;
  let lastLiveOps: number | undefined;
  let overflowRetried = false;
  let imageOffloads = 0;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingFenceSources: StreamedDslBlock[] | null = null;
  let completedFences: StreamedDslBlock[] = [];
  let completedEditCanvasBlocks: StreamedDslBlock[] = [];
  let activeEditCanvasBlock: StreamedDslBlock | null = null;
  let lastEditCanvasRaw = "";
  let lastEditCanvasPreviewEnd = 0;
  let lastEditCanvasPreviewPage: string | undefined;
  const DSL_PREVIEW_INTERVAL_MS = 80;

  const applyFencePreview = (fences: StreamedDslBlock[]) => {
    if (fences.length === 0) return;
    const prev = previewStreamedDslBlocks(opts.currentDoc, fences, opts.pendingParents);
    if (!prev) return;
    streamPreviewDoc = prev.doc;
    opts.onStreamDoc(streamPreviewDoc);
    opts.tx?.preview(streamPreviewDoc);
  };

  const flushFencePreview = () => {
    previewTimer = null;
    const fences = pendingFenceSources;
    pendingFenceSources = null;
    if (fences) applyFencePreview(fences);
  };

  const scheduleFencePreview = (fences: StreamedDslBlock[], immediate: boolean) => {
    pendingFenceSources = fences;
    if (immediate) {
      if (previewTimer) {
        clearTimeout(previewTimer);
        previewTimer = null;
      }
      flushFencePreview();
      return;
    }
    if (previewTimer) return;
    previewTimer = setTimeout(flushFencePreview, DSL_PREVIEW_INTERVAL_MS);
  };

  const cancelFencePreview = () => {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    pendingFenceSources = null;
  };

  while (true) {
    completedFences = [];
    completedEditCanvasBlocks = [];
    activeEditCanvasBlock = null;
    lastEditCanvasRaw = "";
    lastEditCanvasPreviewEnd = 0;
    lastEditCanvasPreviewPage = undefined;
    cancelFencePreview();
    try {
      const turn = await streamChatCompletion(
        {
          provider: opts.config.provider,
          baseUrl: opts.config.baseUrl,
          apiKey: opts.config.apiKey,
          model: opts.model,
          systemPrompt: opts.systemPrompt,
          messages: toWireMessages(opts.messages),
          tools: activeTools,
          ...opts.cacheRequestFields,
          contextWindow: opts.contextWindow,
          estimatedInputTokens: measureContextTokens(opts.messages, opts.tokenAnchor, opts.overheadTokens),
          ...(opts.sharedPrefixMessageIndex !== undefined
            ? { sharedPrefixMessageIndex: opts.sharedPrefixMessageIndex }
            : {}),
          turnSeq: opts.turnNumber,
          ...(opts.config.reasoningReplay ? { reasoningReplay: opts.config.reasoningReplay } : {}),
          ...(opts.config.extendedThinking ? { thinking: true } : {}),
          ...(opts.turnMaxTokens !== undefined ? { maxTokens: opts.turnMaxTokens } : {}),
          signal: opts.signal
        },
        (delta) => {
          opts.onTextDelta(delta);
          if (!dslScanner) return;
          dslScanner.feed(delta);
          const closed = dslScanner.takeClosedFences();
          if (closed.length > 0) {
            completedFences = [...completedFences, ...closed];
          }
          const active = dslScanner.activeFence();
          if (closed.length > 0) {
            scheduleFencePreview(active ? [...completedFences, active] : completedFences, true);
          } else if (active) {
            scheduleFencePreview([...completedFences, active], false);
          }
        },
        (toolName, argsBuffer) => {
          opts.onToolCallDelta?.();
          let editCanvasOps: number | undefined;
          if (toolName === "edit_canvas") {
            const isNewCall =
              lastEditCanvasRaw.length > 0 &&
              (argsBuffer.length < lastEditCanvasRaw.length || !argsBuffer.startsWith(lastEditCanvasRaw));
            if (isNewCall) {
              if (activeEditCanvasBlock) completedEditCanvasBlocks.push(activeEditCanvasBlock);
              activeEditCanvasBlock = null;
              lastEditCanvasPreviewEnd = 0;
              lastEditCanvasPreviewPage = undefined;
            }
            lastEditCanvasRaw = argsBuffer;
            const liveDsl = extractStreamingDslArg(argsBuffer);
            if (liveDsl) {
              const scanned = scanRawDslBlocks(liveDsl.dsl);
              editCanvasOps = scanned.count;
              if (
                scanned.lastCompleteEnd > 0 &&
                (scanned.lastCompleteEnd !== lastEditCanvasPreviewEnd ||
                  liveDsl.pageId !== lastEditCanvasPreviewPage)
              ) {
                lastEditCanvasPreviewEnd = scanned.lastCompleteEnd;
                lastEditCanvasPreviewPage = liveDsl.pageId;
                activeEditCanvasBlock = {
                  page: liveDsl.pageId,
                  source: liveDsl.dsl.slice(0, scanned.lastCompleteEnd)
                };
                scheduleFencePreview([...completedEditCanvasBlocks, activeEditCanvasBlock], false);
              }
            }
          }
          const nextOps = toolName === "edit_canvas" ? editCanvasOps : undefined;
          if (lastLiveTool !== toolName || lastLiveOps !== nextOps) {
            lastLiveTool = toolName;
            lastLiveOps = nextOps;
            opts.onLiveChange({ streamingTool: toolName, ...(nextOps ? { streamingOps: nextOps } : {}) });
          }
        },
        opts.onThinkingDelta
      );
      cancelFencePreview();
      return { turn, streamPreviewDoc };
    } catch (callErr) {
      cancelFencePreview();
      if (opts.signal.aborted || (callErr as Error)?.name === "AbortError") throw callErr;
      if (imageOffloads < 2 && isImageLimitError(callErr) && offloadOldestPreviewImages(opts.messages, 2)) {
        imageOffloads += 1;
        opts.onImageOffload();
        continue;
      }
      if (!overflowRetried && isContextOverflowError(callErr)) {
        overflowRetried = true;
        const recovered = await runCompactionIfNeeded({
          messages: opts.messages,
          config: opts.config,
          systemPrompt: opts.systemPrompt,
          tools: activeTools,
          contextWindow: opts.contextWindow,
          anchor: opts.tokenAnchor,
          overheadTokens: opts.overheadTokens,
          cacheKey: opts.cacheRequestFields.cacheKey,
          turnSeq: opts.turnNumber,
          force: true,
          signal: opts.signal
        });
        const nextAllowedAt = recovered.measuredTokens + Math.floor(opts.contextWindow * 0.15);
        opts.onCompaction(recovered.stage, recovered.usage, nextAllowedAt);
        if (recovered.stage !== "none") continue;
      }
      throw callErr;
    }
  }
}
