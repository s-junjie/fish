import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import type { AgentRunResult, LiveStatus } from "../engine/agent-loop";
import {
  applyScopedRedo,
  applyScopedUndo,
  buildScopedCompareDoc,
  type ScopedPatchReceipt
} from "../engine/rebase-commit";
import { appendTranscriptMessages, type TranscriptState } from "../engine/transcript";
import type { AgentStrings } from "../i18n";
import { saveSessionRecord, type SessionRecord } from "../session-storage";
import {
  listProfiles,
  selectActiveProfile,
  updateActiveProfile,
  type ByokConfig,
  type ChatMessage,
  type SubAgentRunSummary,
  type ToolTraceStep,
  type TurnTimelineItem,
  type TurnUsage
} from "../storage";
import type { LiveSession } from "./agent-runtime";
import { buildFinalAssistantMessage } from "./turn-record";

export class ReceiptController {
  private readonly receipts = new Map<string, ScopedPatchReceipt>();
  private readonly comparingIds = new Set<string>();

  get(receiptId: string | undefined): ScopedPatchReceipt | undefined {
    return receiptId ? this.receipts.get(receiptId) : undefined;
  }

  isComparing(receiptId: string | undefined): boolean {
    return Boolean(receiptId && this.comparingIds.has(receiptId));
  }

  register(receipt: ScopedPatchReceipt): void {
    this.receipts.set(receipt.id, receipt);
  }

  toggleCompare(host: PluginHostContext, receiptId: string): boolean {
    const receipt = this.receipts.get(receiptId);
    if (!receipt || receipt.undone) return false;
    const previewKey = `compare_${receiptId}`;
    if (this.comparingIds.has(receiptId)) {
      this.comparingIds.delete(receiptId);
      if (host.setRunPreview) host.setRunPreview(previewKey, null);
      else host.setPreviewDoc?.(null);
    } else {
      for (const prev of [...this.comparingIds]) {
        this.comparingIds.delete(prev);
        if (host.setRunPreview) host.setRunPreview(`compare_${prev}`, null);
      }
      this.comparingIds.add(receiptId);
      const baseDoc = host.commitScopedOps ? host.commitScopedOps(() => null) : host.docRef.current;
      const compareDoc = buildScopedCompareDoc(baseDoc, receipt);
      if (host.setRunPreview) host.setRunPreview(previewKey, compareDoc);
      else host.setPreviewDoc?.(compareDoc);
    }
    return true;
  }

  undo(host: PluginHostContext, receiptId: string, sessions: readonly LiveSession[]): boolean {
    const receipt = this.receipts.get(receiptId);
    if (!receipt || receipt.undone) return false;
    if (this.comparingIds.has(receiptId)) this.toggleCompare(host, receiptId);
    if (host.commitScopedOps) {
      host.commitScopedOps((latest) => applyScopedUndo(latest, receipt));
    } else {
      host.commitSnapshot(applyScopedUndo(host.docRef.current, receipt));
    }
    receipt.undone = true;
    syncSubAgentStatusForReceipt(sessions, receiptId, "reverted");
    return true;
  }

  redo(host: PluginHostContext, receiptId: string, sessions: readonly LiveSession[]): boolean {
    const receipt = this.receipts.get(receiptId);
    if (!receipt || !receipt.undone) return false;
    if (host.commitScopedOps) {
      host.commitScopedOps((latest) => applyScopedRedo(latest, receipt));
    } else {
      host.commitSnapshot(applyScopedRedo(host.docRef.current, receipt));
    }
    receipt.undone = false;
    syncSubAgentStatusForReceipt(sessions, receiptId, "done");
    return true;
  }
}

function syncSubAgentStatusForReceipt(
  sessions: readonly LiveSession[],
  receiptId: string,
  status: "done" | "reverted"
): void {
  for (const s of sessions) {
    let touched = false;
    const nextMsgs = s.record.messages.map((m) => {
      if (!m.subAgents) return m;
      let msgChanged = false;
      const nextSubs = m.subAgents.map((sub) => {
        if (sub.scopedReceiptId !== receiptId) return sub;
        msgChanged = true;
        touched = true;
        return { ...sub, status, stepText: status === "reverted" ? "Undone" : "Done" };
      });
      return msgChanged ? { ...m, subAgents: nextSubs } : m;
    });
    if (touched) {
      s.record = { ...s.record, messages: nextMsgs };
      void saveSessionRecord(s.record);
    }
  }
}

export function resolveSessionConfig(baseConfig: ByokConfig, session: LiveSession): ByokConfig {
  const { profileId, model } = session.record;
  if (profileId && profileId !== baseConfig.activeProfileId) {
    const profiles = listProfiles(baseConfig);
    if (profiles.some((p) => p.profileId === profileId)) {
      return selectActiveProfile(baseConfig, profileId, model);
    }
  }
  if (model && model !== baseConfig.model) {
    return updateActiveProfile(baseConfig, { model });
  }
  return baseConfig;
}

export function resolveTitleConfig(sessionCfg: ByokConfig, baseConfig: ByokConfig): ByokConfig | null {
  if (sessionCfg.provider !== "acp" && sessionCfg.model) return sessionCfg;
  const byok = listProfiles(baseConfig).find((p) => p.provider !== "acp" && Boolean(p.model));
  if (!byok) return null;
  return selectActiveProfile(baseConfig, byok.profileId, byok.model);
}

export function allocateSessionColorIndex(sessions: readonly LiveSession[], nextColorSlot: number): {
  colorIndex: number;
  nextSlot: number;
} {
  const used = new Set(sessions.map((s) => s.colorIndex));
  for (let i = 0; i < 4; i += 1) {
    const candidate = (nextColorSlot + i) % 4;
    if (!used.has(candidate)) {
      return { colorIndex: candidate, nextSlot: (candidate + 1) % 4 };
    }
  }
  const slot = nextColorSlot % 4;
  return { colorIndex: slot, nextSlot: (slot + 1) % 4 };
}

export function wrapSessionRecord(record: SessionRecord, colorIndex: number): LiveSession {
  return {
    record,
    colorIndex,
    busy: false,
    unreadDone: false,
    activeTurn: null,
    queued: null,
    pendingPermission: null,
    lastDiff: null,
    activeSubAgents: [],
    expandedSubId: null,
    draftText: ""
  };
}

export function applyTurnCompletionToSession(opts: {
  session: LiveSession;
  assistantId: string;
  result: AgentRunResult;
  completedSubAgents: SubAgentRunSummary[];
  isCurrentTurn: boolean;
  isActiveSession: boolean;
  bgRunning: boolean;
  strings: AgentStrings;
  host: PluginHostContext;
  threadId?: string;
}): { mergedSubs: SubAgentRunSummary[] } {
  const { session, assistantId, result, completedSubAgents, isCurrentTurn, isActiveSession, bgRunning, strings, host, threadId } = opts;
  const existingSaved = session.record.messages.find((m) => m.id === assistantId);
  const { message: finalAssistant, mergedSubs } = buildFinalAssistantMessage({
    assistantId,
    result,
    completedSubAgents,
    existingSaved,
    bgRunning,
    strings
  });
  const existingIdx = session.record.messages.findIndex((m) => m.id === assistantId);
  const finalHistory =
    existingIdx >= 0
      ? session.record.messages.map((m, i) => (i === existingIdx ? finalAssistant : m))
      : [...session.record.messages, finalAssistant];
  const shouldUpdateTranscript = isCurrentTurn || finalHistory[finalHistory.length - 1]?.id === assistantId;
  session.record = {
    ...session.record,
    messages: finalHistory,
    ...(shouldUpdateTranscript ? { transcript: result.transcript } : {}),
    updatedAt: Date.now()
  };
  if (isCurrentTurn) {
    session.activeTurn = null;
    if (!bgRunning) {
      session.activeSubAgents = [];
      if (!isActiveSession) session.unreadDone = true;
    }
  }
  if (threadId && !result.error && !result.aborted && host.comments) {
    if (result.mutated) host.comments.resolve(threadId, result.assistantText, true);
    else host.comments.reply(threadId, result.assistantText, true);
  }
  if (bgRunning) {
    session.lastDiff = null;
  } else if (result.mutated && result.diff) {
    session.lastDiff = {
      id: Date.now(),
      messageId: assistantId,
      beforeDoc: result.beforeDoc,
      afterDoc: result.afterDoc,
      diff: result.diff,
      scopedReceiptId: result.scopedReceipt?.id
    };
  } else if (mergedSubs.length > 0) {
    session.lastDiff = null;
  }
  void saveSessionRecord(session.record);
  return { mergedSubs };
}

export function applyTurnFailureToSession(opts: {
  session: LiveSession;
  assistantId: string;
  transcriptForRun: TranscriptState;
  prompt: string;
  images?: string[];
  err: unknown;
}): void {
  const { session, assistantId, transcriptForRun, prompt, images, err } = opts;
  const finalAssistant: ChatMessage = {
    id: assistantId,
    role: "assistant",
    content: "",
    createdAt: Date.now(),
    error: err instanceof Error ? err.message : String(err)
  };
  const fallbackTranscript: TranscriptState = appendTranscriptMessages(
    transcriptForRun,
    [{ message: { role: "user", content: prompt, ...(images?.length ? { images } : {}) }, source: "user" }],
    { contextKey: transcriptForRun.contextKey }
  );
  session.record = {
    ...session.record,
    messages: [...session.record.messages, finalAssistant],
    transcript: fallbackTranscript,
    updatedAt: Date.now()
  };
  session.activeTurn = null;
  session.activeSubAgents = [];
  void saveSessionRecord(session.record);
}

export function saveProvisionalStoppedTurn(
  session: LiveSession,
  abortedLabel: string,
  buildStoppedMsg: (turn: NonNullable<LiveSession["activeTurn"]>, subs: SubAgentRunSummary[], label: string) => ChatMessage
): string | null {
  if (!session.activeTurn) return null;
  const turn = session.activeTurn;
  const provisionalMsg = buildStoppedMsg(turn, session.activeSubAgents, abortedLabel);
  const existingIdx = session.record.messages.findIndex((m) => m.id === turn.id);
  const nextMsgs =
    existingIdx >= 0
      ? session.record.messages.map((m, i) => (i === existingIdx ? provisionalMsg : m))
      : [...session.record.messages, provisionalMsg];
  session.record = {
    ...session.record,
    messages: nextMsgs,
    updatedAt: Date.now()
  };
  void saveSessionRecord(session.record);
  return turn.id;
}

export interface StreamBufferState {
  turnSeq: number;
  flushTimer: ReturnType<typeof setTimeout> | null;
  pendingStream: {
    turnSeq: number;
    assistantId: string;
    text: string;
    thinking?: string;
    timeline: TurnTimelineItem[];
    traces: ToolTraceStep[];
    usage: TurnUsage;
    live?: LiveStatus;
  } | null;
}

export function flushStreamBuffer(
  meta: StreamBufferState,
  session: LiveSession,
  discard: boolean
): void {
  if (meta.flushTimer !== null) {
    clearTimeout(meta.flushTimer);
    meta.flushTimer = null;
  }
  if (!discard && meta.pendingStream && session.activeTurn && session.activeTurn.id === meta.pendingStream.assistantId) {
    const p = meta.pendingStream;
    session.activeTurn = {
      ...session.activeTurn,
      content: p.text,
      ...(p.thinking ? { thinking: p.thinking } : {}),
      timeline: p.timeline,
      traces: p.traces,
      usage: p.usage,
      live: p.live
    };
  }
  meta.pendingStream = null;
  if (discard) meta.turnSeq += 1;
}

export function createStreamScheduler(
  meta: StreamBufferState,
  session: LiveSession,
  mySeq: number,
  assistantId: string,
  emit: () => void
) {
  return (partial: {
    text: string;
    thinking?: string;
    timeline: TurnTimelineItem[];
    traces: ToolTraceStep[];
    usage: TurnUsage;
    live?: LiveStatus;
  }) => {
    if (mySeq !== meta.turnSeq) return;
    meta.pendingStream = { turnSeq: mySeq, assistantId, ...partial };
    if (meta.flushTimer !== null) return;
    meta.flushTimer = setTimeout(() => {
      meta.flushTimer = null;
      const p = meta.pendingStream;
      meta.pendingStream = null;
      if (!p || p.turnSeq !== meta.turnSeq || !session.activeTurn || session.activeTurn.id !== p.assistantId) return;
      session.activeTurn = {
        ...session.activeTurn,
        content: p.text,
        ...(p.thinking ? { thinking: p.thinking } : {}),
        timeline: p.timeline,
        traces: p.traces,
        usage: p.usage,
        live: p.live
      };
      emit();
    }, 32);
  };
}


