import { useState } from "preact/hooks";
import { t } from "../../i18n";
import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import { pluginList } from "../../core/plugins/store";
import { useSignalValue } from "../hooks/useSignalValue";
import { rightPanelOpen, rightPanelPlacement, DEFAULT_RIGHT_WIDTH } from "../workspace-state";
import { AgentPanelHost } from "./AgentPanelHost";
import { FloatingPluginPanel } from "./FloatingPluginPanel";
import { McpPanelHost } from "./McpPanelHost";
import { PluginBoundary } from "./PluginBoundary";
import { CodeWorkbenchHost } from "../code/CodeWorkbenchHost";
import {
  AGENT_PLUGIN_ID,
  activePluginId as activePluginSignal,
  agentPanelOpen,
  agentRuntime,
  closeAgentPanel,
  closeMcpPanel,
  closePluginPanel,
  mcpPanelOpen,
  pluginRuntime
} from "./plugin-runtime";

interface PluginPanelsLayerProps {
  isUiVisible: boolean;
  dragHidden?: boolean;
  commentsMode: boolean;
  rightRailVisible: boolean;
  inspectorCollapsed: boolean;
  onToggleInspector: () => void;
  agentContext: PluginHostContext;
  pluginContext: PluginHostContext;
  selectedIds: Set<string>;
}

export function PluginPanelsLayer({
  isUiVisible,
  dragHidden = false,
  commentsMode,
  rightRailVisible,
  inspectorCollapsed,
  onToggleInspector,
  agentContext,
  pluginContext,
  selectedIds
}: PluginPanelsLayerProps) {
  const activePlugin = useSignalValue(activePluginSignal);
  const agentOpen = useSignalValue(agentPanelOpen);
  const mcpOpen = useSignalValue(mcpPanelOpen);
  const agentRuntimeState = useSignalValue(agentRuntime);
  const runtime = useSignalValue(pluginRuntime);
  const installedPlugins = useSignalValue(pluginList);
  const rightOpen = useSignalValue(rightPanelOpen);
  const rightPlacement = useSignalValue(rightPanelPlacement);
  const [mcpActivated, setMcpActivated] = useState(mcpOpen);
  if (mcpOpen && !mcpActivated) setMcpActivated(true);
  const [agentActivated, setAgentActivated] = useState(agentOpen);
  if (agentOpen && !agentActivated) setAgentActivated(true);

  const openPluginId =
    activePlugin && installedPlugins.items.some((m) => m.id === activePlugin) ? activePlugin : null;
  const agentInstalled = installedPlugins.items.some((m) => m.id === AGENT_PLUGIN_ID);
  const floatingVisible = isUiVisible && !dragHidden;
  const rightRailOffset =
    isUiVisible && (commentsMode || (rightRailVisible && rightOpen && rightPlacement === "docked"))
      ? DEFAULT_RIGHT_WIDTH
      : 0;

  return (
    <>
      {(agentOpen || agentActivated) && (
        <AgentPanelHost
          visible={agentOpen}
          uiVisible={floatingVisible}
          installed={agentInstalled}
          runtime={agentRuntimeState}
          onClose={closeAgentPanel}
          context={agentContext}
        />
      )}

      {(mcpOpen || mcpActivated) && (
        <McpPanelHost
          visible={mcpOpen}
          uiVisible={floatingVisible}
          installed={agentInstalled}
          runtime={agentRuntimeState}
          rightOffset={rightRailOffset}
          onClose={closeMcpPanel}
          context={agentContext}
        />
      )}

      {(() => {
        if (runtime.status === "idle" || !openPluginId) return null;
        const isReady = runtime.status === "ready" && runtime.manifest.id === openPluginId;
        const manifest = isReady ? runtime.manifest : null;

        return (
          <FloatingPluginPanel
            key={openPluginId}
            pluginId={openPluginId}
            title={manifest?.name ?? t("plugins.loading")}
            hidden={!floatingVisible}
            onClose={() => closePluginPanel()}
            width={manifest?.width}
            height={manifest?.height}
            minWidth={manifest?.minWidth}
            minHeight={manifest?.minHeight}
            resize={manifest?.resize ?? "none"}
            attribution={manifest?.attribution}
          >
            {isReady ? (
              <PluginBoundary key={openPluginId} message={t("plugins.crashed")}>
                <runtime.mod.Component context={pluginContext} />
              </PluginBoundary>
            ) : runtime.status === "error" ? (
              <div className="p-3 flex flex-col gap-1 font-sans">
                <div className="text-ui text-ink">{t("plugins.failed")}</div>
                <div role="alert" className="text-row leading-snug text-measure-coral break-words">{runtime.error}</div>
              </div>
            ) : (
              <div className="p-3 text-ui text-ink-muted font-sans">{t("plugins.loading")}</div>
            )}
          </FloatingPluginPanel>
        );
      })()}

      {pluginContext.docRef?.current && (
        <CodeWorkbenchHost
          doc={pluginContext.docRef.current}
          onPreviewDoc={(updater) => {
            const cur = pluginContext.docRef?.current;
            if (!cur) return;
            pluginContext.setPreviewDoc?.(updater(cur));
          }}
          onCommitDoc={(nextDoc) => {
            pluginContext.setPreviewDoc?.(null);
            pluginContext.commitSnapshot(nextDoc);
          }}
        />
      )}
    </>
  );
}
