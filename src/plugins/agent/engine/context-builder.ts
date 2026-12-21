import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { buildSceneBrief } from "../../_shared/agent-core/brief";
import { inspectElement } from "../../_shared/agent-core/inspect";

export function buildTurnContext(
  context: PluginHostContext,
  selectedIds: ReadonlySet<string>
): string {
  const doc = context.docRef.current;
  const commentsDoc = context.comments?.getDocument();
  const brief = buildSceneBrief(doc, {
    selectedIds,
    comments: commentsDoc,
    maxDepth: 2
  });

  const inspected = [...selectedIds]
    .sort()
    .slice(0, 4)
    .map((id) => inspectElement(doc, id))
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .map((item) => ({
      id: item.id,
      name: item.name,
      type: item.type,
      box: item.box,
      ...(item.flow ? { flow: item.flow } : {}),
      ...(item.layout ? { layout: item.layout } : {}),
      ...(item.text ? { text: item.text } : {}),
      paints: item.paints,
      ...(item.instance ? { instance: item.instance } : {}),
      ...(item.derived ? { derived: item.derived } : {})
    }));

  return JSON.stringify({
    sceneBrief: brief,
    ...(inspected.length > 0 ? { selectedDetails: inspected } : {})
  });
}
