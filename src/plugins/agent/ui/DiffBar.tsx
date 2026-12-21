import type { DesignDocument, DesignElement } from "../../../core/dsl/types";
import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { findElementById, getActivePage, useState } from "../../_host";
import type { DocumentDiffResult } from "../../_shared/agent-core/diff";
import type { AgentStrings } from "../i18n";

export interface LastTurnDiff {
  id: number;
  messageId: string;
  beforeDoc: DesignDocument;
  afterDoc: DesignDocument;
  diff: DocumentDiffResult;
}

export function resolveHighlightTargetIds(doc: DesignDocument, diff: DocumentDiffResult): string[] {
  const page = getActivePage(doc);
  const pageId = page.id;
  const addedSet = new Set(diff.elements.added.filter((e) => e.pageId === pageId).map((e) => e.id));
  const modifiedSet = new Set(diff.elements.modified.filter((e) => e.pageId === pageId).map((e) => e.id));
  if (addedSet.size === 0 && modifiedSet.size === 0) return [];

  const targets: string[] = [];
  const walk = (els: readonly DesignElement[]) => {
    for (const el of els) {
      if (addedSet.has(el.id)) {
        targets.push(el.id);
        continue;
      }
      if (modifiedSet.has(el.id)) targets.push(el.id);
      const children = (el as { children?: DesignElement[] }).children;
      if (children?.length) walk(children);
    }
  };
  walk(page.children ?? []);
  return targets;
}

interface DiffActionsProps {
  context: PluginHostContext;
  strings: AgentStrings;
  beforeDoc: DesignDocument;
  afterDoc: DesignDocument;
  diff: DocumentDiffResult;
}

export function DiffActions({
  context,
  strings,
  beforeDoc,
  afterDoc,
  diff
}: DiffActionsProps) {
  const { Button } = context.ui;
  const [comparing, setComparing] = useState(false);
  const hasDocChanges = beforeDoc !== afterDoc;

  const liveDoc = context.docRef.current ?? afterDoc;
  const changedIds = resolveHighlightTargetIds(liveDoc, diff);
  const otherPageChanged = [...diff.elements.added, ...diff.elements.modified, ...diff.elements.removed].filter(
    (e) => e.pageId !== liveDoc.activePageId
  ).length;
  const canCompare = hasDocChanges && Boolean(context.setPreviewDoc);
  if (otherPageChanged === 0 && changedIds.length === 0 && !canCompare) return null;

  const toggleCompare = () => {
    const next = !comparing;
    setComparing(next);
    context.setPreviewDoc?.(next ? beforeDoc : null);
  };

  const highlightChanged = () => {
    const doc = context.docRef.current;
    const ids = resolveHighlightTargetIds(doc, diff);
    if (ids.length === 0) return;
    context.setPreviewDoc?.(null);
    setComparing(false);
    const els = getActivePage(doc).children ?? [];
    const nodes = ids
      .map((id) => findElementById(els, id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n));
    if (nodes.length === 0) return;
    context.select(new Set(nodes.map((n) => n.id)));
    context.focusElements(nodes);
  };

  return (
    <div className="flex items-center justify-end gap-1 flex-wrap select-none">
      {otherPageChanged > 0 && (
        <span className="text-meta text-ink-dim mr-auto truncate">{strings.diffOtherPages(otherPageChanged)}</span>
      )}
      {changedIds.length > 0 && (
        <Button variant="ghost" size="text" onClick={highlightChanged}>
          {strings.diffSelectChanged}
        </Button>
      )}
      {canCompare && (
        <Button variant={comparing ? "primary" : "ghost"} size="text" onClick={toggleCompare}>
          {comparing ? strings.diffExitCompare : strings.diffCompare}
        </Button>
      )}
    </div>
  );
}
