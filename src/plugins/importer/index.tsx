import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import { ImporterView } from "./ImporterView";

export const apiVersion = "1";

export function Component({ context }: { context: PluginHostContext }) {
  return <ImporterView context={context} />;
}
