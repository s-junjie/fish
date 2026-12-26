import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { findElementById, flattenElements, getActivePage } from "../../_host";
import { buildSceneBrief } from "../../_shared/agent-core/brief";
import { printElementsToFlatDsl } from "../../_shared/agent-core/flat-dsl";
import { inspectElement } from "../../_shared/agent-core/inspect";
import type { ContextStateSnapshot } from "./transcript";

const MAX_TRACKED_ELEMENTS = 240;
const MAX_EXTERNAL_DIFF_NODES = 8;

function fnv1a(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return (h >>> 0).toString(36);
}

export function computeDocSignature(document: DesignDocument): string {
  return fnv1a(JSON.stringify(document));
}

function computePageElementHashes(doc: DesignDocument): Record<string, string> | undefined {
  const page = getActivePage(doc);
  const flat = flattenElements(page.children ?? []);
  if (flat.length > MAX_TRACKED_ELEMENTS) return undefined;
  const map: Record<string, string> = {};
  for (const el of flat) {
    const shallow: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(el as unknown as Record<string, unknown>)) {
      if (k === "children") {
        shallow.childIds = Array.isArray(v) ? v.map((c) => (c as { id?: string })?.id ?? "") : [];
      } else {
        shallow[k] = v;
      }
    }
    map[el.id] = fnv1a(JSON.stringify(shallow));
  }
  return map;
}

export function buildSelectedDetails(
  doc: DesignDocument,
  selectedIds: readonly string[],
  maxItems = 4
): Array<Record<string, unknown>> {
  const activePage = getActivePage(doc);
  return [...selectedIds]
    .sort()
    .slice(0, maxItems)
    .map((id) => {
      const item = inspectElement(doc, id);
      if (!item) return null;
      let el = findElementById(activePage.children ?? [], id);
      if (!el) {
        for (const p of doc.pages ?? []) {
          el = findElementById(p.children ?? [], id);
          if (el) break;
        }
      }
      const dsl = el ? printElementsToFlatDsl([el], doc, { maxDepth: 2 }) : "";
      return {
        id: item.id,
        name: item.name,
        type: item.type,
        box: item.box,
        ...(item.flow ? { flow: item.flow } : {}),
        ...(item.instance ? { instance: item.instance } : {}),
        ...(dsl ? { dsl } : {})
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
}

export function buildTurnContext(
  context: PluginHostContext,
  selectedIds: ReadonlySet<string>
): string {
  const doc = context.docRef.current;
  const commentsDoc = context.comments?.getDocument();
  const viewport = context.getViewport?.() ?? null;
  const brief = buildSceneBrief(doc, {
    selectedIds,
    comments: commentsDoc,
    viewport,
    maxDepth: 2
  });

  const inspected = buildSelectedDetails(doc, [...selectedIds], 4);
  const activePage = getActivePage(doc);
  const topIds = new Set((activePage?.children ?? []).map((el) => el.id));
  const selectedTopLevelIds = [...selectedIds].filter((id) => topIds.has(id)).sort();

  return JSON.stringify({
    sceneBrief: brief,
    ...(inspected.length > 0 ? { selectedDetails: inspected } : {}),
    ...(selectedTopLevelIds.length >= 2 ? { selectedTopLevelFrames: selectedTopLevelIds } : {})
  });
}

export function computeContextState(
  context: PluginHostContext,
  selectedIds: ReadonlySet<string>,
  overrideDoc?: DesignDocument
): ContextStateSnapshot {
  const doc = overrideDoc ?? context.docRef.current;
  const commentsDoc = context.comments?.getDocument();
  const viewport = context.getViewport?.() ?? null;
  const brief = buildSceneBrief(doc, {
    selectedIds,
    comments: commentsDoc,
    viewport,
    maxDepth: 2
  });
  const activePage = getActivePage(doc);
  const sortedSel = [...selectedIds].sort();
  const elementsSig = computePageElementHashes(doc);
  return {
    lastAgentDocSig: computeDocSignature(doc),
    lastBriefPageId: activePage.id,
    lastReconSig: fnv1a(JSON.stringify(brief.recon)),
    lastOutlineSig: fnv1a(JSON.stringify(brief.outline)),
    lastSelectionSig: fnv1a(JSON.stringify(sortedSel)),
    lastCommentsSig: fnv1a(JSON.stringify(brief.openComments)),
    ...(brief.viewport ? { lastViewportSig: fnv1a(JSON.stringify(brief.viewport)) } : {}),
    ...(elementsSig ? { lastElementsSig: elementsSig } : {})
  };
}

export interface TurnContextUpdate {
  kind: "none" | "delta" | "canvas-delta" | "full";
  payload?: string;
  state: ContextStateSnapshot;
}

export function buildTurnContextUpdate(
  context: PluginHostContext,
  selectedIds: ReadonlySet<string>,
  prevState?: ContextStateSnapshot
): TurnContextUpdate {
  const doc = context.docRef.current;
  const commentsDoc = context.comments?.getDocument();
  const viewport = context.getViewport?.() ?? null;
  const brief = buildSceneBrief(doc, {
    selectedIds,
    comments: commentsDoc,
    viewport,
    maxDepth: 2
  });
  const activePage = getActivePage(doc);
  const sortedSel = [...selectedIds].sort();
  const elementsSig = computePageElementHashes(doc);
  const nextState: ContextStateSnapshot = {
    lastAgentDocSig: computeDocSignature(doc),
    lastBriefPageId: activePage.id,
    lastReconSig: fnv1a(JSON.stringify(brief.recon)),
    lastOutlineSig: fnv1a(JSON.stringify(brief.outline)),
    lastSelectionSig: fnv1a(JSON.stringify(sortedSel)),
    lastCommentsSig: fnv1a(JSON.stringify(brief.openComments)),
    ...(brief.viewport ? { lastViewportSig: fnv1a(JSON.stringify(brief.viewport)) } : {}),
    ...(elementsSig ? { lastElementsSig: elementsSig } : {})
  };

  if (!prevState || prevState.lastBriefPageId !== nextState.lastBriefPageId) {
    const inspected = buildSelectedDetails(doc, sortedSel, 4);
    const topIds = new Set((activePage?.children ?? []).map((el) => el.id));
    const selectedTopLevelIds = sortedSel.filter((id) => topIds.has(id));
    return {
      kind: "full",
      payload: JSON.stringify({
        sceneBrief: brief,
        ...(inspected.length > 0 ? { selectedDetails: inspected } : {}),
        ...(selectedTopLevelIds.length >= 2 ? { selectedTopLevelFrames: selectedTopLevelIds } : {})
      }),
      state: nextState
    };
  }

  const selChanged = prevState.lastSelectionSig !== nextState.lastSelectionSig;
  const commentsChanged = prevState.lastCommentsSig !== nextState.lastCommentsSig;
  const viewportChanged = prevState.lastViewportSig !== nextState.lastViewportSig;

  if (prevState.lastAgentDocSig === nextState.lastAgentDocSig) {
    if (!selChanged && !commentsChanged && !viewportChanged) {
      return { kind: "none", state: nextState };
    }
    const delta: Record<string, unknown> = { activePage: brief.activePage };
    if (selChanged) {
      delta.selection = brief.selection;
      const details = buildSelectedDetails(doc, sortedSel, 4);
      if (details.length > 0) delta.selectedDetails = details;
      const topIds = new Set((activePage?.children ?? []).map((el) => el.id));
      const selectedTopLevelIds = sortedSel.filter((id) => topIds.has(id));
      if (selectedTopLevelIds.length >= 2) delta.selectedTopLevelFrames = selectedTopLevelIds;
    }
    if (commentsChanged) delta.openComments = brief.openComments;
    if (viewportChanged && brief.viewport) delta.viewport = brief.viewport;
    return { kind: "delta", payload: JSON.stringify(delta), state: nextState };
  }

  if (prevState.lastElementsSig && elementsSig) {
    const added: string[] = [];
    const removed: string[] = [];
    const modified: string[] = [];
    for (const [id, hash] of Object.entries(elementsSig)) {
      const old = prevState.lastElementsSig[id];
      if (!old) added.push(id);
      else if (old !== hash) modified.push(id);
    }
    for (const id of Object.keys(prevState.lastElementsSig)) {
      if (!(id in elementsSig)) removed.push(id);
    }
    const totalChanged = added.length + removed.length + modified.length;
    if (totalChanged > 0 && totalChanged <= MAX_EXTERNAL_DIFF_NODES) {
      const reconChanged = prevState.lastReconSig !== nextState.lastReconSig;
      const focusIds = [...new Set([...sortedSel.filter((id) => modified.includes(id) || added.includes(id)), ...modified, ...added])].slice(0, 3);
      const changedDetails = buildSelectedDetails(doc, focusIds, 3);
      const canvasDelta: Record<string, unknown> = {
        activePage: brief.activePage,
        externalDiff: {
          ...(added.length > 0 ? { added } : {}),
          ...(modified.length > 0 ? { modified } : {}),
          ...(removed.length > 0 ? { removed } : {})
        },
        ...(changedDetails.length > 0 ? { changedDetails } : {}),
        ...(reconChanged ? { reconDelta: brief.recon } : {}),
        ...(selChanged ? { selection: brief.selection } : {}),
        ...(commentsChanged ? { openComments: brief.openComments } : {}),
        ...(viewportChanged && brief.viewport ? { viewport: brief.viewport } : {})
      };
      return { kind: "canvas-delta", payload: JSON.stringify(canvasDelta), state: nextState };
    }
  }

  const inspected = buildSelectedDetails(doc, sortedSel, 4);
  const topIds = new Set((activePage?.children ?? []).map((el) => el.id));
  const selectedTopLevelIds = sortedSel.filter((id) => topIds.has(id));
  return {
    kind: "full",
    payload: JSON.stringify({
      sceneBrief: brief,
      ...(inspected.length > 0 ? { selectedDetails: inspected } : {}),
      ...(selectedTopLevelIds.length >= 2 ? { selectedTopLevelFrames: selectedTopLevelIds } : {})
    }),
    state: nextState
  };
}
