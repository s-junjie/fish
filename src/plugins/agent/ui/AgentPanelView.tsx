import type { FishCommentsDocument } from "../../../core/comments/types";
import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { getFileId, useRef, useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import { diffDocuments, type DocumentDiffResult } from "../../_shared/agent-core/diff";
import {
  closeActiveAcpSession,
  respondAcpPermission,
  runAcpTurn,
  type AcpPermissionRequest
} from "../engine/acp-runner";
import { runAgentTurn, type LiveStatus } from "../engine/agent-loop";
import { postDevRunLog } from "../engine/run-log";
import { appendTranscriptMessages, createEmptyTranscript, type TranscriptState } from "../engine/transcript";
import { getStrings } from "../i18n";
import {
  defaultByokConfig,
  getVaultStatus,
  listProfiles,
  loadByokConfig,
  loadThreadSession,
  lockApiVault,
  saveByokConfig,
  saveRunLog,
  saveThreadSession,
  selectActiveProfile,
  updateActiveProfile,
  type ByokConfig,
  type ChatMessage,
  type ToolTraceStep,
  type TurnTimelineItem,
  type TurnUsage,
  type VaultStatus
} from "../storage";
import {
  formatContextWindowLabel,
  resolveEffectiveContextWindow,
  resolveModelContextWindow
} from "../transport/models";
import { AcpPermissionBar } from "./AcpPermissionBar";
import { AgentHeader } from "./AgentHeader";
import { ByokSettingsDrawer } from "./ByokSettingsDrawer";
import type { LastTurnDiff } from "./DiffBar";
import { formatTokenCount, MessageStream, type ActiveTurn } from "./MessageStream";
import { PromptComposer } from "./PromptComposer";
import { VaultUnlockBar } from "./VaultUnlockBar";

interface QueuedTurn {
  prompt: string;
  images?: string[];
  selectedIds: Set<string>;
}

interface PendingUpdate {
  turnSeq: number;
  assistantId: string;
  content: string;
  thinking?: string;
  timeline: TurnTimelineItem[];
  traces: ToolTraceStep[];
  usage: TurnUsage;
  live?: LiveStatus;
}

export function AgentPanelView({ context }: { context: PluginHostContext }) {
  const { Button } = context.ui;
  const strings = getStrings(context.locale);
  const fileId = getFileId();

  const [config, setConfig] = useState<ByokConfig>(defaultByokConfig);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeTurn, setActiveTurn] = useState<ActiveTurn | null>(null);
  const [queued, setQueued] = useState<QueuedTurn | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detachedSelection, setDetachedSelection] = useState(false);
  const [vault, setVault] = useState<VaultStatus>({ mode: "device", locked: false, cryptoAvailable: true });
  const [lastDiff, setLastDiff] = useState<LastTurnDiff | null>(null);
  const [draftPrefill, setDraftPrefill] = useState<{ id: number; text: string; images?: string[] } | null>(null);
  const [pendingPermission, setPendingPermission] = useState<AcpPermissionRequest | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef(false);
  const lastSelKeyRef = useRef("");
  const lastHandoffIdRef = useRef<number | null>(null);
  const turnSeqRef = useRef(0);
  const runChainRef = useRef<Promise<void> | null>(null);
  const transcriptRef = useRef<TranscriptState>(createEmptyTranscript());
  const messagesRef = useRef<ChatMessage[]>([]);
  const configRef = useRef<ByokConfig>(config);
  const vaultRef = useRef<VaultStatus>(vault);
  const pendingRef = useRef<PendingUpdate | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queuedRef = useRef<QueuedTurn | null>(null);
  const startingRef = useRef(false);

  configRef.current = config;
  vaultRef.current = vault;
  messagesRef.current = messages;
  queuedRef.current = queued;

  const selIds = context.selectedIds ?? new Set<string>();
  const selKey = [...selIds].join(",");
  if (selKey !== lastSelKeyRef.current) {
    lastSelKeyRef.current = selKey;
    if (detachedSelection && selIds.size > 0) setDetachedSelection(false);
  }
  const activeSelection = detachedSelection ? new Set<string>() : selIds;

  const cancelPendingFlush = () => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    pendingRef.current = null;
  };

  const scheduleStreamUpdate = (turnSeq: number, assistantId: string, partial: {
    text: string;
    thinking?: string;
    timeline: TurnTimelineItem[];
    traces: ToolTraceStep[];
    usage: TurnUsage;
    live?: LiveStatus;
  }) => {
    pendingRef.current = {
      turnSeq,
      assistantId,
      content: partial.text,
      thinking: partial.thinking,
      timeline: partial.timeline,
      traces: partial.traces,
      usage: partial.usage,
      live: partial.live
    };
    if (flushTimerRef.current !== null) return;
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (!pending || pending.turnSeq !== turnSeqRef.current) return;
      setActiveTurn((prev) =>
        prev && prev.id === pending.assistantId
          ? {
              ...prev,
              content: pending.content,
              ...(pending.thinking ? { thinking: pending.thinking } : {}),
              timeline: pending.timeline,
              traces: pending.traces,
              usage: pending.usage,
              live: pending.live
            }
          : prev
      );
    }, 32);
  };

  const hydrateHost = useRefEffect<HTMLDivElement>(() => {
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      void loadByokConfig().then((cfg) => {
        configRef.current = cfg;
        setConfig(cfg);
        const ready = cfg.provider === "acp" ? Boolean(cfg.acpCommand?.trim()) : cfg.modelsCache.length > 0;
        if (!ready) setDrawerOpen(true);
      });
      void getVaultStatus().then(setVault);
      void loadThreadSession(fileId).then(({ messages: msgs, transcript }) => {
        transcriptRef.current = transcript;
        if (msgs.length > 0) {
          messagesRef.current = msgs;
          setMessages(msgs);
        }
      });
    }
    return () => {
      cancelPendingFlush();
      abortRef.current?.abort();
      closeActiveAcpSession(fileId);
      context.setPreviewDoc?.(null);
    };
  });

  const updateConfig = (next: ByokConfig) => {
    configRef.current = next;
    setConfig(next);
    void saveByokConfig(next);
  };

  const refreshByok = async () => {
    const [cfg, status] = await Promise.all([loadByokConfig(), getVaultStatus()]);
    configRef.current = cfg;
    setConfig(cfg);
    setVault(status);
  };

  const activeProfileKeyStored = () => {
    const current = configRef.current;
    const profiles = listProfiles(current);
    const active =
      profiles.find((p) => p.profileId === current.activeProfileId && p.apiKeyStored) ??
      profiles.find((p) => p.profileId === current.activeProfileId) ??
      profiles.find((p) => p.apiKeyStored);
    return Boolean(active?.apiKeyStored);
  };

  const vaultLocksActiveProfile = () => {
    if (configRef.current.provider === "acp") return false;
    const status = vaultRef.current;
    if (status.mode !== "passphrase" || !status.locked) return false;
    return !configRef.current.apiKey.trim() && activeProfileKeyStored();
  };

  const vaultAutoLockHost = useRefEffect<HTMLDivElement>(() => {
    if (vault.mode !== "passphrase" || vault.locked) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        lockApiVault();
        void refreshByok();
      }, 30 * 60 * 1000);
    };
    const events = ["pointerdown", "keydown", "input"] as const;
    for (const ev of events) window.addEventListener(ev, arm, true);
    arm();
    return () => {
      if (timer !== null) clearTimeout(timer);
      for (const ev of events) window.removeEventListener(ev, arm, true);
    };
  }, [vault.mode, vault.locked]);

  const handleContextWindowChange = (raw: string) => {
    const parsed = raw ? Number(raw) : undefined;
    updateConfig(
      updateActiveProfile(
        configRef.current,
        parsed && parsed > 0 ? { contextWindowOverride: parsed } : { contextWindowOverride: undefined }
      )
    );
  };

  const handleResetChat = () => {
    turnSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    closeActiveAcpSession(fileId);
    setPendingPermission(null);
    cancelPendingFlush();
    context.setPreviewDoc?.(null);
    setLastDiff(null);
    setActiveTurn(null);
    setQueued(null);
    setUsageOpen(false);
    queuedRef.current = null;
    messagesRef.current = [];
    transcriptRef.current = createEmptyTranscript();
    setMessages([]);
    setBusy(false);
    void saveThreadSession(fileId, { messages: [], transcript: transcriptRef.current });
  };

  const executeTurn = async (opts: {
    prompt: string;
    images?: string[];
    selectedIds: ReadonlySet<string>;
    threadId?: string;
  }): Promise<void> => {
    if (runChainRef.current) await runChainRef.current.catch(() => {});
    if (startingRef.current) return;
    startingRef.current = true;
    const cfg = configRef.current;
    const isAcp = cfg.provider === "acp";
    const ready = isAcp ? Boolean(cfg.acpCommand?.trim()) : cfg.modelsCache.length > 0 && Boolean(cfg.model);
    if (!ready) {
      startingRef.current = false;
      context.notify(strings.noModelSelected);
      setDrawerOpen(true);
      return;
    }
    if (vaultLocksActiveProfile()) {
      startingRef.current = false;
      context.notify(strings.vaultLockedRun);
      return;
    }

    context.setPreviewDoc?.(null);
    const priorMessages = messagesRef.current;
    const transcriptForRun = transcriptRef.current;
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: opts.prompt,
      createdAt: Date.now(),
      selectedIds: [...opts.selectedIds],
      ...(opts.images && opts.images.length > 0 ? { imageCount: opts.images.length } : {})
    };
    const assistantId = `a_${Date.now()}`;
    const baseHistory: ChatMessage[] = [...priorMessages, userMsg];
    messagesRef.current = baseHistory;
    setMessages(baseHistory);
    setActiveTurn({ id: assistantId, startedAt: Date.now(), content: "", timeline: [], traces: [] });
    setBusy(true);

    const mySeq = ++turnSeqRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const selectedForRun = new Set(userMsg.selectedIds ?? []);

    const run = (async () => {
      try {
        const commonTurnParams = {
          host: context,
          config: cfg,
          strings,
          fileId,
          transcript: transcriptForRun,
          userPrompt: userMsg.content,
          selectedIds: selectedForRun,
          images: opts.images,
          signal: controller.signal,
          onUpdate: (partial: {
            text: string;
            thinking?: string;
            timeline: TurnTimelineItem[];
            traces: ToolTraceStep[];
            usage: TurnUsage;
            live?: LiveStatus;
          }) => {
            if (mySeq !== turnSeqRef.current) return;
            scheduleStreamUpdate(mySeq, assistantId, partial);
          }
        };
        const result = isAcp
          ? await runAcpTurn({
              ...commonTurnParams,
              onPermissionRequest: (req) => {
                if (mySeq !== turnSeqRef.current) return;
                setPendingPermission(req);
              }
            })
          : await runAgentTurn(commonTurnParams);
        if (mySeq !== turnSeqRef.current) return;
        cancelPendingFlush();
        void saveRunLog(result.runLog);
        postDevRunLog(result.runLog);
        const finalAssistant: ChatMessage = {
          id: assistantId,
          role: "assistant",
          content: result.assistantText,
          ...(result.thinking ? { thinking: result.thinking } : {}),
          ...(result.timeline.length > 0 ? { timeline: result.timeline } : {}),
          durationMs: result.runLog.durationMs,
          runLogId: result.runLog.id,
          createdAt: Date.now(),
          traces: result.traces,
          usage: result.usage,
          ...(result.turnSummary ? { turnSummary: result.turnSummary } : {}),
          ...(result.receipt ? { receipt: result.receipt } : {}),
          ...(result.pausedAtLimit ? { pausedAtLimit: true } : {}),
          ...(result.error ? { error: result.error } : {})
        };
        const finalHistory = [...baseHistory, finalAssistant];
        messagesRef.current = finalHistory;
        setMessages(finalHistory);
        setActiveTurn(null);
        transcriptRef.current = result.transcript;
        void saveThreadSession(fileId, { messages: finalHistory, transcript: result.transcript });
        let beforeComments = result.beforeComments;
        let afterComments = result.afterComments;
        if (opts.threadId && !result.error && !result.aborted && context.comments) {
          if (!beforeComments) beforeComments = context.comments.getDocument();
          if (result.mutated) {
            context.comments.resolve(opts.threadId, result.assistantText, true);
          } else {
            context.comments.reply(opts.threadId, result.assistantText, true);
          }
          afterComments = context.comments.getDocument();
        }
        if (result.mutated && result.diff) {
          setLastDiff({
            id: Date.now(),
            messageId: assistantId,
            beforeDoc: result.beforeDoc,
            afterDoc: result.afterDoc,
            diff: result.diff
          });
        } else if (beforeComments && afterComments) {
          setLastDiff({
            id: Date.now(),
            messageId: assistantId,
            beforeDoc: result.beforeDoc,
            afterDoc: result.afterDoc,
            diff: diffDocuments(result.beforeDoc, result.afterDoc)
          });
        }
      } catch (err) {
        if (mySeq !== turnSeqRef.current) return;
        cancelPendingFlush();
        const finalAssistant: ChatMessage = {
          id: assistantId,
          role: "assistant",
          content: "",
          createdAt: Date.now(),
          error: err instanceof Error ? err.message : String(err)
        };
        const finalHistory = [...baseHistory, finalAssistant];
        messagesRef.current = finalHistory;
        setMessages(finalHistory);
        setActiveTurn(null);
        const fallbackTranscript = appendTranscriptMessages(
          transcriptForRun,
          [
            {
              message: {
                role: "user",
                content: opts.prompt,
                ...(opts.images && opts.images.length > 0 ? { images: opts.images } : {})
              },
              source: "user"
            }
          ],
          { contextKey: transcriptForRun.contextKey }
        );
        transcriptRef.current = fallbackTranscript;
        void saveThreadSession(fileId, { messages: finalHistory, transcript: fallbackTranscript });
      } finally {
        startingRef.current = false;
        if (mySeq === turnSeqRef.current) {
          setBusy(false);
          setActiveTurn(null);
          setPendingPermission(null);
          const next = queuedRef.current;
          if (next) {
            queuedRef.current = null;
            setQueued(null);
            setTimeout(() => {
              void executeTurn({
                prompt: next.prompt,
                images: next.images,
                selectedIds: next.selectedIds
              });
            }, 0);
          }
        }
      }
    })();
    runChainRef.current = run;
    await run;
  };

  const mergeTurnSelectedIds = (extraSelectedIds?: string[], excludedIds?: string[]) => {
    const excluded = new Set(excludedIds ?? []);
    const merged = new Set<string>();
    for (const id of activeSelection) {
      if (!excluded.has(id)) merged.add(id);
    }
    for (const id of extraSelectedIds ?? []) {
      merged.add(id);
    }
    return merged;
  };

  const handleSend = (
    prompt: string,
    images?: string[],
    extraSelectedIds?: string[],
    excludedIds?: string[]
  ): boolean => {
    if (vaultLocksActiveProfile()) {
      context.notify(strings.vaultLockedRun);
      return false;
    }
    void executeTurn({
      prompt,
      images,
      selectedIds: mergeTurnSelectedIds(extraSelectedIds, excludedIds)
    });
    return true;
  };

  const handleQueue = (
    prompt: string,
    images?: string[],
    extraSelectedIds?: string[],
    excludedIds?: string[]
  ) => {
    const entry: QueuedTurn = {
      prompt,
      images,
      selectedIds: mergeTurnSelectedIds(extraSelectedIds, excludedIds)
    };
    queuedRef.current = entry;
    setQueued(entry);
  };

  const handleEditQueued = () => {
    const cur = queuedRef.current;
    if (!cur) return;
    queuedRef.current = null;
    setQueued(null);
    setDraftPrefill({ id: Date.now(), text: cur.prompt, images: cur.images });
  };

  const handleSendQueuedNow = () => {
    const cur = queuedRef.current;
    if (!cur) return;
    if (vaultLocksActiveProfile()) {
      context.notify(strings.vaultLockedRun);
      return;
    }
    if (busy) {
      abortRef.current?.abort();
      return;
    }
    queuedRef.current = null;
    setQueued(null);
    void executeTurn({
      prompt: cur.prompt,
      images: cur.images,
      selectedIds: cur.selectedIds
    });
  };

  const handleDiscardQueued = () => {
    queuedRef.current = null;
    setQueued(null);
  };

  const handleRetryLast = () => {
    const msgs = messagesRef.current;
    const last = msgs[msgs.length - 1];
    if (!last || last.role !== "assistant" || !last.error) return;
    let idx = msgs.length - 2;
    while (idx >= 0 && msgs[idx].role !== "user") idx -= 1;
    const userMsg = idx >= 0 ? msgs[idx] : undefined;
    void executeTurn({
      prompt: strings.continuePrompt,
      selectedIds: new Set(userMsg?.selectedIds ?? [])
    });
  };

  const isActiveAcp = config.provider === "acp";
  const hasModel = isActiveAcp
    ? Boolean(config.acpCommand?.trim())
    : config.modelsCache.length > 0 && Boolean(config.model);
  const visionCapable = isActiveAcp
    ? true
    : config.modelsCache.find((m) => m.id === config.model)?.vision !== false;
  const usageSources: TurnUsage[] = [
    ...messages.map((m) => m.usage).filter((u): u is TurnUsage => Boolean(u)),
    ...(activeTurn?.usage ? [activeTurn.usage] : [])
  ];
  const sessionUsage = usageSources.reduce<{
    calls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    cachedTokens: number;
  }>(
    (acc, usage) => {
      acc.calls += usage.calls;
      acc.inputTokens += usage.inputTokens;
      acc.outputTokens += usage.outputTokens;
      acc.totalTokens += usage.totalTokens;
      acc.cachedTokens += usage.cachedTokens ?? 0;
      return acc;
    },
    { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedTokens: 0 }
  );
  const cachePct =
    sessionUsage.inputTokens > 0
      ? Math.min(100, Math.round((sessionUsage.cachedTokens / sessionUsage.inputTokens) * 100))
      : 0;
  let latestContextTokens = activeTurn?.usage?.lastInputTokens ?? 0;
  if (latestContextTokens <= 0) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const ctx = messages[i]?.usage?.lastInputTokens;
      if (ctx && ctx > 0) {
        latestContextTokens = ctx;
        break;
      }
    }
  }
  let latestContextLimit = activeTurn?.usage?.contextLimit ?? 0;
  if (latestContextLimit <= 0) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const lim = messages[i]?.usage?.contextLimit;
      if (lim && lim > 0) {
        latestContextLimit = lim;
        break;
      }
    }
  }
  const showUsage = sessionUsage.totalTokens > 0 || latestContextTokens > 0;
  const contextWindowLimit = config.contextWindowOverride
    ? config.contextWindowOverride
    : latestContextLimit > 0
      ? latestContextLimit
      : resolveEffectiveContextWindow(config);
  const autoContextWindowLabel = formatContextWindowLabel(resolveModelContextWindow(config));
  const contextPct =
    contextWindowLimit > 0 ? Math.min(100, Math.round((latestContextTokens / contextWindowLimit) * 100)) : 0;
  const contextUsageTitle = `${strings.usageContextLabel} · ${strings.usageContextValue(
    formatTokenCount(latestContextTokens),
    formatContextWindowLabel(contextWindowLimit),
    contextPct
  )}`;

  const headerBridgeRef = useRef({
    onNewChat: handleResetChat,
    onOpenSettings: () => setDrawerOpen((v) => !v)
  });
  headerBridgeRef.current = {
    onNewChat: handleResetChat,
    onOpenSettings: () => setDrawerOpen((v) => !v)
  };

  const headerControlsHost = useRefEffect<HTMLDivElement>(() => {
    context.setHeaderControls?.({
      onNewChat: drawerOpen ? undefined : () => headerBridgeRef.current.onNewChat(),
      onOpenSettings: () => headerBridgeRef.current.onOpenSettings(),
      settingsOpen: drawerOpen
    });
    return () => {
      context.setHeaderControls?.(null);
    };
  }, [context.setHeaderControls, drawerOpen]);

  const handoffHost = useRefEffect<HTMLDivElement>(() => {
    const pending = context.handoff;
    if (!pending || pending.id === lastHandoffIdRef.current) return;
    const isAutoSend = pending.autoSend !== false;
    if (isAutoSend && (!hasModel || busy)) return;
    lastHandoffIdRef.current = pending.id;
    context.consumeHandoff?.(pending.id);
    const promptText = pending.prompt ?? pending.text ?? "";
    if (!promptText) return;
    const targetIds = new Set(pending.targetIds ?? []);
    if (targetIds.size > 0) context.select(targetIds);
    queueMicrotask(() => {
      if (isAutoSend) {
        void executeTurn({
          prompt: promptText,
          selectedIds: targetIds.size > 0 ? targetIds : activeSelection,
          threadId: pending.threadId
        });
      } else {
        setDraftPrefill({ id: pending.id, text: promptText });
      }
    });
  }, [context.handoff?.id, hasModel, busy]);

  return (
    <div ref={hydrateHost} className="flex-1 min-h-0 flex flex-col bg-panel font-sans overflow-hidden">
      <div ref={headerControlsHost} className="hidden" aria-hidden="true" />
      <div ref={vaultAutoLockHost} className="hidden" aria-hidden="true" />

      {drawerOpen ? (
        <ByokSettingsDrawer
          context={context}
          strings={strings}
          config={config}
          vault={vault}
          onChangeConfig={updateConfig}
          onRefreshVault={refreshByok}
          onClose={() => setDrawerOpen(false)}
        />
      ) : (
        <div ref={handoffHost} className="flex-1 min-h-0 flex flex-col">
          <MessageStream
            context={context}
            strings={strings}
            messages={messages}
            active={activeTurn}
            busy={busy}
            hasModel={hasModel}
            lastDiff={lastDiff}
            onContinue={() => handleSend(strings.continuePrompt)}
            onRetry={handleRetryLast}
            onOpenSettings={() => setDrawerOpen(true)}
          />
          {pendingPermission && (
            <AcpPermissionBar
              context={context}
              strings={strings}
              request={pendingPermission}
              onSelect={(optionId) => {
                const req = pendingPermission;
                setPendingPermission(null);
                respondAcpPermission(req.sessionId, req.requestId, optionId);
              }}
            />
          )}
          {!isActiveAcp && vault.mode === "passphrase" && vault.locked && (
            <VaultUnlockBar context={context} strings={strings} onUnlocked={refreshByok} />
          )}
          {(showUsage || (hasModel && usageOpen)) && (
            <div className="px-3 pt-2 bg-panel flex flex-col gap-1.5 shrink-0 select-none">
              <AgentHeader
                open={usageOpen}
                calls={sessionUsage.calls}
                inputFormatted={formatTokenCount(sessionUsage.inputTokens)}
                cachedFormatted={formatTokenCount(sessionUsage.cachedTokens)}
                cachePct={cachePct}
                outputFormatted={formatTokenCount(sessionUsage.outputTokens)}
                contextUsedFormatted={formatTokenCount(latestContextTokens)}
                contextLimitFormatted={formatContextWindowLabel(contextWindowLimit)}
                contextPct={contextPct}
                contextWindowOverride={config.contextWindowOverride}
                contextWindowAutoLabel={autoContextWindowLabel}
                strings={strings}
                onContextWindowChange={handleContextWindowChange}
                onClose={() => setUsageOpen(false)}
              />
            </div>
          )}
          <PromptComposer
            context={context}
            strings={strings}
            config={config}
            busy={busy}
            hasModel={hasModel}
            visionCapable={visionCapable}
            selectionActive={activeSelection.size > 0}
            queuedText={queued?.prompt}
            draftPrefill={draftPrefill}
            contextPct={contextPct}
            contextUsageTitle={contextUsageTitle}
            contextOpen={usageOpen}
            onToggleContext={() => setUsageOpen((v) => !v)}
            onModelChange={(model, profileId) =>
              updateConfig(
                profileId && profileId !== config.activeProfileId
                  ? selectActiveProfile(config, profileId, model)
                  : updateActiveProfile(config, { model })
              )
            }
            onAttachSelection={() => setDetachedSelection(false)}
            onDetachSelection={() => setDetachedSelection(true)}
            onSend={(text, imgs, extraIds, excludedIds) => handleSend(text, imgs, extraIds, excludedIds)}
            onQueue={(text, imgs, extraIds, excludedIds) => handleQueue(text, imgs, extraIds, excludedIds)}
            onEditQueued={handleEditQueued}
            onSendQueuedNow={handleSendQueuedNow}
            onDiscardQueued={handleDiscardQueued}
            onStop={() => abortRef.current?.abort()}
          />
        </div>
      )}
    </div>
  );
}
