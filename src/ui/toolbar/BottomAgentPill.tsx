import { memo } from "preact/compat";
import { Plug } from "lucide-react";
import { mcpLiveStatus } from "../../core/plugins/mcp-bootstrap";
import { t } from "../../i18n";
import {
  CHROME_BAR_CLASS,
  CHROME_DOT_CLASS,
  CHROME_ICON,
  CHROME_LABEL_CLASS,
  CHROME_SEPARATOR_CLASS,
  CHROME_SLOT_CLASS,
  CHROME_STATE_IDLE,
  CHROME_STATE_OPEN
} from "../chrome-style";
import { useSignalValue } from "../hooks/useSignalValue";
import { PANEL_FLOAT_INSET } from "../panel-shell-style";
import { agentPresence, mcpPanelOpen, toggleMcpPanel } from "../plugins/plugin-runtime";
import { leftPanelOpen, leftPanelPlacement, leftPanelWidth } from "../workspace-state";

interface BottomAgentPillProps {
  hidden?: boolean;
  agentOpen?: boolean;
  onToggleAgent?: () => void;
  onExitPathEdit?: () => void;
}

export const BottomAgentPill = memo(function BottomAgentPill({
  hidden = false,
  agentOpen = false,
  onToggleAgent,
  onExitPathEdit
}: BottomAgentPillProps) {
  const mcpOpen = useSignalValue(mcpPanelOpen);
  const mcpStatus = useSignalValue(mcpLiveStatus);
  const activeWorkers = useSignalValue(agentPresence).length;
  const leftOpen = useSignalValue(leftPanelOpen);
  const leftPlacement = useSignalValue(leftPanelPlacement);
  const leftW = useSignalValue(leftPanelWidth);
  const leftOffset =
    !hidden && leftOpen && leftPlacement === "docked"
      ? leftW + PANEL_FLOAT_INSET
      : PANEL_FLOAT_INSET;

  const mcpTitle =
    mcpStatus.phase === "connected"
      ? mcpStatus.activeTool
        ? t("plugins.mcpToggleActive", { tool: mcpStatus.activeTool })
        : t("plugins.mcpToggleConnected")
      : mcpStatus.phase === "connecting"
        ? t("plugins.mcpToggleConnecting")
        : mcpStatus.phase === "error"
          ? t("plugins.mcpToggleError")
          : t("plugins.mcpToggleOff");

  const mcpDotClass =
    mcpStatus.phase === "connected"
      ? mcpStatus.activeTool
        ? "bg-success animate-pulse-soft"
        : "bg-success"
      : mcpStatus.phase === "connecting"
        ? "bg-ink-muted animate-pulse-soft"
        : mcpStatus.phase === "error"
          ? "bg-measure-coral"
          : "";

  return (
    <div
      data-agent-bar="true"
      style={{ left: `${leftOffset}px` }}
      className={`fixed bottom-3 z-40 ${CHROME_BAR_CLASS} transition-[left,opacity,transform] duration-slide ease-slide ${
        hidden ? "translate-y-4 opacity-0 pointer-events-none" : "translate-y-0 opacity-100"
      }`}
    >
      <button
        type="button"
        data-mcp-toggle="true"
        data-mcp-phase={mcpStatus.phase}
        onClick={toggleMcpPanel}
        title={mcpTitle}
        aria-label={mcpTitle}
        aria-pressed={mcpOpen}
        className={`relative ${CHROME_SLOT_CLASS} ${mcpOpen ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
      >
        <Plug size={CHROME_ICON} />
        {mcpDotClass && (
          <span
            className={`${CHROME_DOT_CLASS} ${mcpDotClass}`}
            aria-hidden="true"
          />
        )}
      </button>

      {onToggleAgent && (
        <>
          <div className={CHROME_SEPARATOR_CLASS} aria-hidden="true" />
          <button
            type="button"
            data-tool="agent"
            data-agent-trigger="true"
            aria-pressed={Boolean(agentOpen)}
            onClick={() => {
              onExitPathEdit?.();
              onToggleAgent();
            }}
            title={`${t("plugins.agentTitle")} (⌘K)`}
            aria-label={`${t("plugins.agentTitle")} (⌘K)`}
            className={`${CHROME_LABEL_CLASS} ${
              activeWorkers > 0
                ? "bg-brand-wash text-brand-strong"
                : agentOpen
                  ? CHROME_STATE_OPEN
                  : CHROME_STATE_IDLE
            }`}
          >
            {activeWorkers > 0 && (
              <span className="w-1.5 h-1.5 rounded-full bg-brand animate-pulse-soft" aria-hidden="true" />
            )}
            <span>
              {activeWorkers > 0
                ? t("plugins.agentActiveCount", { count: activeWorkers })
                : t("plugins.agentTitle")}
            </span>
          </button>
        </>
      )}
    </div>
  );
});
