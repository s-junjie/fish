import type { DesignDocument } from "../../../core/dsl/types";
import type { AgentPresenceItem, AgentScope, PluginHostContext } from "../../../core/plugins/plugin-contract";
import { getActivePage } from "../../_host";
import {
  closeActiveAcpSession,
  respondAcpPermission,
  runAcpTurn,
  type AcpPermissionRequest
} from "../engine/acp-runner";
import { AcpBackgroundTracker, buildSubAgentPresences } from "./acp-background";
import { buildProvisionalStoppedMessage } from "./turn-record";
import { runAgentTurn, type LiveStatus } from "../engine/agent-loop";
import type { ScopedPatchReceipt } from "../engine/rebase-commit";
import { postDevRunLog } from "../engine/run-log";
import { ScopeLeaseManager } from "../engine/scope-lease";
import { generateAiSessionTitle, sanitizeSessionTitle } from "../engine/session-title";
import type { AgentStrings } from "../i18n";
import {
  createNewSessionRecord,
  deleteSessionRecord,
  deriveSessionTitle,
  loadFileSessions,
  saveSessionRecord,
  type SessionRecord
} from "../session-storage";
import {
  saveRunLog,
  type ByokConfig,
  type ChatMessage,
  type SubAgentRunSummary
} from "../storage";
import type { LastTurnDiff } from "../ui/DiffBar";
import type { ActiveTurn } from "../ui/MessageStream";
import type { ToolExecContext } from "../engine/tools";
import type { TranscriptState } from "../engine/transcript";
import { buildAgentTools } from "../engine/tool-schemas";
import { buildInitialDirectPresence, PresenceController } from "./presence-controller";
import {
  allocateSessionColorIndex,
  applyTurnCompletionToSession,
  applyTurnFailureToSession,
  createStreamScheduler,
  flushStreamBuffer,
  ReceiptController,
  resolveSessionConfig,
  resolveTitleConfig,
  saveProvisionalStoppedTurn,
  type StreamBufferState,
  wrapSessionRecord
} from "./session-lifecycle";

export interface QueuedTurn {
  prompt: string;
  images?: string[];
  selectedIds: Set<string>;
}

export interface LiveSession {
  record: SessionRecord;
  colorIndex: number;
  busy: boolean;
  unreadDone: boolean;
  activeTurn: ActiveTurn | null;
  queued: QueuedTurn | null;
  pendingPermission: AcpPermissionRequest | null;
  lastDiff: LastTurnDiff | null;
  activeSubAgents: SubAgentRunSummary[];
  expandedSubId: string | null;
  draftText: string;
}

export interface SubAgentExecutorArgs {
  host: PluginHostContext;
  config: ByokConfig;
  strings: AgentStrings;
  fileId: string;
  sessionId: string;
  baseColorIndex?: number;
  leaseManager: ScopeLeaseManager;
  args: Record<string, unknown>;
  execCtx: ToolExecContext;
  parentTranscript?: TranscriptState;
  signal: AbortSignal;
  onSubAgentsChange: (items: SubAgentRunSummary[]) => void;
  onRegisterReceipt: (receipt: ScopedPatchReceipt) => void;
  onPresenceChange: (items: AgentPresenceItem[]) => void;
}

export type SubAgentExecutor = (
  params: SubAgentExecutorArgs
) => Promise<{ ok: boolean; output: string; subAgents: SubAgentRunSummary[] }>;

interface SessionInternals extends StreamBufferState {
  abort: AbortController | null;
  abortedLabel: string;
  stoppedAssistantIds: Set<string>;
  titleGenRequested: boolean;
}

export class AgentRuntimeManager {
  private fileId = "";
  private hydrated = false;
  private sessions: LiveSession[] = [];
  private activeSessionId = "";
  private sidebarOpen = false;
  private nextColorSlot = 0;
  private readonly internals = new Map<string, SessionInternals>();
  private readonly receipts = new ReceiptController();
  private readonly presence = new PresenceController();
  private readonly listeners = new Set<() => void>();
  private hostRef: PluginHostContext | null = null;
  private subAgentExecutor: SubAgentExecutor | null = null;
  readonly leaseManager = new ScopeLeaseManager();
  private readonly acpBg: AcpBackgroundTracker;

  constructor() {
    this.acpBg = new AcpBackgroundTracker({
      getHost: () => this.hostRef,
      getSession: (id) => this.sessions.find((s) => s.record.sessionId === id),
      isActiveSession: (id) => this.activeSessionId === id,
      onTitleUpdate: (id, title) => this.applyAiSessionTitle(id, title),
      onRegisterReceipt: (rec) => this.registerReceipt(rec),
      onPresencesChange: (id, items) => this.presence.setSub(id, items, this.hostRef),
      onEmit: () => this.emit()
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }

  setHost(host: PluginHostContext): void {
    this.hostRef = host;
  }

  setSubAgentExecutor(executor: SubAgentExecutor | null): void {
    this.subAgentExecutor = executor;
  }

  private intern(sessionId: string): SessionInternals {
    let entry = this.internals.get(sessionId);
    if (!entry) {
      entry = {
        turnSeq: 0,
        abort: null,
        flushTimer: null,
        pendingStream: null,
        abortedLabel: "Stopped.",
        stoppedAssistantIds: new Set(),
        titleGenRequested: false
      };
      this.internals.set(sessionId, entry);
    }
    return entry;
  }

  setExternalPresence(key: string, item: AgentPresenceItem | null): void {
    this.presence.setExternal(key, item, this.hostRef);
  }

  clearExternalPresences(): void {
    this.presence.clearExternal(this.hostRef);
  }

  private wrapRecord(record: SessionRecord, colorIndex?: number): LiveSession {
    if (colorIndex !== undefined) return wrapSessionRecord(record, colorIndex);
    const alloc = allocateSessionColorIndex(this.sessions, this.nextColorSlot);
    this.nextColorSlot = alloc.nextSlot;
    return wrapSessionRecord(record, alloc.colorIndex);
  }

  getSnapshot(): {
    sessions: readonly LiveSession[];
    activeSession: LiveSession;
    activeSessionId: string;
    sidebarOpen: boolean;
    runningWorkers: number;
  } {
    if (this.sessions.length === 0) {
      const initial = this.wrapRecord(createNewSessionRecord(this.fileId));
      this.sessions = [initial];
      this.activeSessionId = initial.record.sessionId;
    }
    const active =
      this.sessions.find((s) => s.record.sessionId === this.activeSessionId) ?? this.sessions[0];
    this.activeSessionId = active.record.sessionId;
    let runningWorkers = 0;
    for (const s of this.sessions) {
      const subActive = s.activeSubAgents.filter((a) => a.status === "running" || a.status === "waiting").length;
      if (subActive > 0) runningWorkers += subActive;
      else if (s.busy) runningWorkers += 1;
    }
    return {
      sessions: this.sessions,
      activeSession: active,
      activeSessionId: this.activeSessionId,
      sidebarOpen: this.sidebarOpen,
      runningWorkers
    };
  }

  async hydrate(fileId: string, config: ByokConfig): Promise<void> {
    if (this.hydrated && this.fileId === fileId) return;
    this.fileId = fileId;
    this.hydrated = true;
    const loaded = await loadFileSessions(fileId);
    if (loaded.length > 0) {
      this.sessions = loaded.map((r, i) => this.wrapRecord(r, i % 4));
      this.nextColorSlot = loaded.length % 4;
      this.activeSessionId = this.sessions[0].record.sessionId;
      this.sidebarOpen = this.sessions.length > 1;
      this.hostRef?.requestWindowWidth?.(this.sidebarOpen);
    } else {
      const fresh = createNewSessionRecord(fileId, {
        profileId: config.activeProfileId,
        model: config.model,
        allowSubAgents: true
      });
      this.sessions = [this.wrapRecord(fresh)];
      this.activeSessionId = fresh.sessionId;
      this.sidebarOpen = false;
      this.hostRef?.requestWindowWidth?.(false);
    }
    this.emit();
  }

  setSidebarOpen(open: boolean): void {
    if (this.sidebarOpen === open) return;
    this.sidebarOpen = open;
    this.hostRef?.requestWindowWidth?.(open);
    this.emit();
  }

  toggleSidebar(): void {
    this.setSidebarOpen(!this.sidebarOpen);
  }

  createSession(config: ByokConfig, options?: { openSidebar?: boolean }): LiveSession {
    const cur = this.getSnapshot().activeSession;
    const rec = createNewSessionRecord(this.fileId, {
      profileId: cur.record.profileId ?? config.activeProfileId,
      model: cur.record.model ?? config.model,
      allowSubAgents: cur.record.allowSubAgents !== false
    });
    const live = this.wrapRecord(rec);
    this.sessions = [live, ...this.sessions];
    this.activeSessionId = rec.sessionId;
    if (options?.openSidebar !== false && this.sessions.length >= 2 && !this.sidebarOpen) {
      this.sidebarOpen = true;
      this.hostRef?.requestWindowWidth?.(true);
    }
    this.emit();
    return live;
  }

  selectSession(sessionId: string, expandSubId?: string): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target) return;
    this.activeSessionId = sessionId;
    target.unreadDone = false;
    if (expandSubId) target.expandedSubId = expandSubId;
    this.emit();
  }

  toggleExpandedSub(sessionId: string, subId: string): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target) return;
    target.expandedSubId = target.expandedSubId === subId ? null : subId;
    this.emit();
  }

  setDraft(sessionId: string, text: string): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (target) target.draftText = text;
  }

  setSessionModel(sessionId: string, model: string, profileId?: string): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target) return;
    target.record = {
      ...target.record,
      model,
      ...(profileId ? { profileId } : {})
    };
    void saveSessionRecord(target.record);
    this.emit();
  }

  toggleSessionSubAgents(sessionId: string): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target) return;
    const prevTranscript = target.record.transcript;
    const nextTranscript =
      prevTranscript && prevTranscript.messages.length > 0
        ? {
            ...prevTranscript,
            anchor: undefined,
            toolSetChanges: (prevTranscript.toolSetChanges ?? 0) + 1
          }
        : prevTranscript;
    target.record = {
      ...target.record,
      allowSubAgents: !(target.record.allowSubAgents !== false),
      ...(nextTranscript ? { transcript: nextTranscript } : {})
    };
    void saveSessionRecord(target.record);
    this.emit();
  }

  stopBackgroundSubAgents(sessionId: string): void {
    this.acpBg.stopBackgroundSubAgents(sessionId);
  }

  deleteSession(sessionId: string, config: ByokConfig): void {
    this.stopSession(sessionId, { discard: true });
    this.acpBg.disposeSession(sessionId);
    closeActiveAcpSession(sessionId);
    this.leaseManager.releaseBySession(sessionId);
    this.internals.delete(sessionId);
    void deleteSessionRecord(sessionId);
    this.sessions = this.sessions.filter((s) => s.record.sessionId !== sessionId);
    if (this.sessions.length === 0) {
      const fresh = createNewSessionRecord(this.fileId, {
        profileId: config.activeProfileId,
        model: config.model,
        allowSubAgents: true
      });
      this.sessions = [this.wrapRecord(fresh)];
      this.activeSessionId = fresh.sessionId;
      this.sidebarOpen = false;
      this.hostRef?.requestWindowWidth?.(false);
    } else if (this.activeSessionId === sessionId) {
      this.activeSessionId = this.sessions[0].record.sessionId;
    }
    this.presence.clearSession(sessionId, this.hostRef);
    this.emit();
  }

  applyAiSessionTitle(sessionId: string, rawTitle: string): void {
    const clean = sanitizeSessionTitle(rawTitle);
    if (clean.length < 2) return;
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target || target.record.title === clean) return;
    target.record = {
      ...target.record,
      title: clean,
      titleAutoGenerated: true
    };
    void saveSessionRecord(target.record);
    this.emit();
  }

  private maybeGenerateAiTitle(
    sessionId: string,
    sessionCfg: ByokConfig,
    baseConfig: ByokConfig,
    prompt: string,
    assistantSummary?: string
  ): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target || target.record.titleAutoGenerated) return;
    const meta = this.intern(sessionId);
    if (meta.titleGenRequested) return;
    const titleCfg = resolveTitleConfig(sessionCfg, baseConfig);
    if (!titleCfg) return;
    meta.titleGenRequested = true;
    void generateAiSessionTitle({ config: titleCfg, userPrompt: prompt, assistantSummary }).then((title) => {
      if (title) this.applyAiSessionTitle(sessionId, title);
    });
  }

  stopSession(sessionId: string, options?: { discard?: boolean }): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    const meta = this.internals.get(sessionId);
    const discard = Boolean(options?.discard);
    if (!discard && this.acpBg.hasActiveBackground(sessionId) && !target?.busy) {
      this.acpBg.stopBackgroundSubAgents(sessionId);
      return;
    }

    if (meta && target) flushStreamBuffer(meta, target, discard);

    if (!discard && target?.activeTurn) {
      const stoppedId = saveProvisionalStoppedTurn(
        target,
        meta?.abortedLabel || "Stopped.",
        buildProvisionalStoppedMessage
      );
      if (stoppedId) meta?.stoppedAssistantIds.add(stoppedId);
    }

    if (meta) {
      meta.abort?.abort();
      meta.abort = null;
    }
    this.leaseManager.releaseBySession(sessionId);
    if (target) {
      target.busy = false;
      target.activeTurn = null;
      target.activeSubAgents = [];
      target.pendingPermission = null;
    }
    this.presence.clearSession(sessionId, this.hostRef);
    this.emit();
  }

  queueTurn(sessionId: string, turn: QueuedTurn): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target) return;
    target.queued = turn;
    this.emit();
  }

  discardQueue(sessionId: string): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target) return;
    target.queued = null;
    this.emit();
  }

  popQueue(sessionId: string): QueuedTurn | null {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target || !target.queued) return null;
    const item = target.queued;
    target.queued = null;
    this.emit();
    return item;
  }

  respondPermission(sessionId: string, optionId?: string | null): void {
    const target = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!target?.pendingPermission) return;
    const req = target.pendingPermission;
    target.pendingPermission = null;
    this.presence.setDirectStatus(sessionId, "running", this.hostRef);
    respondAcpPermission(req.sessionId, req.requestId, optionId);
    this.emit();
  }

  getReceipt(receiptId: string | undefined): ScopedPatchReceipt | undefined {
    return this.receipts.get(receiptId);
  }

  isComparing(receiptId: string | undefined): boolean {
    return this.receipts.isComparing(receiptId);
  }

  registerReceipt(receipt: ScopedPatchReceipt): void {
    this.receipts.register(receipt);
  }

  toggleCompareReceipt(host: PluginHostContext, receiptId: string): void {
    if (this.receipts.toggleCompare(host, receiptId)) this.emit();
  }

  undoReceipt(host: PluginHostContext, receiptId: string): boolean {
    const ok = this.receipts.undo(host, receiptId, this.sessions);
    if (ok) this.emit();
    return ok;
  }

  redoReceipt(host: PluginHostContext, receiptId: string): boolean {
    const ok = this.receipts.redo(host, receiptId, this.sessions);
    if (ok) this.emit();
    return ok;
  }

  resolveSessionConfig(baseConfig: ByokConfig, session: LiveSession): ByokConfig {
    return resolveSessionConfig(baseConfig, session);
  }

  findSelectionConflict(doc: DesignDocument, selectedIds: ReadonlySet<string>, sessionId: string): string | null {
    if (selectedIds.size === 0) return null;
    const page = getActivePage(doc);
    const holder = this.leaseManager.findConflict(doc, page.id, [...selectedIds], sessionId);
    if (!holder) return null;
    const owner = this.sessions.find((s) => s.record.sessionId === holder.sessionId);
    return owner?.record.title || holder.label;
  }

  async sendTurn(params: {
    host: PluginHostContext;
    baseConfig: ByokConfig;
    strings: AgentStrings;
    sessionId: string;
    prompt: string;
    images?: string[];
    selectedIds: ReadonlySet<string>;
    threadId?: string;
  }): Promise<void> {
    const { host, baseConfig, strings, sessionId, prompt, images, selectedIds, threadId } = params;
    const session = this.sessions.find((s) => s.record.sessionId === sessionId);
    if (!session || session.busy) return;

    const cfg = this.resolveSessionConfig(baseConfig, session);
    const isAcp = cfg.provider === "acp";
    const ready = isAcp ? Boolean(cfg.acpCommand?.trim()) : cfg.modelsCache.length > 0 && Boolean(cfg.model);
    if (!ready) {
      host.notify(strings.noModelSelected);
      return;
    }

    const doc = host.docRef.current;
    const page = getActivePage(doc);
    const selList = [...selectedIds];
    const directScope: AgentScope | undefined =
      selList.length === 1 ? { kind: "subtree", pageId: page.id, elementId: selList[0] } : undefined;
    const workerId = `w_${sessionId}_${Date.now().toString(36)}`;

    if (directScope) {
      const conflict = this.leaseManager.acquire(
        workerId,
        sessionId,
        session.record.title || strings.title,
        directScope,
        doc
      );
      if (!conflict.ok) {
        const owner = this.sessions.find((s) => s.record.sessionId === conflict.conflict.sessionId);
        host.notify(strings.busyInSession(owner?.record.title || conflict.conflict.label));
        return;
      }
    }

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      role: "user",
      content: prompt,
      createdAt: Date.now(),
      selectedIds: selList,
      ...(images && images.length > 0 ? { imageCount: images.length } : {})
    };
    const assistantId = `a_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const baseHistory = [...session.record.messages, userMsg];
    const nextTitle = session.record.title || deriveSessionTitle(baseHistory, "");
    const transcriptForRun = session.record.transcript;

    session.record = {
      ...session.record,
      title: nextTitle,
      messages: baseHistory,
      updatedAt: Date.now()
    };
    session.busy = true;
    session.unreadDone = false;
    session.activeSubAgents = [];
    session.activeTurn = { id: assistantId, startedAt: Date.now(), content: "", timeline: [], traces: [] };

    const meta = this.intern(sessionId);
    meta.abortedLabel = strings.aborted;
    this.acpBg.resetForNewTurn(sessionId);
    if (isAcp) this.acpBg.ensureAcpSubscription(sessionId);
    const mySeq = ++meta.turnSeq;
    const controller = new AbortController();
    meta.abort = controller;
    if (!session.record.titleAutoGenerated && session.record.messages.length === 1) {
      this.maybeGenerateAiTitle(sessionId, cfg, baseConfig, prompt);
    }

    this.presence.setDirect(
      sessionId,
      buildInitialDirectPresence({
        workerId,
        sessionId,
        doc,
        selectedId: selList[0],
        fallbackLabel: nextTitle || strings.title,
        colorIndex: session.colorIndex
      }),
      this.hostRef
    );
    this.emit();

    const scheduleStream = createStreamScheduler(meta, session, mySeq, assistantId, () => this.emit());

    let completedSubAgents: SubAgentRunSummary[] = [];
    const allowSubAgents = !isAcp && session.record.allowSubAgents !== false && Boolean(this.subAgentExecutor);
    const tools = buildAgentTools({ allowSubAgents });

    try {
      const common = {
        host,
        config: cfg,
        strings,
        fileId: this.fileId,
        transcript: transcriptForRun,
        userPrompt: prompt,
        selectedIds: new Set(selList),
        images,
        signal: controller.signal,
        onUpdate: scheduleStream
      };

      const result = isAcp
        ? await runAcpTurn({
            ...common,
            sessionKey: sessionId,
            allowSubAgents: session.record.allowSubAgents !== false,
            baseColorIndex: session.colorIndex,
            onSubAgentsChange: (items) => {
              if (mySeq !== meta.turnSeq) return;
              completedSubAgents = items;
              session.activeSubAgents = items;
              this.presence.setSub(sessionId, buildSubAgentPresences(host.docRef.current, sessionId, items), this.hostRef);
              this.emit();
            },
            onTitleUpdate: (title) => this.applyAiSessionTitle(sessionId, title),
            onPermissionRequest: (req) => {
              if (mySeq !== meta.turnSeq) return;
              session.pendingPermission = req;
              this.presence.setDirectStatus(sessionId, req ? "waiting" : "running", this.hostRef);
              this.emit();
            }
          })
        : await runAgentTurn({
            ...common,
            runId: workerId,
            tools,
            extraToolHandler:
              allowSubAgents && this.subAgentExecutor
                ? (name, args, execCtx) => {
                    if (name !== "spawn_subagents") return null;
                    if (directScope) this.leaseManager.release(workerId);
                    this.presence.setDirect(sessionId, null, this.hostRef);
                    return this.subAgentExecutor!({
                      host,
                      config: cfg,
                      strings,
                      fileId: this.fileId,
                      sessionId,
                      baseColorIndex: session.colorIndex,
                      leaseManager: this.leaseManager,
                      args,
                      execCtx,
                      parentTranscript: transcriptForRun,
                      signal: controller.signal,
                      onSubAgentsChange: (items) => {
                        completedSubAgents = items;
                        session.activeSubAgents = items;
                        this.emit();
                      },
                      onRegisterReceipt: (rec) => this.registerReceipt(rec),
                      onPresenceChange: (presences) => this.presence.setSub(sessionId, presences, this.hostRef)
                    });
                  }
                : undefined,
            onDocChange: (nextDoc, touched) => {
              this.presence.updateDirectForTouched(sessionId, nextDoc, touched, this.hostRef);
            }
          });

      const wasStoppedManually = meta.stoppedAssistantIds.delete(assistantId);
      const isCurrentTurn = mySeq === meta.turnSeq;
      if (!isCurrentTurn && !wasStoppedManually) return;
      if (isCurrentTurn && meta.flushTimer !== null) {
        clearTimeout(meta.flushTimer);
        meta.flushTimer = null;
      }
      if (isCurrentTurn) meta.pendingStream = null;
      void saveRunLog(result.runLog);
      postDevRunLog(result.runLog);

      const bgRunning = Boolean(result.backgroundSubAgentsRunning && !result.aborted && !result.error);
      if (result.scopedReceipt && !bgRunning) this.registerReceipt(result.scopedReceipt);

      const { mergedSubs } = applyTurnCompletionToSession({
        session,
        assistantId,
        result,
        completedSubAgents,
        isCurrentTurn,
        isActiveSession: this.activeSessionId === sessionId,
        bgRunning,
        strings,
        host,
        threadId
      });
      if (bgRunning) {
        this.acpBg.startBackgroundSubAgents(sessionId, assistantId, mergedSubs, result.scopedReceipt ?? null);
      }
      if (!session.record.titleAutoGenerated && !result.error) {
        this.maybeGenerateAiTitle(sessionId, cfg, baseConfig, prompt, result.assistantText);
      }
    } catch (err) {
      const wasStoppedManually = meta.stoppedAssistantIds.delete(assistantId);
      if (mySeq !== meta.turnSeq && !wasStoppedManually) return;
      if (wasStoppedManually) return;
      applyTurnFailureToSession({ session, assistantId, transcriptForRun, prompt, images, err });
    } finally {
      this.leaseManager.release(workerId);
      this.presence.clearSession(sessionId, this.hostRef, this.acpBg.hasActiveBackground(sessionId));
      if (mySeq === meta.turnSeq) {
        session.busy = false;
        session.activeTurn = null;
        session.pendingPermission = null;
        const nextQ = session.queued;
        if (nextQ) {
          session.queued = null;
          setTimeout(() => {
            void this.sendTurn({
              host,
              baseConfig,
              strings,
              sessionId,
              prompt: nextQ.prompt,
              images: nextQ.images,
              selectedIds: nextQ.selectedIds
            });
          }, 0);
        }
      }
      this.emit();
    }
  }
}

const fileRuntimes = new Map<string, AgentRuntimeManager>();

export function getAgentRuntime(fileId: string): AgentRuntimeManager {
  let rt = fileRuntimes.get(fileId);
  if (!rt) {
    rt = new AgentRuntimeManager();
    fileRuntimes.set(fileId, rt);
  }
  return rt;
}
