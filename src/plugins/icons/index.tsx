import type { JSX } from "preact";
import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import { IconsPluginView } from "./IconsPluginView";

export const apiVersion = "1";

export function Component({ context }: { context: PluginHostContext }): JSX.Element {
  return <IconsPluginView context={context} />;
}
