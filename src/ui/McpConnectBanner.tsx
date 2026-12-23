import { X } from "lucide-react";
import { t } from "../i18n";
import { approveMcpBootstrap, dismissMcpBootstrap, mcpBootstrapState } from "../core/plugins/mcp-bootstrap";
import { openMcpPanel } from "./plugins/plugin-runtime";
import { useSignalValue } from "./hooks/useSignalValue";
import { Button } from "./Button";

const SHELL =
  "pointer-events-auto flex items-center gap-2 rounded-dock bg-panel px-3 py-1 text-ui text-ink shadow-popover animate-pop-in";

export function McpConnectBanner() {
  const state = useSignalValue(mcpBootstrapState);
  if (!state) return null;
  const working = state.status === "working";
  const allowed = state.status === "allowed";
  const handleAllow = () => {
    void approveMcpBootstrap().then(() => {
      if (mcpBootstrapState.peek()?.status === "allowed") openMcpPanel();
    });
  };
  return (
    <div
      data-mcp-banner="true"
      className="fixed top-12 inset-x-0 z-[70] flex justify-center pointer-events-none"
    >
      <div className={SHELL}>
        <div className="flex flex-col min-w-0 max-w-[520px]">
          <span className="truncate">
            {allowed ? t("plugins.mcpConnected", { endpoint: state.endpoint }) : t("plugins.mcpTitle")}
          </span>
          {state.status === "error" && (
            <span role="alert" className="text-row text-measure-coral break-words">
              {t("plugins.mcpError", { message: state.error ?? "" })}
            </span>
          )}
        </div>
        {!allowed && (
          <Button variant="primary" size="text" disabled={working} onClick={handleAllow}>
            {working ? t("plugins.mcpWorking") : t("plugins.mcpAllow")}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          title={t("plugins.mcpDismiss")}
          aria-label={t("plugins.mcpDismiss")}
          onClick={dismissMcpBootstrap}
        >
          <X size={12} />
        </Button>
      </div>
    </div>
  );
}
