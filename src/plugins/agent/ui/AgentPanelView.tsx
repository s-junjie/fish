import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { getFileId, useRef, useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import { getStrings } from "../i18n";
import { executeSpawnSubagents } from "../engine/subagent-runner";
import { getAgentRuntime } from "../runtime/agent-runtime";
import {
  defaultByokConfig,
  getVaultStatus,
  listProfiles,
  loadByokConfig,
  lockApiVault,
  saveByokConfig,
  selectActiveProfile,
  updateActiveProfile,
  type ByokConfig,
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
import { formatTokenCount, MessageStream } from "./MessageStream";
import { PromptComposer } from "./PromptComposer";
import { SessionSidebar } from "./SessionSidebar";
import type { SubAgentReceiptControls } from "./SubAgentGroupCard";
import { VaultUnlockBar } from "./VaultUnlockBar";

export function AgentPanelView({ context }: { context: PluginHostContext }) {
  const strings = getStrings(context.locale);
  const fileId = getFileId();
  const runtime = getAgentRuntime(fileId);
  runtime.setHost(context);
  runtime.setSubAgentExecutor(executeSpawnSubagents);

  const [config, setConfig] = useState<ByokConfig>(defaultByokConfig);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [detachedSelection, setDetachedSelection] = useState(false);
  const [vault, setVault] = useState<VaultStatus>({ mode: "device", locked: false, cryptoAvailable: true });
  const [draftPrefill, setDraftPrefill] = useState<{ id: number; text: string; images?: string[] } | null>(null);
  const [rev, setRev] = useState(0);
  void rev;

  const hydratedRef = useRef(false);
  const lastSelKeyRef = useRef("");
  const lastHandoffIdRef = useRef<number | null>(null);
  const configRef = useRef<ByokConfig>(config);
  const vaultRef = useRef<VaultStatus>(vault);
  configRef.current = config;
  vaultRef.current = vault;

  const selIds = context.selectedIds ?? new Set<string>();
  const selKey = [...selIds].join(",");
  if (selKey !== lastSelKeyRef.current) {
    lastSelKeyRef.current = selKey;
    if (detachedSelection && selIds.size > 0) setDetachedSelection(false);
  }
  const activeSelection = detachedSelection ? new Set<string>() : selIds;

  const snap = runtime.getSnapshot();
  const session = snap.activeSession;
  const sessionId = snap.activeSessionId;
  const sessionConfig = runtime.resolveSessionConfig(config, session);
  const messages = session.record.messages;
  const activeTurn = session.activeTurn;
  const busy = session.busy;

  const runtimeSubHost = useRefEffect<HTMLDivElement>(() => {
    const offRuntime = runtime.subscribe(() => setRev((n) => n + 1));
    const offPresence = context.onSelectAgentPresence?.((targetSessionId, workerId) => {
      runtime.selectSession(targetSessionId, workerId);
    });
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      void loadByokConfig().then((cfg) => {
        configRef.current = cfg;
        setConfig(cfg);
        const ready = cfg.provider === "acp" ? Boolean(cfg.acpCommand?.trim()) : cfg.modelsCache.length > 0;
        if (!ready) setDrawerOpen(true);
        void runtime.hydrate(fileId, cfg);
      });
      void getVaultStatus().then(setVault);
    }
    return () => {
      offRuntime();
      offPresence?.();
    };
  }, [fileId]);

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
    const current = sessionConfig;
    const profiles = listProfiles(current);
    const active =
      profiles.find((p) => p.profileId === current.activeProfileId && p.apiKeyStored) ??
      profiles.find((p) => p.profileId === current.activeProfileId) ??
      profiles.find((p) => p.apiKeyStored);
    return Boolean(active?.apiKeyStored);
  };

  const vaultLocksActiveProfile = () => {
    if (sessionConfig.provider === "acp") return false;
    const status = vaultRef.current;
    if (status.mode !== "passphrase" || !status.locked) return false;
    return !sessionConfig.apiKey.trim() && activeProfileKeyStored();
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

  const mergeSelectedIds = (extraSelectedIds?: string[], excludedIds?: string[]) => {
    const excluded = new Set(excludedIds ?? []);
    const merged = new Set<string>();
    for (const id of activeSelection) {
      if (!excluded.has(id)) merged.add(id);
    }
    for (const id of extraSelectedIds ?? []) merged.add(id);
    return merged;
  };

  const startTurn = (targetSessionId: string, prompt: string, images?: string[], sel?: ReadonlySet<string>, threadId?: string) => {
    if (vaultLocksActiveProfile()) {
      context.notify(strings.vaultLockedRun);
      return false;
    }
    const cfg = configRef.current;
    const target = runtime.getSnapshot().sessions.find((s) => s.record.sessionId === targetSessionId);
    const resolved = target ? runtime.resolveSessionConfig(cfg, target) : cfg;
    const isAcp = resolved.provider === "acp";
    const ready = isAcp ? Boolean(resolved.acpCommand?.trim()) : resolved.modelsCache.length > 0 && Boolean(resolved.model);
    if (!ready) {
      context.notify(strings.noModelSelected);
      setDrawerOpen(true);
      return false;
    }
    void runtime.sendTurn({
      host: context,
      baseConfig: cfg,
      strings,
      sessionId: targetSessionId,
      prompt,
      images,
      selectedIds: sel ?? activeSelection,
      threadId
    });
    return true;
  };

  const handleSend = (prompt: string, images?: string[], extraIds?: string[], excludedIds?: string[]) =>
    startTurn(sessionId, prompt, images, mergeSelectedIds(extraIds, excludedIds));

  const handleQueue = (prompt: string, images?: string[], extraIds?: string[], excludedIds?: string[]) => {
    runtime.queueTurn(sessionId, {
      prompt,
      images,
      selectedIds: mergeSelectedIds(extraIds, excludedIds)
    });
  };

  const handleEditQueued = () => {
    const cur = runtime.popQueue(sessionId);
    if (cur) setDraftPrefill({ id: Date.now(), text: cur.prompt, images: cur.images });
  };

  const handleSendQueuedNow = () => {
    if (busy) {
      runtime.stopSession(sessionId);
      return;
    }
    const cur = runtime.popQueue(sessionId);
    if (cur) startTurn(sessionId, cur.prompt, cur.images, cur.selectedIds);
  };

  const handleRetryLast = () => {
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant" || !last.error) return;
    let idx = messages.length - 2;
    while (idx >= 0 && messages[idx].role !== "user") idx -= 1;
    const userMsg = idx >= 0 ? messages[idx] : undefined;
    startTurn(sessionId, strings.continuePrompt, undefined, new Set(userMsg?.selectedIds ?? []));
  };

  const isActiveAcp = sessionConfig.provider === "acp";
  const hasModel = isActiveAcp
    ? Boolean(sessionConfig.acpCommand?.trim())
    : sessionConfig.modelsCache.length > 0 && Boolean(sessionConfig.model);
  const visionCapable = isActiveAcp
    ? true
    : sessionConfig.modelsCache.find((m) => m.id === sessionConfig.model)?.vision !== false;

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
    (acc, u) => {
      acc.calls += u.calls;
      acc.inputTokens += u.inputTokens;
      acc.outputTokens += u.outputTokens;
      acc.totalTokens += u.totalTokens;
      acc.cachedTokens += u.cachedTokens ?? 0;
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
  const contextWindowLimit = sessionConfig.contextWindowOverride
    ? sessionConfig.contextWindowOverride
    : latestContextLimit > 0
      ? latestContextLimit
      : resolveEffectiveContextWindow(sessionConfig);
  const autoContextWindowLabel = formatContextWindowLabel(resolveModelContextWindow(sessionConfig));
  const contextPct =
    contextWindowLimit > 0 ? Math.min(100, Math.round((latestContextTokens / contextWindowLimit) * 100)) : 0;
  const contextUsageTitle = `${strings.usageContextLabel} · ${strings.usageContextValue(
    formatTokenCount(latestContextTokens),
    formatContextWindowLabel(contextWindowLimit),
    contextPct
  )}`;

  const headerBridgeRef = useRef({
    onNewChat: () => {
      setDrawerOpen(false);
      runtime.createSession(configRef.current, { openSidebar: false });
    },
    onToggleSidebar: () => runtime.toggleSidebar(),
    onOpenSettings: () => setDrawerOpen((v) => !v)
  });
  headerBridgeRef.current = {
    onNewChat: () => {
      setDrawerOpen(false);
      runtime.createSession(configRef.current, { openSidebar: false });
    },
    onToggleSidebar: () => runtime.toggleSidebar(),
    onOpenSettings: () => setDrawerOpen((v) => !v)
  };

  const headerControlsHost = useRefEffect<HTMLDivElement>(() => {
    context.setHeaderControls?.({
      onNewChat: drawerOpen ? undefined : () => headerBridgeRef.current.onNewChat(),
      onToggleSidebar: drawerOpen ? undefined : () => headerBridgeRef.current.onToggleSidebar(),
      sidebarOpen: snap.sidebarOpen,
      onOpenSettings: () => headerBridgeRef.current.onOpenSettings(),
      settingsOpen: drawerOpen,
      title: snap.sidebarOpen && session.record.title ? session.record.title : undefined
    });
    return () => {
      context.setHeaderControls?.(null);
    };
  }, [context.setHeaderControls, drawerOpen, snap.sidebarOpen, session.record.title]);

  const handoffHost = useRefEffect<HTMLDivElement>(() => {
    const pending = context.handoff;
    if (!pending || pending.id === lastHandoffIdRef.current) return;
    const isAutoSend = pending.autoSend !== false;
    if (isAutoSend && !hasModel) return;
    lastHandoffIdRef.current = pending.id;
    context.consumeHandoff?.(pending.id);
    const promptText = pending.prompt ?? pending.text ?? "";
    if (!promptText) return;
    const targetIds = new Set(pending.targetIds ?? []);
    if (targetIds.size > 0) context.select(targetIds);
    queueMicrotask(() => {
      if (isAutoSend) {
        const targetSid = busy ? runtime.createSession(configRef.current).record.sessionId : sessionId;
        startTurn(targetSid, promptText, undefined, targetIds.size > 0 ? targetIds : activeSelection, pending.threadId);
      } else {
        setDraftPrefill({ id: pending.id, text: promptText });
      }
    });
  }, [context.handoff?.id, hasModel, busy, sessionId]);

  const receiptControls: SubAgentReceiptControls = {
    isUndone: (id) => Boolean(runtime.getReceipt(id)?.undone),
    isComparing: (id) => runtime.isComparing(id),
    onCompare: (id) => runtime.toggleCompareReceipt(context, id),
    onUndo: (id) => {
      runtime.undoReceipt(context, id);
    },
    onRedo: (id) => {
      runtime.redoReceipt(context, id);
    },
    onUndoBatch: (ids) => {
      for (const id of ids) runtime.undoReceipt(context, id);
    },
    onRedoBatch: (ids) => {
      for (const id of ids) runtime.redoReceipt(context, id);
    }
  };

  const conflictOwner = runtime.findSelectionConflict(context.docRef.current, activeSelection, sessionId);
  const conflictNotice = conflictOwner ? strings.busyInSession(conflictOwner) : null;

  return (
    <div ref={runtimeSubHost} className="flex-1 min-h-0 flex bg-panel font-sans overflow-hidden">
      <div ref={headerControlsHost} className="hidden" aria-hidden="true" />
      <div ref={vaultAutoLockHost} className="hidden" aria-hidden="true" />

      {!drawerOpen && snap.sidebarOpen && (
        <SessionSidebar
          sessions={snap.sessions}
          activeSessionId={sessionId}
          strings={strings}
          onSelect={(id) => runtime.selectSession(id)}
          onNew={() => runtime.createSession(configRef.current)}
          onDelete={(id) => runtime.deleteSession(id, configRef.current)}
        />
      )}

      {drawerOpen ? (
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <ByokSettingsDrawer
            context={context}
            strings={strings}
            config={config}
            vault={vault}
            onChangeConfig={updateConfig}
            onRefreshVault={refreshByok}
            onClose={() => setDrawerOpen(false)}
          />
        </div>
      ) : (
        <div ref={handoffHost} className="flex-1 min-w-0 min-h-0 flex flex-col">
          <MessageStream
            context={context}
            strings={strings}
            messages={messages}
            active={activeTurn}
            activeSubAgents={session.activeSubAgents}
            expandedSubId={session.expandedSubId}
            onToggleExpandSub={(subId) => runtime.toggleExpandedSub(sessionId, subId)}
            onStopBackgroundSubAgents={() => runtime.stopBackgroundSubAgents(sessionId)}
            receiptControls={receiptControls}
            busy={busy}
            hasModel={hasModel}
            lastDiff={session.lastDiff}
            onContinue={() => handleSend(strings.continuePrompt)}
            onRetry={handleRetryLast}
            onOpenSettings={() => setDrawerOpen(true)}
          />
          {session.pendingPermission && (
            <AcpPermissionBar
              context={context}
              strings={strings}
              request={session.pendingPermission}
              onSelect={(optionId) => runtime.respondPermission(sessionId, optionId)}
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
                contextWindowOverride={sessionConfig.contextWindowOverride}
                contextWindowAutoLabel={autoContextWindowLabel}
                strings={strings}
                onContextWindowChange={(raw) => {
                  const parsed = raw ? Number(raw) : undefined;
                  updateConfig(
                    updateActiveProfile(
                      configRef.current,
                      parsed && parsed > 0 ? { contextWindowOverride: parsed } : { contextWindowOverride: undefined }
                    )
                  );
                }}
                onClose={() => setUsageOpen(false)}
              />
            </div>
          )}
          <PromptComposer
            context={context}
            strings={strings}
            config={sessionConfig}
            busy={busy}
            hasModel={hasModel}
            visionCapable={visionCapable}
            selectionActive={activeSelection.size > 0}
            queuedText={session.queued?.prompt}
            draftPrefill={draftPrefill}
            contextPct={contextPct}
            contextUsageTitle={contextUsageTitle}
            contextOpen={usageOpen}
            allowSubAgents={session.record.allowSubAgents !== false}
            conflictNotice={conflictNotice}
            onToggleSubAgents={() => runtime.toggleSessionSubAgents(sessionId)}
            onToggleContext={() => setUsageOpen((v) => !v)}
            onModelChange={(model, profileId) => {
              runtime.setSessionModel(sessionId, model, profileId);
              updateConfig(
                profileId && profileId !== configRef.current.activeProfileId
                  ? selectActiveProfile(configRef.current, profileId, model)
                  : updateActiveProfile(configRef.current, { model })
              );
            }}
            onAttachSelection={() => setDetachedSelection(false)}
            onDetachSelection={() => setDetachedSelection(true)}
            onSend={handleSend}
            onQueue={handleQueue}
            onEditQueued={handleEditQueued}
            onSendQueuedNow={handleSendQueuedNow}
            onDiscardQueued={() => runtime.discardQueue(sessionId)}
            onStop={() => runtime.stopSession(sessionId)}
          />
        </div>
      )}
    </div>
  );
}
