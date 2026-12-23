import type { JSX } from "preact";
import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import { AgentPanelView } from "./ui/AgentPanelView";
import { McpPanelView } from "./ui/McpPanelView";

export const apiVersion = "1";

export function Component({ context }: { context: PluginHostContext }): JSX.Element {
  return <AgentPanelView context={context} />;
}

export function McpComponent({ context }: { context: PluginHostContext }): JSX.Element {
  return <McpPanelView context={context} />;
}
