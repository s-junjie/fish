import { useMemo, useRef, useState } from "preact/hooks";
import { CircleArrowUp, Download, Loader2, Plus, Settings, Upload, X } from "lucide-react";
import { t } from "../../i18n";
import type { PluginManifest, PluginPlacement } from "../../core/plugins/manifest";
import type { PluginHeaderControls, PluginHostContext } from "../../core/plugins/plugin-contract";
import { fetchPluginCatalog, isNewerVersion } from "../../core/plugins/catalog";
import { installPluginFile, installPluginOnline, pluginList } from "../../core/plugins/store";
import { Button } from "../Button";
import { FloatingWindow } from "../FloatingWindow";
import { useRefEffect } from "../hooks/lifecycle";
import { useSignalValue } from "../hooks/useSignalValue";
import { DARK_RING_CLASS } from "../ring-style";
import { TITLE_BAR_HEIGHT } from "../toolbar/titlebar-layout";
import { PluginBoundary } from "./PluginBoundary";
import {
  AGENT_PLUGIN_ID,
  agentRuntime,
  loadAgentPlugin,
  toggleAgentPlacement,
  type PluginRuntime
} from "./plugin-runtime";

const MIN_WIDTH = 296;
const MAX_WIDTH = 560;
const DEFAULT_WIDTH = 400;
const DOCK_WIDTH_KEY = "fish:agent-dock-width";
const FLOATING_RECT_KEY = "fish:agent-window-rect";

function readDockWidth(): number {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(DOCK_WIDTH_KEY) : null;
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n)) return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, n));
  } catch {
  }
  return DEFAULT_WIDTH;
}

interface AgentPanelHostProps {
  visible: boolean;
  uiVisible?: boolean;
  mode?: "standalone" | "embedded";
  installed: boolean;
  runtime: PluginRuntime;
  placement: PluginPlacement;
  rightOffset: number;
  inspectorCollapsed: boolean;
  onToggleInspector: () => void;
  onTogglePlacement: () => void;
  onClose: () => void;
  context: PluginHostContext;
}

export function AgentPanelHost({
  visible,
  uiVisible = true,
  mode = "standalone",
  installed,
  runtime,
  placement,
  rightOffset,
  inspectorCollapsed,
  onToggleInspector,
  onTogglePlacement,
  onClose,
  context
}: AgentPanelHostProps) {
  const [width, setWidth] = useState(readDockWidth);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [remoteManifest, setRemoteManifest] = useState<PluginManifest | null>(null);
  const [headerControls, setHeaderControls] = useState<PluginHeaderControls | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  const updateCheckHost = useRefEffect<HTMLDivElement>(() => {
    if (!installed) {
      setRemoteManifest(null);
      return;
    }
    let unmounted = false;
    fetchPluginCatalog()
      .then((cat) => {
        if (unmounted) return;
        const target = cat.plugins.find((p) => p.id === AGENT_PLUGIN_ID) ?? null;
        setRemoteManifest(target);
      })
      .catch(() => {});
    return () => {
      unmounted = true;
    };
  }, [installed]);

  const hostContext = useMemo<PluginHostContext>(
    () => ({ ...context, setHeaderControls }),
    [context]
  );

  const handleInstallFromCatalog = async () => {
    setInstalling(true);
    setInstallError(null);
    try {
      const cat = await fetchPluginCatalog();
      const target = cat.plugins.find((p) => p.id === AGENT_PLUGIN_ID);
      if (!target) {
        setInstallError(t("plugins.agentCatalogMissing"));
        return;
      }
      setRemoteManifest(target);
      await installPluginOnline(target);
      loadAgentPlugin(true);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  };

  const handleInstallFile = async (file: File) => {
    setInstalling(true);
    setInstallError(null);
    try {
      await installPluginFile(file);
      loadAgentPlugin(true);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  };

  const handleResizeDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = widthRef.current;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, startW + (startX - ev.clientX)));
      setWidth(next);
    };
    const onEnd = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(DOCK_WIDTH_KEY, String(widthRef.current));
        }
      } catch {
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };

  const title = t("plugins.agentTitle");
  const installedVersion = runtime.status === "ready" ? runtime.manifest.version : undefined;
  const hasUpdate = Boolean(
    installed && remoteManifest && installedVersion && isNewerVersion(remoteManifest.version, installedVersion)
  );
  const reinstallTitle = installing
    ? t("plugins.updating")
    : hasUpdate
      ? t("plugins.agentUpgradeAction", { from: installedVersion!, to: remoteManifest!.version })
      : t("plugins.agentReinstallAction");

  const renderNewChatButton = (compactFloating: boolean) => {
    if (!headerControls?.onNewChat) return null;
    if (compactFloating) {
      return (
        <button
          type="button"
          onClick={headerControls.onNewChat}
          className="flex items-center justify-center w-6 h-6 rounded-ctl text-ink-dim hover:text-ink hover:bg-raised transition-colors shrink-0"
          title={t("plugins.agentNewChat")}
          aria-label={t("plugins.agentNewChat")}
        >
          <Plus size={13} />
        </button>
      );
    }
    return (
      <Button
        size="icon"
        type="button"
        onClick={headerControls.onNewChat}
        title={t("plugins.agentNewChat")}
        aria-label={t("plugins.agentNewChat")}
      >
        <Plus size={12} />
      </Button>
    );
  };

  const renderSettingsButton = (compactFloating: boolean) => {
    if (!headerControls?.onOpenSettings) return null;
    const active = Boolean(headerControls.settingsOpen);
    if (compactFloating) {
      return (
        <button
          type="button"
          aria-pressed={active}
          data-active={active ? "true" : undefined}
          onClick={headerControls.onOpenSettings}
          className={`flex items-center justify-center w-6 h-6 rounded-ctl transition-colors shrink-0 ${
            active ? "bg-brand-wash text-brand-icon hover:text-brand-icon" : "text-ink-dim hover:text-ink hover:bg-raised"
          }`}
          title={t("plugins.agentSettings")}
          aria-label={t("plugins.agentSettings")}
        >
          <Settings size={13} />
        </button>
      );
    }
    return (
      <Button
        size="icon"
        type="button"
        aria-pressed={active}
        data-active={active ? "true" : undefined}
        onClick={headerControls.onOpenSettings}
        className={active ? "bg-brand-wash text-brand-icon hover:text-brand-icon hover:bg-brand-wash" : undefined}
        title={t("plugins.agentSettings")}
        aria-label={t("plugins.agentSettings")}
      >
        <Settings size={12} />
      </Button>
    );
  };

  const renderReinstallButton = (compactFloating: boolean) => {
    if (!installed) return null;
    const iconSize = compactFloating ? 13 : 12;
    const ReinstallIcon = hasUpdate ? CircleArrowUp : Download;
    const dot = hasUpdate ? (
      <span
        data-agent-update-dot="true"
        aria-hidden="true"
        className={`absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-brand pointer-events-none ${DARK_RING_CLASS}`}
      />
    ) : null;
    if (compactFloating) {
      return (
        <button
          type="button"
          data-agent-reinstall="true"
          disabled={installing}
          onClick={() => void handleInstallFromCatalog()}
          className={`relative flex items-center justify-center w-6 h-6 rounded-ctl transition-colors shrink-0 disabled:opacity-60 ${
            hasUpdate ? "bg-brand-wash text-brand-icon hover:text-brand-icon" : "text-ink-dim hover:text-ink hover:bg-raised"
          }`}
          title={reinstallTitle}
          aria-label={reinstallTitle}
        >
          {installing ? (
            <Loader2 size={iconSize} className="animate-spin" />
          ) : (
            <ReinstallIcon size={iconSize} />
          )}
          {dot}
        </button>
      );
    }
    return (
      <Button
        size="icon"
        type="button"
        data-agent-reinstall="true"
        disabled={installing}
        onClick={() => void handleInstallFromCatalog()}
        className={hasUpdate ? "relative bg-brand-wash text-brand-icon hover:text-brand-icon hover:bg-brand-wash" : "relative"}
        title={reinstallTitle}
        aria-label={reinstallTitle}
      >
        {installing ? (
          <Loader2 size={iconSize} className="animate-spin" />
        ) : (
          <ReinstallIcon size={iconSize} />
        )}
        {dot}
      </Button>
    );
  };

  const body = (
    <div
      ref={updateCheckHost}
      data-fish-plugin={AGENT_PLUGIN_ID}
      className="flex-1 min-h-0 flex flex-col overflow-hidden relative font-sans"
    >
      <input
        ref={fileRef}
        type="file"
        name="agent-plugin-file"
        accept=".js,text/javascript"
        className="hidden"
        onChange={(e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (file) void handleInstallFile(file);
          (e.target as HTMLInputElement).value = "";
        }}
      />
      {installed && installError && (
        <div
          role="alert"
          className="px-3 py-2 border-b border-rule bg-surface flex items-center justify-between gap-2 text-row text-measure-coral shrink-0"
        >
          <span className="min-w-0 break-words flex-1">{installError}</span>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="boxed"
              size="text"
              type="button"
              disabled={installing}
              onClick={() => fileRef.current?.click()}
            >
              {t("plugins.loadFile")}
            </Button>
            <Button
              size="icon"
              type="button"
              onClick={() => setInstallError(null)}
              title={t("common.close")}
              aria-label={t("common.close")}
            >
              <X size={11} />
            </Button>
          </div>
        </div>
      )}
      {!installed ? (
        <div className="p-4 flex flex-col gap-3 font-sans">
          <div className="text-displaySm text-ink">{t("plugins.agentTitle")}</div>
          <p className="text-row leading-snug text-ink-dim">{t("plugins.agentInstallHint")}</p>
          {installError && (
            <div role="alert" className="text-row leading-snug text-measure-coral break-words">
              {installError}
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Button
              variant="primary"
              size="field"
              block
              disabled={installing}
              onClick={() => void handleInstallFromCatalog()}
              className="flex items-center justify-center gap-1.5"
            >
              <Download size={12} />
              <span>{installing ? t("plugins.installing") : t("plugins.agentInstallAction")}</span>
            </Button>
            <Button
              variant="boxed"
              size="field"
              block
              disabled={installing}
              onClick={() => fileRef.current?.click()}
              className="flex items-center justify-center gap-1.5"
            >
              <Upload size={12} />
              <span>{t("plugins.loadFile")}</span>
            </Button>
          </div>
        </div>
      ) : runtime.status === "ready" ? (
        <PluginBoundary message={t("plugins.crashed")}>
          <runtime.mod.Component context={hostContext} />
        </PluginBoundary>
      ) : runtime.status === "error" ? (
        <div className="p-3 flex flex-col gap-3 font-sans">
          <div className="flex flex-col gap-1">
            <div className="text-ui text-ink">{t("plugins.failed")}</div>
            <div role="alert" className="text-row leading-snug text-measure-coral break-words">{runtime.error}</div>
          </div>
          <div className="flex flex-col gap-2">
            <Button
              variant="primary"
              size="field"
              block
              disabled={installing}
              onClick={() => void handleInstallFromCatalog()}
              className="flex items-center justify-center gap-1.5"
            >
              {installing ? (
                <Loader2 size={12} className="animate-spin" />
              ) : hasUpdate ? (
                <CircleArrowUp size={12} />
              ) : (
                <Download size={12} />
              )}
              <span>{installing ? t("plugins.updating") : t("plugins.agentReinstallAction")}</span>
            </Button>
            <Button
              variant="boxed"
              size="field"
              block
              disabled={installing}
              onClick={() => fileRef.current?.click()}
              className="flex items-center justify-center gap-1.5"
            >
              <Upload size={12} />
              <span>{t("plugins.loadFile")}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="p-3 text-ui text-ink-muted font-sans">{t("plugins.loading")}</div>
      )}
    </div>
  );

  if (mode === "embedded") {
    return (
      <div
        data-agent-panel="true"
        data-agent-docked="tab"
        className={visible ? "flex-1 min-h-0 flex flex-col overflow-hidden" : "hidden"}
      >
        <div className="h-8 px-2.5 border-b border-rule flex items-center justify-between gap-2 shrink-0 bg-panel select-none">
          <div className="flex items-center gap-1.5 min-w-0">
            {headerControls?.badge ?? (
              <span className="text-meta font-mono text-ink-muted truncate">
                {installedVersion ? `v${installedVersion}` : title}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {renderNewChatButton(false)}
            {renderSettingsButton(false)}
            {renderReinstallButton(false)}
          </div>
        </div>
        {body}
      </div>
    );
  }

  const vpW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vpH = typeof window !== "undefined" ? window.innerHeight : 800;
  const winW = 400;
  const winH = Math.min(620, Math.max(400, vpH - 128));
  const initialX = Math.max(16, vpW - rightOffset - winW - 12);
  const initialY = Math.max(60, vpH - winH - 60);
  return (
    <FloatingWindow
      storageKey={FLOATING_RECT_KEY}
      title={title}
      onClose={onClose}
      hidden={!visible || !uiVisible}
      initialX={initialX}
      initialY={initialY}
      width={winW}
      height={winH}
      minWidth={310}
      minHeight={360}
      resize="both"
      headerBadge={headerControls?.badge}
      headerActions={
        <>
          {renderNewChatButton(true)}
          {renderSettingsButton(true)}
          {renderReinstallButton(true)}
        </>
      }
    >
      {body}
    </FloatingWindow>
  );
}

export function DockedAgentTab({ active, context }: { active: boolean; context: PluginHostContext }) {
  const installedPlugins = useSignalValue(pluginList);
  const runtime = useSignalValue(agentRuntime);
  const installed = installedPlugins.items.some((m) => m.id === AGENT_PLUGIN_ID);
  const [everActivated, setEverActivated] = useState(active);
  if (active && !everActivated) setEverActivated(true);
  if (!everActivated) return null;

  return (
    <AgentPanelHost
      visible={active}
      mode="embedded"
      installed={installed}
      runtime={runtime}
      placement="dock-right"
      rightOffset={0}
      inspectorCollapsed={false}
      onToggleInspector={() => {}}
      onTogglePlacement={toggleAgentPlacement}
      onClose={() => {}}
      context={context}
    />
  );
}
