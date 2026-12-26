import type { DesignDocument } from "../../../core/dsl/types";
import type { AgentScope, PluginHostContext, PluginTransactionHandle } from "../../../core/plugins/plugin-contract";
import type { DeclaredParentMap } from "../../_shared/agent-core/flat-dsl";
import type { ByokConfig, ChatMessage, ToolTraceStep, TurnTimelineItem, TurnUsage } from "../storage";
import {
  type AdapterMessage,
  type AssistantReplayMeta,
  type TokenUsage,
  type ToolSchema
} from "../transport/adapters";
import { isReplayCandidateMeta, shouldReplayReasoningForRoute } from "../transport/capabilities";
import { resolveEffectiveContextWindow } from "../transport/models";
import type { AgentStrings } from "../i18n";
import {
  buildRuntimeSnapshotText,
  deriveTranscriptMessages,
  transcriptFromHistory,
  type ContextStateSnapshot,
  type TranscriptMessage,
  type TranscriptState
} from "./transcript";
import {
  estimateContextOverhead,
  estimateMessagesTokens,
  estimateTextTokens,
  measureContextTokens,
  offloadPreviewImagesIfOverBudget,
  runCompactionIfNeeded,
  type TokenAnchor
} from "./compaction";
import { buildTurnContext, buildTurnContextUpdate, computeContextState } from "./context-builder";
import { buildTurnSystemPrompt, SUBAGENT_PROMPT_APPENDIX } from "./prompts";
import type { AgentRoundLog } from "./run-log";
import {
  ANNOTATED_PREVIEW_LABEL,
  CAPTURED_PREVIEW_LABEL,
  capToolOutput,
  readCheckCounts,
  type CheckCounts
} from "./context-window";
import { runToolCallBatches } from "./tool-batch";
export { isParallelReadOnlyToolCall } from "./tool-batch";
import { createTurnCommentsBridge } from "./comment-tool";
import { clearRememberedToolPage } from "./page-memory";
import { AGENT_TOOLS, type ToolExecContext } from "./tools";
import { runPostTurnAutoCheck } from "./auto-check";
import { executeFishDslFences } from "./dsl-turn";
import { executeRoundStream } from "./round-stream";
import { buildFinalTranscriptState, finalizeAgentTurn, type AgentRunResult } from "./turn-finalize";
import {
  appendThinking,
  createTurnTransaction,
  LoopGuardState,
  MAX_TOOL_ROUNDS,
  resolveTurnErrorOutcome,
  THINKING_EMIT_MS
} from "./loop-guards";

export type { AgentRunResult };

export interface LiveStatus {
  thinking?: string;
  streamingTool?: string;
  streamingOps?: number;
}

export async function runAgentTurn(params: {
  host: PluginHostContext;
  config: ByokConfig;
  strings: AgentStrings;
  fileId?: string;
  history?: ChatMessage[];
  transcript?: TranscriptState;
  userPrompt: string;
  selectedIds: ReadonlySet<string>;
  images?: string[];
  signal: AbortSignal;
  runId?: string;
  scope?: AgentScope;
  maxRounds?: number;
  depth?: number;
  tools?: ToolSchema[];
  cacheKeyOverride?: string;
  sharedPrefixMessageIndex?: number;
  prehydratedMessages?: AdapterMessage[];
  skipDefaultSnapshot?: boolean;
  skipAutoCheck?: boolean;
  disableCapturePreview?: boolean;
  allowTextDslFences?: boolean;
  extraToolHandler?: ToolExecContext["extraToolHandler"];
  onDocChange?: (doc: DesignDocument, touchedIds: ReadonlySet<string>) => void;
  onUpdate: (partial: {
    text: string;
    thinking?: string;
    timeline: TurnTimelineItem[];
    traces: ToolTraceStep[];
    usage: TurnUsage;
    live?: LiveStatus;
  }) => void;
}): Promise<AgentRunResult> {
  const {
    host,
    config,
    strings,
    fileId = "",
    history,
    userPrompt,
    selectedIds,
    images,
    signal,
    onUpdate
  } = params;
  const baseTranscript: TranscriptState = params.transcript ?? transcriptFromHistory(history ?? []);
  const sessionId = baseTranscript.sessionId;
  const effectiveCacheKey = params.cacheKeyOverride || sessionId;
  const cacheRequestFields = {
    cacheKey: effectiveCacheKey,
    ...(config.longCacheRetention ? { longCacheRetention: true } : {}),
    ...(config.promptCacheKeyMode ? { promptCacheKeyMode: config.promptCacheKeyMode } : {})
  };
  let appendedSnapshotText: string | undefined;
  let snapshotKey: string | undefined;
  let nextContextState: ContextStateSnapshot | undefined = baseTranscript.contextState;
  let snapshotCount = baseTranscript.snapshotCount ?? 0;
  let compactionEvents = 0;
  let summaryCompacted = false;
  const turnNumber = (baseTranscript.turnCount ?? 0) + 1;
  let pruneEvents = 0;
  let imageOffloadEvents = 0;
  let tokenAnchor: TokenAnchor | undefined =
    baseTranscript.anchor &&
    baseTranscript.anchor.provider === config.provider &&
    baseTranscript.anchor.model === config.model
      ? { inputTokens: baseTranscript.anchor.inputTokens, estimatedTokens: baseTranscript.anchor.estimatedTokens }
      : undefined;
  let nextPressureAllowedAt = 0;
  const startedAt = Date.now();
  const runId = params.runId || `run_${startedAt}_${Math.random().toString(36).slice(2, 7)}`;
  const maxRounds = params.maxRounds ?? MAX_TOOL_ROUNDS;
  const activeTools = params.tools ?? AGENT_TOOLS;
  const depth = params.depth ?? 0;
  const scope = params.scope;
  const targetId = scope?.kind === "subtree" ? scope.elementId : undefined;
  clearRememberedToolPage(host);
  const beforeDoc = host.docRef.current;
  let currentDoc = beforeDoc;
  let lastStreamDoc: DesignDocument | null = null;
  let mutated = false;
  let checkedSinceLastMutation = false;
  let postCheckRepaired = false;
  const guards = new LoopGuardState();
  const touchedIds = new Set<string>();
  const pendingParents: DeclaredParentMap = new Map();
  let tx: PluginTransactionHandle | null = null;
  let messages: TranscriptMessage[] = [];
  let finalCheck: CheckCounts | undefined;
  const traces: ToolTraceStep[] = [];
  const timeline: TurnTimelineItem[] = [];
  const roundLogs: AgentRoundLog[] = [];
  const usage: TurnUsage = {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cachedTokens: 0,
    cacheWriteTokens: 0
  };
  let assistantText = "";
  let allThinking = "";
  let activeThinking = "";
  let capturedImages: string[] = [];
  let capturedAnnotated = false;
  let completedNaturally = false;
  let live: LiveStatus = {};

  const snapshotTimeline = (): TurnTimelineItem[] =>
    timeline.map((item) => (item.kind === "tool" ? { ...item, step: { ...item.step } } : { ...item }));

  const currentThinking = () =>
    activeThinking.trim() ? appendThinking(allThinking, usage.calls, activeThinking) : allThinking;

  const emit = () => {
    const th = currentThinking();
    onUpdate({
      text: assistantText,
      ...(th ? { thinking: th } : {}),
      timeline: snapshotTimeline(),
      traces: [...traces],
      usage: { ...usage },
      live: { ...live }
    });
  };

  const transactionEvents = () => ({
    compactions: (baseTranscript.compactions ?? 0) + compactionEvents,
    prunes: (baseTranscript.prunes ?? 0) + pruneEvents,
    imageOffloads: (baseTranscript.imageOffloads ?? 0) + imageOffloadEvents
  });

  const buildFinalTranscript = (): TranscriptState => {
    const snapshotSurvives =
      appendedSnapshotText !== undefined &&
      messages.some((m) => m.role === "user" && m.content === appendedSnapshotText);
    const finalCtxState =
      !params.skipDefaultSnapshot && mutated && (!summaryCompacted || snapshotSurvives)
        ? computeContextState(host, selectedIds, currentDoc)
        : nextContextState;
    return buildFinalTranscriptState({
      baseTranscript,
      messages,
      config,
      appendedSnapshotText,
      snapshotKey,
      contextState: finalCtxState,
      summaryCompacted,
      snapshotCount,
      turnNumber,
      tokenAnchor,
      events: transactionEvents()
    });
  };

  const finishTurn = (opts: {
    afterDoc: DesignDocument;
    isMutated: boolean;
    fallbackAssistantText: string;
    finalThinking: string;
    finalTimeline: TurnTimelineItem[];
    commitComments?: ReturnType<typeof commentTx.commit>;
    aborted?: boolean;
    pausedAtLimit?: boolean;
    error?: string;
  }) =>
    finalizeAgentTurn({
      runId,
      fileId,
      startedAt,
      config,
      strings,
      userPrompt,
      selectedIds,
      imageCount: images?.length ?? 0,
      usage,
      traces,
      timeline: opts.finalTimeline,
      roundLogs,
      events: transactionEvents(),
      transcript: buildFinalTranscript(),
      beforeDoc,
      afterDoc: opts.afterDoc,
      targetId,
      scope,
      tx,
      mutated: opts.isMutated,
      commitComments: opts.commitComments,
      assistantText,
      fallbackAssistantText: opts.fallbackAssistantText,
      finalThinking: opts.finalThinking,
      finalCheck,
      aborted: opts.aborted,
      pausedAtLimit: opts.pausedAtLimit,
      error: opts.error
    });

  const commentTx = createTurnCommentsBridge(host.comments);
  const toolHost: PluginHostContext = commentTx.bridge ? { ...host, comments: commentTx.bridge } : host;

  try {
    tx = createTurnTransaction(host, runId, beforeDoc, scope);
    const model = config.model;
    const attachMeta = (meta: AssistantReplayMeta | undefined): AssistantReplayMeta | undefined =>
      meta ? { ...meta, provider: config.provider, model, turnSeq: turnNumber } : undefined;
    const contextWindow = resolveEffectiveContextWindow(config);
    const hasSubAgentTool = activeTools.some((t) => t.name === "spawn_subagents");
    const systemPrompt = buildTurnSystemPrompt(hasSubAgentTool ? SUBAGENT_PROMPT_APPENDIX : undefined);
    const overheadTokens = estimateContextOverhead(systemPrompt, activeTools);
    let turnMaxTokens: number | undefined;
    const absorbUsage = (u: TokenUsage | undefined) => {
      if (!u) return;
      usage.inputTokens += u.inputTokens;
      usage.outputTokens += u.outputTokens;
      usage.totalTokens += u.totalTokens;
      if (u.cachedTokens) usage.cachedTokens = (usage.cachedTokens ?? 0) + u.cachedTokens;
      if (u.cacheWriteTokens) usage.cacheWriteTokens = (usage.cacheWriteTokens ?? 0) + u.cacheWriteTokens;
    };
    const recordCompaction = (stage: "summary" | "prune" | "none", compUsage: TokenUsage | undefined, nextAllowedAt: number, clearCaptures = false) => {
      if (stage === "summary") {
        usage.calls += 1;
        summaryCompacted = true;
        compactionEvents += 1;
        if (!params.skipDefaultSnapshot && appendedSnapshotText && !messages.some((m) => m.role === "user" && m.content === appendedSnapshotText)) {
          const freshContext = buildTurnContext(host, selectedIds);
          const freshSnapshot = buildRuntimeSnapshotText(freshContext, snapshotCount);
          snapshotCount += 1;
          appendedSnapshotText = freshSnapshot;
          snapshotKey = freshContext;
          nextContextState = computeContextState(host, selectedIds, currentDoc);
          messages.push({ role: "user", content: freshSnapshot, source: "runtime-context" });
        }
      } else if (stage === "prune") {
        pruneEvents += 1;
      }
      absorbUsage(compUsage);
      tokenAnchor = undefined;
      if (stage !== "none") {
        nextPressureAllowedAt = nextAllowedAt;
        if (clearCaptures) guards.clearCaptureSeen();
      }
    };
    messages = deriveTranscriptMessages(baseTranscript);
    if (params.prehydratedMessages && params.prehydratedMessages.length > 0) {
      for (const m of params.prehydratedMessages) {
        messages.push({
          ...m,
          source: m.role === "assistant" ? "assistant" : m.role === "tool" ? "tool" : "runtime-context"
        });
      }
    }
    messages.push({
      role: "user",
      content: userPrompt,
      ...(images && images.length > 0 ? { images } : {}),
      source: "user"
    });
    const attachedImagesBlock =
      images && images.length > 0
        ? `<attached-images>${JSON.stringify(
            images.map((uri, i) => ({
              handle: `chat:${i}`,
              mime: /^data:([^;,]+)/i.exec(uri)?.[1] ?? "image/unknown"
            }))
          )}</attached-images>`
        : "";
    if (!params.skipDefaultSnapshot) {
      const ctxUpdate = buildTurnContextUpdate(host, selectedIds, baseTranscript.contextState);
      nextContextState = ctxUpdate.state;
      if (
        ctxUpdate.kind !== "none" &&
        ctxUpdate.payload !== undefined &&
        (baseTranscript.contextState !== undefined || baseTranscript.contextKey !== ctxUpdate.payload)
      ) {
        const baseSnapshot = buildRuntimeSnapshotText(ctxUpdate.payload, snapshotCount, ctxUpdate.kind);
        const snapshotText = attachedImagesBlock ? `${baseSnapshot}\n${attachedImagesBlock}` : baseSnapshot;
        snapshotCount += 1;
        appendedSnapshotText = snapshotText;
        snapshotKey = ctxUpdate.payload;
        messages.push({ role: "user", content: snapshotText, source: "runtime-context" });
      } else if (attachedImagesBlock) {
        messages.push({ role: "user", content: attachedImagesBlock, source: "runtime-context" });
      }
    } else if (attachedImagesBlock) {
      messages.push({ role: "user", content: attachedImagesBlock, source: "runtime-context" });
    }

    for (let round = 0; round < maxRounds; round += 1) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const budgetOffload = offloadPreviewImagesIfOverBudget(messages);
      if (budgetOffload.offloaded > 0) {
        imageOffloadEvents += 1;
        tokenAnchor = undefined;
        guards.clearCaptureSeen();
      }
      if (measureContextTokens(messages, tokenAnchor, overheadTokens) >= nextPressureAllowedAt) {
        const compacted = await runCompactionIfNeeded({
          messages,
          config,
          systemPrompt,
          tools: activeTools,
          contextWindow,
          anchor: tokenAnchor,
          overheadTokens,
          cacheKey: effectiveCacheKey,
          turnSeq: turnNumber,
          signal
        });
        if (compacted.stage !== "none") {
          recordCompaction(compacted.stage, compacted.usage, compacted.measuredTokens + Math.floor(contextWindow * 0.15));
        }
      }

      let needParagraphGap = round > 0 && assistantText.trim().length > 0;
      const roundStartedAt = Date.now();
      let roundFirstTokenMs: number | undefined;
      const markFirstToken = () => {
        if (roundFirstTokenMs === undefined) roundFirstTokenMs = Date.now() - roundStartedAt;
      };
      const roundStartDoc = currentDoc;
      let roundUseful = false;
      activeThinking = "";
      let roundText = "";
      let roundThinkItem: Extract<TurnTimelineItem, { kind: "thinking" }> | null = null;
      let roundTextItem: Extract<TurnTimelineItem, { kind: "text" }> | null = null;
      let lastThinkingEmit = 0;
      live = {};
      usage.calls += 1;
      const roundNum = usage.calls;
      const upsertRoundThinking = (text: string) => {
        if (!text) return;
        if (!roundThinkItem) {
          roundThinkItem = { id: `tl_think_${roundNum}`, kind: "thinking", round: roundNum, text };
          timeline.push(roundThinkItem);
        } else {
          roundThinkItem.text = text;
        }
      };
      const upsertRoundText = (text: string) => {
        if (!text.trim()) return;
        if (!roundTextItem) {
          roundTextItem = { id: `tl_text_${roundNum}`, kind: "text", round: roundNum, text };
          timeline.push(roundTextItem);
        } else {
          roundTextItem.text = text;
        }
      };
      const systemTokens = estimateTextTokens(systemPrompt);
      const toolsTokens = Math.max(0, overheadTokens - systemTokens);
      const snapshotTokens = estimateMessagesTokens(messages.filter((m) => m.source === "runtime-context"));
      const historyTokens = Math.max(0, estimateMessagesTokens(messages) - snapshotTokens);
      const roundLog: AgentRoundLog = {
        round: roundNum,
        toolCalls: [],
        contextBreakdown: { systemTokens, toolsTokens, snapshotTokens, historyTokens },
        ...(baseTranscript.toolSetChanges ? { toolSetChanges: baseTranscript.toolSetChanges } : {})
      };
      roundLogs.push(roundLog);
      emit();

      const { turn, streamPreviewDoc } = await executeRoundStream({
        config,
        model,
        systemPrompt,
        messages,
        tools: activeTools,
        cacheRequestFields,
        sessionId,
        turnNumber,
        turnMaxTokens,
        contextWindow,
        overheadTokens,
        tokenAnchor,
        sharedPrefixMessageIndex: params.sharedPrefixMessageIndex,
        currentDoc,
        pendingParents,
        allowTextDslFences: params.allowTextDslFences,
        tx,
        signal,
        onTextDelta: (delta) => {
          markFirstToken();
          if (needParagraphGap && delta) {
            assistantText = assistantText.replace(/\s+$/, "") + "\n\n";
            needParagraphGap = false;
          }
          assistantText += delta;
          roundText += delta;
          upsertRoundText(roundText);
          if (live.thinking) live = { ...live, thinking: undefined };
          emit();
        },
        onLiveChange: (nextLive) => {
          live = nextLive;
          emit();
        },
        onStreamDoc: (doc) => {
          lastStreamDoc = doc;
        },
        onThinkingDelta: (thoughtDelta) => {
          markFirstToken();
          activeThinking += thoughtDelta;
          upsertRoundThinking(activeThinking.trim());
          const now = Date.now();
          if (now - lastThinkingEmit >= THINKING_EMIT_MS || activeThinking.length < 32) {
            lastThinkingEmit = now;
            live = { ...live, thinking: activeThinking };
            emit();
          }
        },
        onToolCallDelta: () => {
          markFirstToken();
        },
        onCompaction: (stage, compUsage, nextAllowedAt) => {
          recordCompaction(stage, compUsage, nextAllowedAt, true);
        },
        onImageOffload: () => {
          imageOffloadEvents += 1;
          tokenAnchor = undefined;
          guards.clearCaptureSeen();
        }
      });

      roundLog.durationMs = Date.now() - roundStartedAt;
      if (roundFirstTokenMs !== undefined) roundLog.firstTokenMs = roundFirstTokenMs;
      if (activeThinking.trim()) {
        const cleanThought = activeThinking.trim();
        upsertRoundThinking(cleanThought);
        roundLog.thinking = cleanThought;
        allThinking = appendThinking(allThinking, roundLog.round, activeThinking);
        activeThinking = "";
      }
      if (turn.text.trim()) {
        roundLog.text = turn.text.trim();
        upsertRoundText((roundText || turn.text).trim());
      }
      if (turn.finishReason) roundLog.finishReason = turn.finishReason;
      if (turn.resolvedMaxTokens !== undefined) turnMaxTokens = turn.resolvedMaxTokens;
      live = {};
      if (turn.usage) {
        roundLog.usage = { ...turn.usage };
        absorbUsage(turn.usage);
        if (turn.usage.inputTokens > 0) {
          usage.lastInputTokens = turn.usage.inputTokens;
          tokenAnchor = {
            inputTokens: turn.usage.inputTokens,
            estimatedTokens: estimateMessagesTokens(messages) + overheadTokens,
            provider: config.provider,
            model
          };
        }
      }
      const roundMeta = attachMeta(turn.meta);
      const replayRoute = {
        provider: config.provider,
        model,
        ...(config.reasoningReplay ? { reasoningReplay: config.reasoningReplay } : {}),
        turnSeq: turnNumber
      };
      if (
        messages.some(
          (m) =>
            m.role === "assistant" &&
            isReplayCandidateMeta(m.meta) &&
            !shouldReplayReasoningForRoute(replayRoute, m.meta)
        )
      ) {
        roundLog.reasoningStripped = true;
      }
      emit();

      const truncAction = guards.handleLengthTruncation({
        turn,
        roundMeta,
        messages,
        strings,
        restorePreview: () => {
          if (streamPreviewDoc !== currentDoc) {
            lastStreamDoc = currentDoc;
            tx?.preview(currentDoc);
          }
        }
      });
      if (truncAction === "continue") continue;
      if (truncAction === "break") break;

      if (turn.toolCalls.length === 0) {
        const emptyAction = guards.handleEmptyResponse({ turn, messages, strings });
        if (emptyAction === "continue") continue;
        if (emptyAction === "break") break;

        if (params.allowTextDslFences) {
          const dslRes = await executeFishDslFences({
            turnText: turn.text,
            currentDoc,
            roundNum,
            strings,
            traces,
            timeline,
            roundLog,
            pendingParents
          });
          if (dslRes.found) {
            if (dslRes.mutated) {
              currentDoc = dslRes.doc;
              lastStreamDoc = null;
              tx?.preview(currentDoc);
              mutated = true;
              checkedSinceLastMutation = false;
              for (const id of dslRes.appliedIds) touchedIds.add(id);
            }
            emit();
            if (dslRes.hadFailures) {
              const stopped = guards.recordError(dslRes.errorSignature ?? "flat_dsl::error", strings);
              messages.push({
                role: "assistant",
                content: turn.text.trim(),
                ...(roundMeta ? { meta: roundMeta } : {}),
                source: "assistant"
              });
              messages.push({
                role: "user",
                content: dslRes.feedbackText ?? "Flat DSL had errors; fix failed blocks.",
                source: "control"
              });
              if (stopped) break;
              if (currentDoc === roundStartDoc) {
                if (guards.noteNoProgress(messages, strings)) break;
              } else {
                guards.noProgressRounds = 0;
              }
              continue;
            }
            guards.resetErrors();
          }
        }

        if (mutated && !checkedSinceLastMutation && !params.skipAutoCheck && host.checkLive) {
          checkedSinceLastMutation = true;
          const auto = await runPostTurnAutoCheck({
            host,
            beforeDoc,
            currentDoc,
            touchedIds,
            roundNum,
            traces,
            timeline,
            roundLog,
            messages,
            turnText: turn.text,
            roundMeta,
            allowRepair: !postCheckRepaired,
            emit
          });
          finalCheck = auto.finalCheck;
          if (auto.needsRepair) {
            postCheckRepaired = true;
            continue;
          }
        }
        messages.push({
          role: "assistant",
          content: turn.text.trim() || assistantText.trim(),
          ...(roundMeta ? { meta: roundMeta } : {}),
          source: "assistant"
        });
        completedNaturally = true;
        break;
      }

      const midDsl = params.allowTextDslFences
        ? await executeFishDslFences({
            turnText: turn.text,
            currentDoc,
            roundNum,
            strings,
            traces,
            timeline,
            roundLog,
            pendingParents
          })
        : null;
      if (midDsl?.found) {
        if (midDsl.mutated) {
          currentDoc = midDsl.doc;
          lastStreamDoc = null;
          tx?.preview(currentDoc);
          mutated = true;
          checkedSinceLastMutation = false;
          for (const id of midDsl.appliedIds) touchedIds.add(id);
        }
        emit();
      }

      messages.push({
        role: "assistant",
        content: turn.text,
        toolCalls: turn.toolCalls,
        ...(roundMeta ? { meta: roundMeta } : {}),
        source: "assistant"
      });

      const execCtx: ToolExecContext = {
        host: toolHost,
        selectedIds,
        ...(images && images.length > 0 ? { turnImages: images } : {}),
        beforeDoc,
        getTouchedIds: () => touchedIds,
        recordTouchedIds: (ids) => {
          for (const id of ids) touchedIds.add(id);
        },
        pendingParents,
        getDoc: () => currentDoc,
        setDoc: (next) => {
          currentDoc = next;
          lastStreamDoc = null;
          params.onDocChange?.(next, touchedIds);
        },
        tx: tx as PluginTransactionHandle,
        markDirty: () => {
          mutated = true;
          checkedSinceLastMutation = false;
        },
        onImageCaptured: (url, annotated) => {
          capturedImages.push(url);
          if (annotated) capturedAnnotated = true;
        },
        extraToolHandler: params.extraToolHandler,
        guardToolCall: (toolName, toolArgs) =>
          guards.guardToolCall({
            toolName,
            toolArgs,
            currentDoc,
            depth,
            disableCapturePreview: params.disableCapturePreview
          }),
        recordToolCall: (toolName, toolArgs) => {
          if (guards.recordToolCall(toolName, toolArgs, currentDoc)) roundUseful = true;
        },
        signal
      };
      const batch = await runToolCallBatches({
        toolCalls: turn.toolCalls,
        roundNum,
        execCtx,
        traces,
        timeline,
        roundLog,
        strings,
        emit,
        signal,
        onOutcome: (tc, res, step) => {
          const checkCounts = readCheckCounts(res.output);
          if (checkCounts) finalCheck = checkCounts;
          if (tc.name === "check_design") checkedSinceLastMutation = true;
          const outcome = guards.evaluateToolOutcome(tc, res, step, strings);
          if (outcome.madeProgress) {
            mutated = true;
            checkedSinceLastMutation = false;
          }
          messages.push({
            role: "tool",
            toolCallId: tc.id,
            name: tc.name,
            content: capToolOutput(res.output, tc.name),
            source: "tool"
          });
          return outcome.stopped;
        }
      });
      if (batch.stopped || guards.error) break;

      if (capturedImages.length > 0) {
        const imgs = capturedImages;
        const annotated = capturedAnnotated;
        capturedImages = [];
        capturedAnnotated = false;
        messages.push({
          role: "user",
          content: annotated ? ANNOTATED_PREVIEW_LABEL : CAPTURED_PREVIEW_LABEL,
          images: imgs,
          source: "tool-preview"
        });
      }
      if (midDsl?.hadFailures && midDsl.feedbackText) {
        messages.push({
          role: "user",
          content: midDsl.feedbackText,
          source: "control"
        });
      }
      if (currentDoc === roundStartDoc) {
        if (roundUseful) {
          guards.noProgressRounds = 0;
        } else if (guards.noteNoProgress(messages, strings)) {
          break;
        }
      } else {
        guards.noProgressRounds = 0;
      }
    }

    const pausedAtLimit = !completedNaturally && !guards.error;
    const committedComments = !guards.error ? commentTx.commit() : null;
    return finishTurn({
      afterDoc: currentDoc,
      isMutated: mutated,
      fallbackAssistantText: mutated ? strings.doneDefault : (guards.error ? "" : strings.doneDefault),
      finalThinking: currentThinking(),
      finalTimeline: snapshotTimeline(),
      commitComments: committedComments,
      pausedAtLimit,
      error: guards.error
    });
  } catch (err) {
    if (activeThinking.trim()) {
      const lastRound = roundLogs[roundLogs.length - 1];
      if (lastRound && !lastRound.thinking) lastRound.thinking = activeThinking.trim();
      allThinking = appendThinking(allThinking, usage.calls, activeThinking);
      activeThinking = "";
    }
    const outcome = resolveTurnErrorOutcome({
      err,
      signal,
      tx,
      mutated,
      beforeDoc,
      currentDoc,
      lastStreamDoc,
      strings
    });
    return finishTurn({ ...outcome, finalThinking: allThinking, finalTimeline: snapshotTimeline() });
  }
}
