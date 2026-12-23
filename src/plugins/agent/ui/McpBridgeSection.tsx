import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import { CopyGlyph } from "../../_shared/glyphs";
import type { AgentStrings } from "../i18n";
import {
  disableMcpLiveLink,
  enableMcpLiveLink,
  getMcpBridgeStatus,
  subscribeMcpBridgeStatus,
  type McpBridgeStatus
} from "../transport/mcp-bridge-client";

const MCP_CONFIG = JSON.stringify(
  {
    mcpServers: {
      fish: {
        command: "npx",
        args: ["-y", "fish-mcp-bridge"]
      }
    }
  },
  null,
  2
);

function statusLabel(status: McpBridgeStatus, strings: AgentStrings): string {
  const endpoint = status.endpoint ?? "127.0.0.1:41937";
  if (status.phase === "connected") return strings.mcpStatusConnected(endpoint);
  if (status.phase === "connecting") return strings.mcpStatusConnecting;
  if (status.phase === "error") {
    if (status.error === "bridge_unreachable") return strings.mcpStatusBridgeNotRunning(endpoint);
    return strings.mcpStatusError(status.error ?? "bridge unavailable");
  }
  return strings.mcpStatusOff;
}

export function McpBridgeSection({
  context,
  strings
}: {
  context: PluginHostContext;
  strings: AgentStrings;
}) {
  const { Button } = context.ui;
  const [status, setStatus] = useState<McpBridgeStatus>(() => getMcpBridgeStatus());
  const [copied, setCopied] = useState(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  const statusHost = useRefEffect<HTMLDivElement>(() => {
    setStatus(getMcpBridgeStatus());
    const unsub = subscribeMcpBridgeStatus((next) => setStatus({ ...next }));
    return () => {
      unsub();
      if (copyTimer !== null) {
        clearTimeout(copyTimer);
        copyTimer = null;
      }
    };
  }, []);

  const enabled = status.phase === "connected" || status.phase === "connecting" || status.mode !== "off";
  const dotClass =
    status.phase === "connected"
      ? "bg-success"
      : status.phase === "connecting"
        ? "bg-ink-dim animate-pulse-soft"
        : status.phase === "error"
          ? "bg-measure-coral"
          : "bg-ink-muted";

  const handleToggle = () => {
    if (enabled) disableMcpLiveLink();
    else void enableMcpLiveLink(context);
  };

  const handleCopy = () => {
    try {
      void navigator.clipboard?.writeText(MCP_CONFIG);
      setCopied(true);
      if (copyTimer !== null) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyTimer = null;
        setCopied(false);
      }, 1800);
    } catch {}
  };

  return (
    <div
      ref={statusHost}
      data-mcp-bridge-section="true"
      className="flex flex-col gap-2.5 rounded-ctl border border-rule bg-surface p-2.5 select-text"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className="text-displaySm text-ink">{strings.mcpTitle}</span>
          <span className="text-meta leading-snug text-ink-dim">{strings.mcpHint}</span>
        </div>
        <Button variant={enabled ? "boxed" : "primary"} size="text" onClick={handleToggle}>
          {enabled ? strings.mcpDisable : strings.mcpEnable}
        </Button>
      </div>

      <div className="flex flex-col gap-1 border-t border-rule pt-2">
        <div className="flex items-start gap-1.5 min-w-0">
          <span className={`w-1.5 h-1.5 mt-1 rounded-full flex-none ${dotClass}`} aria-hidden="true" />
          <span className="text-row leading-snug text-ink-dim break-words">{statusLabel(status, strings)}</span>
        </div>
        {status.agentName && (
          <span className="pl-3 text-meta leading-snug text-ink-muted break-words">
            {strings.mcpAgentActive(status.agentName)}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-rule pt-2.5">
        <Button variant="boxed" size="text" onClick={handleCopy} className="self-start gap-1">
          <CopyGlyph size={11} />
          <span>{copied ? strings.mcpCopied : strings.mcpCopyConfig}</span>
        </Button>

        <p className="text-meta leading-relaxed text-ink-muted break-words">
          {strings.mcpCopyHint}
        </p>
      </div>
    </div>
  );
}
