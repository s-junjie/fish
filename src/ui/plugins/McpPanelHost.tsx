import { useRef, useState } from "preact/hooks";
import { CircleArrowUp, Download, Loader2, Upload, X } from "lucide-react";
import { t } from "../../i18n";
import type { PluginManifest } from "../../core/plugins/manifest";
import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import { fetchPluginCatalog, isNewerVersion } from "../../core/plugins/catalog";
import { installPluginFile, installPluginOnline } from "../../core/plugins/store";
import { Button } from "../Button";
import { FloatingWindow } from "../FloatingWindow";
import { PANEL_FLOAT_INSET } from "../panel-shell-style";
import { useRefEffect } from "../hooks/lifecycle";
import { DARK_RING_CLASS } from "../ring-style";
import { PluginBoundary } from "./PluginBoundary";
import { AGENT_PLUGIN_ID, loadAgentPlugin, type PluginRuntime } from "./plugin-runtime";

const FLOATING_RECT_KEY = "fish:mcp-window-rect";

interface McpPanelHostProps {
  visible: boolean;
  uiVisible: boolean;
  installed: boolean;
  runtime: PluginRuntime;
  rightOffset: number;
  onClose: () => void;
  context: PluginHostContext;
}

export function McpPanelHost({
  visible,
  uiVisible,
  installed,
  runtime,
  rightOffset,
  onClose,
  context
}: McpPanelHostProps) {
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [remoteManifest, setRemoteManifest] = useState<PluginManifest | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const updateCheckHost = useRefEffect<HTMLDivElement>(() => {
    if (!installed) {
      setRemoteManifest(null);
      return;
    }
    let unmounted = false;
    fetchPluginCatalog()
      .then((cat) => {
        if (unmounted) return;
        setRemoteManifest(cat.plugins.find((p) => p.id === AGENT_PLUGIN_ID) ?? null);
      })
      .catch(() => {});
    return () => {
      unmounted = true;
    };
  }, [installed]);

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

  const installedVersion = runtime.status === "ready" ? runtime.manifest.version : undefined;
  const hasUpdate = Boolean(
    installed && remoteManifest && installedVersion && isNewerVersion(remoteManifest.version, installedVersion)
  );
  const reinstallTitle = installing
    ? t("plugins.updating")
    : hasUpdate
      ? t("plugins.agentUpgradeAction", { from: installedVersion!, to: remoteManifest!.version })
      : t("plugins.agentReinstallAction");
  const McpComponent = runtime.status === "ready" ? runtime.mod.McpComponent : undefined;

  const vpH = typeof window !== "undefined" ? window.innerHeight : 800;
  const winW = 344;
  const winH = 300;
  const initialX = PANEL_FLOAT_INSET;
  const initialY = Math.max(60, vpH - winH - 60);
  void rightOffset;

  return (
    <FloatingWindow
      storageKey={FLOATING_RECT_KEY}
      title={t("plugins.mcpPanelTitle")}
      onClose={onClose}
      hidden={!visible || !uiVisible}
      initialX={initialX}
      initialY={initialY}
      width={winW}
      height={winH}
      minWidth={300}
      minHeight={240}
      resize="vertical"
      headerActions={
        installed ? (
          <button
            type="button"
            data-mcp-reinstall="true"
            disabled={installing}
            onClick={() => void handleInstallFromCatalog()}
            className={`relative flex items-center justify-center w-6 h-6 rounded-ctl transition-colors shrink-0 disabled:opacity-60 ${
              hasUpdate ? "bg-brand-wash text-brand-icon hover:text-brand-icon" : "text-ink-dim hover:text-ink hover:bg-raised"
            }`}
            title={reinstallTitle}
            aria-label={reinstallTitle}
          >
            {installing ? (
              <Loader2 size={13} className="animate-spin" />
            ) : hasUpdate ? (
              <CircleArrowUp size={13} />
            ) : (
              <Download size={13} />
            )}
            {hasUpdate && (
              <span
                aria-hidden="true"
                className={`absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-brand pointer-events-none ${DARK_RING_CLASS}`}
              />
            )}
          </button>
        ) : undefined
      }
    >
      <div
        ref={updateCheckHost}
        data-mcp-panel="true"
        data-fish-plugin={AGENT_PLUGIN_ID}
        className="flex-1 min-h-0 flex flex-col overflow-hidden font-sans select-text"
      >
        <input
          ref={fileRef}
          type="file"
          name="mcp-plugin-file"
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
        )}
        {!installed ? (
          <div className="p-4 flex flex-col gap-3 font-sans">
            <div className="text-displaySm text-ink">{t("plugins.mcpPanelTitle")}</div>
            <p className="text-row leading-snug text-ink-dim">{t("plugins.mcpInstallHint")}</p>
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
                <span>{installing ? t("plugins.installing") : t("plugins.mcpInstallAction")}</span>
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
          McpComponent ? (
            <PluginBoundary message={t("plugins.crashed")}>
              <McpComponent context={context} />
            </PluginBoundary>
          ) : (
            <div className="p-4 flex flex-col gap-3 font-sans">
              <p className="text-row leading-snug text-ink-dim">{t("plugins.mcpUpgradeRequired")}</p>
              <Button
                variant="primary"
                size="field"
                block
                disabled={installing}
                onClick={() => void handleInstallFromCatalog()}
                className="flex items-center justify-center gap-1.5"
              >
                {installing ? <Loader2 size={12} className="animate-spin" /> : <CircleArrowUp size={12} />}
                <span>{installing ? t("plugins.updating") : t("plugins.agentReinstallAction")}</span>
              </Button>
            </div>
          )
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
                {installing ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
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
    </FloatingWindow>
  );
}
