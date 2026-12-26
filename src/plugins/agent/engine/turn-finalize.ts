import type { FishCommentsDocument } from "../../../core/comments/types";
import type { DesignDocument } from "../../../core/dsl/types";
import type { AgentScope, PluginTransactionHandle } from "../../../core/plugins/plugin-contract";
import { diffDocuments, type DocumentDiffResult } from "../../_shared/agent-core/diff";
import type { AgentStrings } from "../i18n";
import type { ByokConfig, SubAgentRunSummary, ToolTraceStep, TurnReceipt, TurnTimelineItem, TurnUsage } from "../storage";
import type { TokenAnchor } from "./compaction";
import { buildTurnSummary, type CheckCounts } from "./context-window";
import type { AgentRoundLog, AgentRunLog } from "./run-log";
import { canonicalizeDocForDiff } from "./sandbox-commit";
import { captureScopedReceipt, type ScopedPatchReceipt } from "./rebase-commit";
import { toStoredTranscriptMessage, type ContextStateSnapshot, type TranscriptMessage, type TranscriptState } from "./transcript";

export interface AgentRunResult {
  assistantText: string;
  thinking?: string;
  timeline: TurnTimelineItem[];
  traces: ToolTraceStep[];
  usage: TurnUsage;
  mutated: boolean;
  beforeDoc: DesignDocument;
  afterDoc: DesignDocument;
  beforeComments?: FishCommentsDocument;
  afterComments?: FishCommentsDocument;
  diff?: DocumentDiffResult;
  scopedReceipt?: ScopedPatchReceipt;
  receipt?: TurnReceipt;
  subAgents?: SubAgentRunSummary[];
  backgroundSubAgentsRunning?: boolean;
  turnSummary?: string;
  aborted?: boolean;
  pausedAtLimit?: boolean;
  error?: string;
  transcript: TranscriptState;
  runLog: AgentRunLog;
}

export function repairIncompleteToolCalls(list: TranscriptMessage[]): TranscriptMessage[] {
  const out: TranscriptMessage[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const msg = list[i];
    out.push(msg);
    if (msg.role !== "assistant" || !msg.toolCalls || msg.toolCalls.length === 0) continue;
    const seen = new Set<string>();
    let j = i + 1;
    while (j < list.length && list[j].role === "tool") {
      const toolMsg = list[j] as Extract<TranscriptMessage, { role: "tool" }>;
      seen.add(toolMsg.toolCallId);
      out.push(toolMsg);
      j += 1;
    }
    for (const tc of msg.toolCalls) {
      if (seen.has(tc.id)) continue;
      seen.add(tc.id);
      out.push({
        role: "tool",
        toolCallId: tc.id,
        name: tc.name,
        content: JSON.stringify({ ok: false, error: "not executed", stopped: true }),
        source: "tool"
      });
    }
    i = j - 1;
  }
  return out;
}

export function buildFinalTranscriptState(opts: {
  baseTranscript: TranscriptState;
  messages: TranscriptMessage[];
  config: ByokConfig;
  appendedSnapshotText?: string;
  snapshotKey?: string;
  contextState?: ContextStateSnapshot;
  summaryCompacted: boolean;
  snapshotCount: number;
  turnNumber: number;
  tokenAnchor?: TokenAnchor;
  events: { compactions: number; prunes: number; imageOffloads: number };
}): TranscriptState {
  const repairedMessages = repairIncompleteToolCalls(opts.messages);
  const snapshotSurvives =
    opts.appendedSnapshotText !== undefined &&
    repairedMessages.some((m) => m.role === "user" && m.content === opts.appendedSnapshotText);
  const contextKey =
    opts.appendedSnapshotText !== undefined
      ? (snapshotSurvives ? opts.snapshotKey : undefined)
      : (opts.summaryCompacted ? undefined : opts.baseTranscript.contextKey);
  const contextState =
    opts.appendedSnapshotText !== undefined
      ? (snapshotSurvives ? opts.contextState : undefined)
      : (opts.summaryCompacted ? undefined : (opts.contextState ?? opts.baseTranscript.contextState));
  const { events, tokenAnchor } = opts;
  return {
    version: 1,
    sessionId: opts.baseTranscript.sessionId,
    messages: repairedMessages.map((m) => toStoredTranscriptMessage(m)),
    ...(contextKey ? { contextKey } : {}),
    ...(contextState ? { contextState } : {}),
    ...(opts.snapshotCount > 0 ? { snapshotCount: opts.snapshotCount } : {}),
    ...(events.compactions > 0 ? { compactions: events.compactions } : {}),
    ...(events.prunes > 0 ? { prunes: events.prunes } : {}),
    ...(events.imageOffloads > 0 ? { imageOffloads: events.imageOffloads } : {}),
    ...(opts.baseTranscript.toolSetChanges ? { toolSetChanges: opts.baseTranscript.toolSetChanges } : {}),
    turnCount: opts.turnNumber,
    ...(tokenAnchor
      ? {
          anchor: {
            provider: tokenAnchor.provider ?? opts.config.provider,
            model: tokenAnchor.model ?? opts.config.model,
            inputTokens: tokenAnchor.inputTokens,
            estimatedTokens: tokenAnchor.estimatedTokens
          }
        }
      : {}),
    ...(opts.baseTranscript.migrated ? { migrated: true } : {})
  };
}

export function finalizeAgentTurn(opts: {
  runId: string;
  fileId: string;
  startedAt: number;
  config: ByokConfig;
  strings: AgentStrings;
  userPrompt: string;
  selectedIds: ReadonlySet<string>;
  imageCount: number;
  usage: TurnUsage;
  traces: ToolTraceStep[];
  timeline: TurnTimelineItem[];
  roundLogs: AgentRoundLog[];
  events: { compactions: number; prunes: number; imageOffloads: number };
  transcript: TranscriptState;
  beforeDoc: DesignDocument;
  afterDoc: DesignDocument;
  targetId?: string;
  scope?: AgentScope;
  tx: PluginTransactionHandle | null;
  mutated: boolean;
  commitComments?: { before: FishCommentsDocument; after: FishCommentsDocument } | null;
  assistantText: string;
  fallbackAssistantText: string;
  finalThinking: string;
  finalCheck?: CheckCounts;
  aborted?: boolean;
  pausedAtLimit?: boolean;
  error?: string;
}): AgentRunResult {
  let diff: DocumentDiffResult | undefined;
  let scopedReceipt: ScopedPatchReceipt | undefined;
  if (opts.mutated) {
    const canonicalBefore = canonicalizeDocForDiff(opts.beforeDoc);
    opts.tx?.commit(opts.afterDoc);
    diff = diffDocuments(canonicalBefore, opts.afterDoc);
    scopedReceipt = captureScopedReceipt(opts.runId, canonicalBefore, opts.afterDoc, diff, opts.targetId, opts.scope);
  } else {
    opts.tx?.cancel();
  }
  const finishedAt = Date.now();
  const receipt: TurnReceipt | undefined =
    opts.mutated && diff
      ? {
          added: diff.elements.added.length,
          removed: diff.elements.removed.length,
          modified: diff.elements.modified.length,
          tokens: diff.tokens.added.length + diff.tokens.removed.length + diff.tokens.modified.length,
          ...(opts.finalCheck ? { check: { ...opts.finalCheck } } : {})
        }
      : undefined;
  const { events } = opts;
  const runLog: AgentRunLog = {
    id: opts.runId,
    fileId: opts.fileId,
    startedAt: opts.startedAt,
    finishedAt,
    durationMs: Math.max(0, finishedAt - opts.startedAt),
    provider: opts.config.provider,
    model: opts.config.model,
    prompt: opts.userPrompt,
    selectedIds: [...opts.selectedIds],
    imageCount: opts.imageCount,
    usage: { ...opts.usage },
    mutated: opts.mutated,
    ...(diff
      ? {
          diffSummary: {
            added: diff.elements.added.length,
            removed: diff.elements.removed.length,
            modified: diff.elements.modified.length
          }
        }
      : {}),
    ...(opts.aborted ? { aborted: true } : {}),
    ...(opts.pausedAtLimit ? { pausedAtLimit: true } : {}),
    ...(opts.error ? { error: opts.error } : {}),
    ...(events.compactions > 0 || events.prunes > 0 || events.imageOffloads > 0
      ? { transcriptEvents: events }
      : {}),
    rounds: opts.roundLogs
  };

  return {
    assistantText: opts.assistantText.trim() || opts.fallbackAssistantText,
    ...(opts.finalThinking ? { thinking: opts.finalThinking } : {}),
    timeline: opts.timeline,
    traces: opts.traces,
    usage: opts.usage,
    mutated: opts.mutated,
    beforeDoc: opts.beforeDoc,
    afterDoc: opts.afterDoc,
    ...(opts.commitComments
      ? { beforeComments: opts.commitComments.before, afterComments: opts.commitComments.after }
      : {}),
    ...(diff ? { diff } : {}),
    ...(scopedReceipt ? { scopedReceipt } : {}),
    ...(receipt ? { receipt } : {}),
    turnSummary: buildTurnSummary(diff, opts.finalCheck, opts.error),
    ...(opts.aborted ? { aborted: true } : {}),
    ...(opts.pausedAtLimit ? { pausedAtLimit: true } : {}),
    ...(opts.error ? { error: opts.error } : {}),
    transcript: opts.transcript,
    runLog
  };
}
