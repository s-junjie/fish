import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import { getStrings } from "../i18n";
import {
  attachMcpBridge,
  detachMcpBridge,
  getMcpBridgeStatus,
  subscribeMcpBridgeStatus,
  syncMcpBridgeSelection,
  type McpBridgeStatus
} from "../transport/mcp-bridge-client";
import { McpBridgeSection } from "./McpBridgeSection";

export function McpPanelView({ context }: { context: PluginHostContext }) {
  const strings = getStrings(context.locale);
  const [status, setStatus] = useState<McpBridgeStatus>(() => getMcpBridgeStatus());
  const selKey = [...(context.selectedIds ?? [])].join(",");
  const activePageKey = context.docRef.current.activePageId ?? "";

  const attachHost = useRefEffect<HTMLDivElement>(() => {
    const initial = { ...getMcpBridgeStatus() };
    setStatus(initial);
    context.reportMcpStatus?.(initial);
    const unsubStatus = subscribeMcpBridgeStatus((next) => {
      const snapshot = { ...next };
      setStatus(snapshot);
      context.reportMcpStatus?.(snapshot);
    });
    const unsubGrant = attachMcpBridge(context);
    return () => {
      unsubStatus();
      unsubGrant();
      detachMcpBridge();
      context.reportMcpStatus?.({ phase: "off", mode: "off", activeTool: null, agentName: null });
    };
  }, [context.mcpBootstrap]);

  const syncHost = useRefEffect<HTMLDivElement>(() => {
    syncMcpBridgeSelection(context);
  }, [selKey, activePageKey]);

  return (
    <div ref={attachHost} className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-2.5 bg-panel font-sans select-text">
      <div ref={syncHost} className="hidden" aria-hidden="true" />
      <McpBridgeSection context={context} strings={strings} />
      {status.activeTool && (
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-ctl border border-rule bg-surface text-row font-mono text-ink-dim">
          <span className="w-1.5 h-1.5 rounded-full bg-brand animate-pulse-soft flex-none" aria-hidden="true" />
          <span className="truncate">{strings.workingTool(status.activeTool)}</span>
        </div>
      )}
    </div>
  );
}
