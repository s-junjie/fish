import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginHostContext, PluginTransactionHandle } from "../../../core/plugins/plugin-contract";
import type { DeclaredParentMap } from "../../_shared/agent-core/flat-dsl";
import type { ByokConfig, ChatMessage, ToolTraceStep, TurnTimelineItem, TurnUsage } from "../storage";
import {
  isLengthTruncated,
  type AdapterMessage,
  type AssistantReplayMeta,
  type TokenUsage
} from "../transport/adapters";
import { isReplayCandidateMeta, shouldReplayReasoningForRoute } from "../transport/capabilities";
import { formatNetworkError } from "../transport/cors-guard";
import { resolveEffectiveContextWindow } from "../transport/models";
import type { AgentStrings } from "../i18n";
import {
  buildRuntimeSnapshotText,
  deriveTranscriptMessages,
  transcriptFromHistory,
  type TranscriptState
} from "./transcript";
import {
  estimateContextOverhead,
  estimateMessagesTokens,
  measureContextTokens,
  runCompactionIfNeeded,
  type TokenAnchor
} from "./compaction";
import { buildTurnContext } from "./context-builder";
import { buildTurnSystemPrompt } from "./prompts";
import type { AgentRoundLog } from "./run-log";
import { collectTouchedIds, validatePreviewDoc } from "./sandbox-commit";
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
import { AGENT_TOOLS, parseOpsArray, toolError, type ToolExecContext } from "./tools";
import { runPostTurnAutoCheck } from "./auto-check";
import { executeFishDslFences } from "./dsl-turn";
import { executeRoundStream } from "./round-stream";
import {
  buildFinalTranscriptState,
  finalizeAgentTurn,
  type AgentRunResult
} from "./turn-finalize";

export type { AgentRunResult };

export interface LiveStatus {
  thinking?: string;
  streamingTool?: string;
  streamingOps?: number;
}

const MAX_TOOL_ROUNDS = 100;
const MAX_REPEAT_ERRORS = 3;
const MAX_CONSECUTIVE_ERRORS = 6;
const THINKING_EMIT_MS = 80;

function appendThinking(existing: string, round: number, chunk: string): string {
  const clean = chunk.trim();
  if (!clean) return existing;
  return existing ? `${existing}\n\n--- Round ${round} ---\n${clean}` : clean;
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
  const cacheRequestFields = {
    cacheKey: sessionId,
    ...(config.longCacheRetention ? { longCacheRetention: true } : {}),
    ...(config.promptCacheKeyMode ? { promptCacheKeyMode: config.promptCacheKeyMode } : {})
  };
  let appendedSnapshotText: string | undefined;
  let snapshotKey: string | undefined;
  let snapshotCount = baseTranscript.snapshotCount ?? 0;
  let compactionEvents = 0;
  const clearCaptureSeen = () => {
    for (const key of [...seenToolCalls.keys()]) {
      if (key.startsWith("capture_preview:")) seenToolCalls.delete(key);
    }
  };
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
  const runId = `run_${startedAt}_${Math.random().toString(36).slice(2, 7)}`;
  const beforeDoc = host.docRef.current;
  let currentDoc = beforeDoc;
  let lastStreamDoc: DesignDocument | null = null;
  let mutated = false;
  let checkedSinceLastMutation = false;
  let consecutiveErrors = 0;
  let lastErrorSig = "";
  let repeatErrorCount = 0;
  let emptyResponseRetries = 0;
  let truncationRetries = 0;
  let postCheckRepaired = false;
  let noProgressRounds = 0;
  const stableArgs = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(stableArgs).join(",")}]`;
    if (value && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableArgs(v)}`).join(",")}}`;
    }
    return JSON.stringify(value) ?? "undefined";
  };
  const seenToolCalls = new Map<string, DesignDocument>();
  const touchedIds = new Set<string>();
  const pendingParents: DeclaredParentMap = new Map();
  let tx: PluginTransactionHandle | null = null;
  let messages: AdapterMessage[] = [];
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
  let loopGuardError: string | undefined;
  let live: LiveStatus = {};

  const noteNoProgress = (): boolean => {
    noProgressRounds += 1;
    if (noProgressRounds >= 4) {
      loopGuardError = strings.noProgressStopped;
      return true;
    }
    if (noProgressRounds >= 2) {
      messages.push({
        role: "user",
        content:
          "No new canvas change or information was gained. Stop repeating calls — either call edit_canvas with the next edit, answer the user directly in plain text, or try a different tool call."
      });
    }
    return false;
  };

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

  const buildFinalTranscript = (): TranscriptState =>
    buildFinalTranscriptState({
      baseTranscript,
      messages,
      config,
      appendedSnapshotText,
      snapshotKey,
      summaryCompacted,
      snapshotCount,
      turnNumber,
      tokenAnchor,
      events: transactionEvents()
    });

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
    tx = host.beginTransaction
      ? host.beginTransaction()
      : {
          preview: () => {},
          commit: (d: DesignDocument) => host.commitSnapshot(d),
          cancel: () => {}
        };

    const model = config.model;
    const attachMeta = (meta: AssistantReplayMeta | undefined): AssistantReplayMeta | undefined =>
      meta ? { ...meta, provider: config.provider, model, turnSeq: turnNumber } : undefined;
    const contextWindow = resolveEffectiveContextWindow(config);
    const systemPrompt = buildTurnSystemPrompt();
    const overheadTokens = estimateContextOverhead(systemPrompt, AGENT_TOOLS);
    let turnMaxTokens: number | undefined;
    const absorbUsage = (u: TokenUsage | undefined) => {
      if (!u) return;
      usage.inputTokens += u.inputTokens;
      usage.outputTokens += u.outputTokens;
      usage.totalTokens += u.totalTokens;
      if (u.cachedTokens) usage.cachedTokens = (usage.cachedTokens ?? 0) + u.cachedTokens;
      if (u.cacheWriteTokens) usage.cacheWriteTokens = (usage.cacheWriteTokens ?? 0) + u.cacheWriteTokens;
    };
    messages = deriveTranscriptMessages(baseTranscript);
    messages.push({
      role: "user",
      content: userPrompt,
      ...(images && images.length > 0 ? { images } : {})
    });
    const contextJson = buildTurnContext(host, selectedIds);
    if (baseTranscript.contextKey !== contextJson) {
      const snapshotText = buildRuntimeSnapshotText(contextJson, snapshotCount);
      snapshotCount += 1;
      appendedSnapshotText = snapshotText;
      snapshotKey = contextJson;
      messages.push({ role: "user", content: snapshotText });
    }

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (measureContextTokens(messages, tokenAnchor, overheadTokens) >= nextPressureAllowedAt) {
        const compacted = await runCompactionIfNeeded({
          messages,
          config,
          systemPrompt,
          tools: AGENT_TOOLS,
          contextWindow,
          anchor: tokenAnchor,
          overheadTokens,
          cacheKey: sessionId,
          signal
        });
        if (compacted.stage !== "none") {
          if (compacted.stage === "summary") {
            usage.calls += 1;
            summaryCompacted = true;
            compactionEvents += 1;
          } else if (compacted.stage === "prune") {
            pruneEvents += 1;
          }
          absorbUsage(compacted.usage);
          tokenAnchor = undefined;
          nextPressureAllowedAt = compacted.measuredTokens + Math.floor(contextWindow * 0.15);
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
      const roundLog: AgentRoundLog = { round: roundNum, toolCalls: [] };
      roundLogs.push(roundLog);
      emit();

      const { turn, streamPreviewDoc } = await executeRoundStream({
        config,
        model,
        systemPrompt,
        messages,
        cacheRequestFields,
        sessionId,
        turnNumber,
        turnMaxTokens,
        contextWindow,
        overheadTokens,
        tokenAnchor,
        currentDoc,
        pendingParents,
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
        onCompaction: (stage, compUsage, nextAllowedAt) => {
          if (stage === "summary") {
            usage.calls += 1;
            summaryCompacted = true;
            compactionEvents += 1;
          } else if (stage === "prune") {
            pruneEvents += 1;
          }
          absorbUsage(compUsage);
          tokenAnchor = undefined;
          if (stage !== "none") {
            nextPressureAllowedAt = nextAllowedAt;
            clearCaptureSeen();
          }
        },
        onImageOffload: () => {
          imageOffloadEvents += 1;
          tokenAnchor = undefined;
          clearCaptureSeen();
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

      if (isLengthTruncated(turn.finishReason)) {
        if (streamPreviewDoc !== currentDoc) {
          lastStreamDoc = currentDoc;
          tx?.preview(currentDoc);
        }
        if (truncationRetries < 2) {
          truncationRetries += 1;
          messages.push({
            role: "assistant",
            content: turn.text.trim() || "(response truncated at output limit)",
            ...(roundMeta ? { meta: roundMeta } : {})
          });
          const dropped = turn.truncatedToolCalls;
          messages.push({
            role: "user",
            content:
              dropped && dropped.length > 0
                ? `Your previous response hit the output token limit (${turn.finishReason}), so the incomplete tool call(s) (${dropped.join(", ")}) were discarded without executing. Retry with a smaller, self-contained batch (one screen or section at a time).`
                : `Your previous response was cut off by the output token limit (${turn.finishReason}). Continue concisely from where you stopped without repeating completed work.`
          });
          continue;
        }
        if (!turn.text.trim()) {
          loopGuardError = strings.emptyModelResponse(turn.finishReason);
          break;
        }
      } else {
        truncationRetries = 0;
      }

      if (turn.toolCalls.length === 0) {
        if (!turn.text.trim()) {
          if (emptyResponseRetries < 2) {
            emptyResponseRetries += 1;
            const reasonHint = turn.finishReason ? ` (${turn.finishReason})` : "";
            messages.push({
              role: "user",
              content: `Your previous response stopped with no text or tool call${reasonHint}. Call edit_canvas with a compact batch (one screen or section at a time) or reply with text.`
            });
            continue;
          }
          loopGuardError = strings.emptyModelResponse(turn.finishReason);
          break;
        }
        emptyResponseRetries = 0;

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
            consecutiveErrors += 1;
            const sig = dslRes.errorSignature ?? "flat_dsl::error";
            if (sig === lastErrorSig) repeatErrorCount += 1;
            else {
              lastErrorSig = sig;
              repeatErrorCount = 1;
            }
            messages.push({
              role: "assistant",
              content: turn.text.trim(),
              ...(roundMeta ? { meta: roundMeta } : {})
            });
            messages.push({
              role: "user",
              content: dslRes.feedbackText ?? "Flat DSL had errors; fix failed blocks."
            });
            if (repeatErrorCount >= MAX_REPEAT_ERRORS || consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
              loopGuardError = strings.repeatedErrorStopped;
              break;
            }
            if (currentDoc === roundStartDoc) {
              if (noteNoProgress()) break;
            } else {
              noProgressRounds = 0;
            }
            continue;
          }
          consecutiveErrors = 0;
          repeatErrorCount = 0;
          lastErrorSig = "";
        }

        if (mutated && !checkedSinceLastMutation && host.checkLive) {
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
          ...(roundMeta ? { meta: roundMeta } : {})
        });
        completedNaturally = true;
        break;
      }

      const midDsl = await executeFishDslFences({
        turnText: turn.text,
        currentDoc,
        roundNum,
        strings,
        traces,
        timeline,
        roundLog,
        pendingParents
      });
      if (midDsl.found) {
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
        ...(roundMeta ? { meta: roundMeta } : {})
      });

      const execCtx: ToolExecContext = {
        host: toolHost,
        selectedIds,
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
        guardToolCall: (toolName, toolArgs) => {
          if (toolName === "edit_canvas" || toolName === "apply_ops") return null;
          const key = `${toolName}:${stableArgs(toolArgs)}`;
          if (seenToolCalls.get(key) !== currentDoc) return null;
          if (toolName === "capture_preview") {
            return toolError(
              "Duplicate capture_preview call skipped: this exact preview is already in context and the canvas is unchanged",
              "Change elementId, scale, pageId, or annotations to inspect something different, or call edit_canvas with the next edit."
            );
          }
          return toolError(
            `Duplicate ${toolName} call skipped: the canvas is unchanged since the previous identical call`,
            "Do not repeat identical tool calls on an unchanged canvas; call edit_canvas with the next edit or answer the user."
          );
        },
        recordToolCall: (toolName, toolArgs) => {
          if (toolName === "edit_canvas" || toolName === "apply_ops") return;
          const key = `${toolName}:${stableArgs(toolArgs)}`;
          if (seenToolCalls.get(key) !== currentDoc) roundUseful = true;
          seenToolCalls.set(key, currentDoc);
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
          let madeProgress = false;
          let editCanvasErrorSig: string | undefined;
          if (tc.name === "edit_canvas") {
            try {
              const parsed = JSON.parse(res.output) as {
                appliedCount?: unknown;
                error?: unknown;
                failed?: Array<{ blockId?: unknown; error?: unknown; reason?: unknown }>;
              };
              if (typeof parsed.appliedCount === "number" && parsed.appliedCount > 0) {
                madeProgress = true;
                mutated = true;
                checkedSinceLastMutation = false;
                noProgressRounds = 0;
              } else if (!res.ok) {
                const first = Array.isArray(parsed.failed) ? parsed.failed[0] : undefined;
                editCanvasErrorSig = first
                  ? `edit_canvas::${String(first.blockId ?? "?")}::${String(first.error ?? first.reason ?? parsed.error ?? step.detail)}`
                  : `edit_canvas::${String(parsed.error ?? step.detail)}`;
              }
            } catch {
            }
          }
          if (tc.name === "apply_ops" && res.ok) {
            const parsedOps = parseOpsArray(tc.arguments.ops);
            if (parsedOps.ok) {
              for (const id of collectTouchedIds(parsedOps.ops)) touchedIds.add(id);
            }
          }
          if (res.ok || madeProgress) {
            consecutiveErrors = 0;
            repeatErrorCount = 0;
            lastErrorSig = "";
          } else {
            consecutiveErrors += 1;
            const sig = editCanvasErrorSig ?? `${tc.name}::${step.detail}`;
            if (sig === lastErrorSig) {
              repeatErrorCount += 1;
            } else {
              lastErrorSig = sig;
              repeatErrorCount = 1;
            }
          }
          messages.push({
            role: "tool",
            toolCallId: tc.id,
            name: tc.name,
            content: capToolOutput(res.output, tc.name)
          });
          if (repeatErrorCount >= MAX_REPEAT_ERRORS || consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
            loopGuardError = strings.repeatedErrorStopped;
            return true;
          }
          return false;
        }
      });
      if (batch.stopped || loopGuardError) break;

      if (capturedImages.length > 0) {
        const imgs = capturedImages;
        const annotated = capturedAnnotated;
        capturedImages = [];
        capturedAnnotated = false;
        messages.push({
          role: "user",
          content: annotated ? ANNOTATED_PREVIEW_LABEL : CAPTURED_PREVIEW_LABEL,
          images: imgs
        });
      }
      if (midDsl.hadFailures && midDsl.feedbackText) {
        messages.push({
          role: "user",
          content: midDsl.feedbackText
        });
      }
      if (currentDoc === roundStartDoc) {
        if (roundUseful) {
          noProgressRounds = 0;
        } else if (noteNoProgress()) {
          break;
        }
      } else {
        noProgressRounds = 0;
      }
    }

    const pausedAtLimit = !completedNaturally && !loopGuardError;
    const committedComments = !loopGuardError ? commentTx.commit() : null;
    return finishTurn({
      afterDoc: currentDoc,
      isMutated: mutated,
      fallbackAssistantText: mutated ? strings.doneDefault : (loopGuardError ? "" : strings.doneDefault),
      finalThinking: currentThinking(),
      finalTimeline: snapshotTimeline(),
      commitComments: committedComments,
      pausedAtLimit,
      error: loopGuardError
    });
  } catch (err) {
    if (activeThinking.trim()) {
      const lastRound = roundLogs[roundLogs.length - 1];
      if (lastRound && !lastRound.thinking) lastRound.thinking = activeThinking.trim();
      allThinking = appendThinking(allThinking, usage.calls, activeThinking);
      activeThinking = "";
    }
    const finalThinking = allThinking;
    const finalTimeline = snapshotTimeline();
    if ((err as Error)?.name === "AbortError" || signal.aborted) {
      if (tx && mutated && currentDoc !== beforeDoc) {
        return finishTurn({
          afterDoc: currentDoc,
          isMutated: true,
          fallbackAssistantText: strings.abortedKept,
          finalThinking,
          finalTimeline,
          aborted: true
        });
      }
      if (tx && lastStreamDoc && lastStreamDoc !== beforeDoc) {
        const validPreview = validatePreviewDoc(beforeDoc, lastStreamDoc);
        if (validPreview) {
          return finishTurn({
            afterDoc: validPreview,
            isMutated: true,
            fallbackAssistantText: strings.abortedKept,
            finalThinking,
            finalTimeline,
            aborted: true
          });
        }
      }
      return finishTurn({
        afterDoc: beforeDoc,
        isMutated: false,
        fallbackAssistantText: strings.aborted,
        finalThinking,
        finalTimeline,
        aborted: true
      });
    }
    const formatted = formatNetworkError(err, strings);
    if (tx && mutated && currentDoc !== beforeDoc) {
      return finishTurn({
        afterDoc: currentDoc,
        isMutated: true,
        fallbackAssistantText: strings.abortedKept,
        finalThinking,
        finalTimeline,
        error: formatted
      });
    }
    return finishTurn({
      afterDoc: beforeDoc,
      isMutated: false,
      fallbackAssistantText: "",
      finalThinking,
      finalTimeline,
      error: formatted
    });
  }
}
