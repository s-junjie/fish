import type { CodeModuleDef, ContainerElement, DesignDocument, DesignElement, Page } from "../../../core/dsl/types";
import type { AgentScope } from "../../../core/plugins/plugin-contract";
import {
  collectDescendantIds,
  deepEqual,
  findElementById,
  findPage,
  isContainer,
  relayoutDocumentTree,
  syncDocumentBindings
} from "../../_host";
import { diffDocuments, type DocumentDiffResult } from "../../_shared/agent-core/diff";
import { canonicalizeDocForDiff } from "./sandbox-commit";

export interface ScopedNodeLocation {
  pageId: string;
  parentId: string | null;
  index: number;
  node: DesignElement;
}

export interface ScopedPatchReceipt {
  id: string;
  pageId: string;
  targetId?: string;
  isNewElement?: boolean;
  added: ScopedNodeLocation[];
  modified: Array<{ pageId: string; id: string; before: DesignElement; after: DesignElement }>;
  removed: ScopedNodeLocation[];
  pagesAdded?: Page[];
  pagesRemoved?: Array<{ index: number; page: Page }>;
  tokensChanged?: { before: DesignDocument["tokens"]; after: DesignDocument["tokens"] };
  stylesChanged?: { before: DesignDocument["styles"]; after: DesignDocument["styles"] };
  codeModulesChanged?: { before: DesignDocument["codeModules"]; after: DesignDocument["codeModules"] };
  undone?: boolean;
}

function cloneNode<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

function indexTree(
  children: readonly DesignElement[],
  pageId: string,
  parentId: string | null,
  out: Map<string, ScopedNodeLocation>
): void {
  for (let i = 0; i < children.length; i += 1) {
    const el = children[i];
    out.set(el.id, { pageId, parentId, index: i, node: el });
    if (isContainer(el) && el.children.length > 0) {
      indexTree(el.children, pageId, el.id, out);
    }
  }
}

function indexDoc(doc: DesignDocument): Map<string, ScopedNodeLocation> {
  const map = new Map<string, ScopedNodeLocation>();
  for (const page of doc.pages) {
    indexTree(page.children ?? [], page.id, null, map);
  }
  return map;
}

function replaceInChildren(
  children: readonly DesignElement[],
  targetId: string,
  replacement: DesignElement
): { next: DesignElement[]; replaced: boolean } {
  let replaced = false;
  const next = children.map((el) => {
    if (el.id === targetId) {
      replaced = true;
      return replacement;
    }
    if (isContainer(el) && el.children.length > 0) {
      const sub = replaceInChildren(el.children, targetId, replacement);
      if (sub.replaced) {
        replaced = true;
        return { ...el, children: sub.next } as ContainerElement;
      }
    }
    return el;
  });
  return { next, replaced };
}

function removeInChildren(children: readonly DesignElement[], ids: ReadonlySet<string>): DesignElement[] {
  const out: DesignElement[] = [];
  for (const el of children) {
    if (ids.has(el.id)) continue;
    if (isContainer(el) && el.children.length > 0) {
      const nextKids = removeInChildren(el.children, ids);
      out.push(nextKids === el.children ? el : ({ ...el, children: nextKids } as ContainerElement));
    } else {
      out.push(el);
    }
  }
  return out;
}

function insertAtLocation(page: Page, loc: ScopedNodeLocation): Page {
  if (findElementById(page.children ?? [], loc.node.id)) return page;
  const cloned = cloneNode(loc.node);
  if (!loc.parentId) {
    const next = [...page.children];
    const idx = Math.max(0, Math.min(loc.index, next.length));
    next.splice(idx, 0, cloned);
    return { ...page, children: next };
  }
  let inserted = false;
  const walk = (els: readonly DesignElement[]): DesignElement[] =>
    els.map((el) => {
      if (el.id === loc.parentId && isContainer(el)) {
        inserted = true;
        const nextKids = [...el.children];
        const idx = Math.max(0, Math.min(loc.index, nextKids.length));
        nextKids.splice(idx, 0, cloned);
        return { ...el, children: nextKids } as ContainerElement;
      }
      if (isContainer(el) && el.children.length > 0) {
        const sub = walk(el.children);
        if (inserted) return { ...el, children: sub } as ContainerElement;
      }
      return el;
    });
  const updated = walk(page.children ?? []);
  if (inserted) return { ...page, children: updated };
  return { ...page, children: [...page.children, cloned] };
}

function shallowElementDiffers(a: DesignElement, b: DesignElement): boolean {
  const aRec = { ...(a as unknown as Record<string, unknown>) };
  const bRec = { ...(b as unknown as Record<string, unknown>) };
  delete aRec.children;
  delete bRec.children;
  return !deepEqual(aRec, bRec);
}

function collectTopLevelRoots(
  locations: ReadonlyMap<string, ScopedNodeLocation>,
  ids: ReadonlySet<string>
): ScopedNodeLocation[] {
  const roots: ScopedNodeLocation[] = [];
  for (const id of ids) {
    const loc = locations.get(id);
    if (!loc) continue;
    if (loc.parentId && ids.has(loc.parentId)) continue;
    roots.push({ ...loc, node: cloneNode(loc.node) });
  }
  roots.sort((a, b) => a.index - b.index);
  return roots;
}

export function captureScopedReceipt(
  id: string,
  beforeDoc: DesignDocument,
  afterDoc: DesignDocument,
  diff?: DocumentDiffResult,
  targetId?: string,
  scope?: AgentScope
): ScopedPatchReceipt {
  const canonicalBefore = canonicalizeDocForDiff(beforeDoc);
  const canonicalAfter = canonicalizeDocForDiff(afterDoc);
  const resolvedDiff = diff ?? diffDocuments(canonicalBefore, canonicalAfter);
  const beforeIdx = indexDoc(canonicalBefore);
  const afterIdx = indexDoc(canonicalAfter);

  const beforePageIds = new Set(canonicalBefore.pages.map((p) => p.id));
  const afterPageIds = new Set(canonicalAfter.pages.map((p) => p.id));
  const pagesAdded = canonicalAfter.pages
    .filter((p) => !beforePageIds.has(p.id))
    .map((p) => cloneNode(p));
  const pagesRemoved = canonicalBefore.pages
    .map((p, index) => ({ index, page: p }))
    .filter((entry) => !afterPageIds.has(entry.page.id))
    .map((entry) => ({ index: entry.index, page: cloneNode(entry.page) }));
  const addedPageIdSet = new Set(pagesAdded.map((p) => p.id));
  const removedPageIdSet = new Set(pagesRemoved.map((p) => p.page.id));

  const addedIds = new Set(
    resolvedDiff.elements.added.filter((e) => !addedPageIdSet.has(e.pageId)).map((e) => e.id)
  );
  const removedIds = new Set(
    resolvedDiff.elements.removed.filter((e) => !removedPageIdSet.has(e.pageId)).map((e) => e.id)
  );
  const added = collectTopLevelRoots(afterIdx, addedIds);
  const removed = collectTopLevelRoots(beforeIdx, removedIds);

  const modified: ScopedPatchReceipt["modified"] = [];
  for (const entry of resolvedDiff.elements.modified) {
    if (addedIds.has(entry.id) || removedIds.has(entry.id)) continue;
    if (addedPageIdSet.has(entry.pageId) || removedPageIdSet.has(entry.pageId)) continue;
    const bLoc = beforeIdx.get(entry.id);
    const aLoc = afterIdx.get(entry.id);
    if (!bLoc || !aLoc) continue;
    if (!shallowElementDiffers(bLoc.node, aLoc.node)) continue;
    modified.push({
      pageId: aLoc.pageId,
      id: entry.id,
      before: cloneNode(bLoc.node),
      after: cloneNode(aLoc.node)
    });
  }

  const tokensDiffer = !deepEqual(canonicalBefore.tokens ?? [], canonicalAfter.tokens ?? []);
  const stylesDiffer = !deepEqual(canonicalBefore.styles ?? [], canonicalAfter.styles ?? []);
  const codeModulesDiffer = !deepEqual(canonicalBefore.codeModules ?? [], canonicalAfter.codeModules ?? []);

  const firstPageId =
    pagesAdded[0]?.id ??
    added[0]?.pageId ??
    modified[0]?.pageId ??
    removed[0]?.pageId ??
    canonicalAfter.activePageId;

  const isNewElement = Boolean(
    targetId && added.some((a) => a.node.id === targetId) && !beforeIdx.has(targetId)
  );

  const raw: ScopedPatchReceipt = {
    id,
    pageId: firstPageId,
    ...(targetId ? { targetId } : {}),
    ...(isNewElement ? { isNewElement: true } : {}),
    added,
    modified,
    removed,
    ...(pagesAdded.length > 0 ? { pagesAdded } : {}),
    ...(pagesRemoved.length > 0 ? { pagesRemoved } : {}),
    ...(tokensDiffer
      ? { tokensChanged: { before: cloneNode(canonicalBefore.tokens), after: cloneNode(canonicalAfter.tokens) } }
      : {}),
    ...(stylesDiffer
      ? { stylesChanged: { before: cloneNode(canonicalBefore.styles), after: cloneNode(canonicalAfter.styles) } }
      : {}),
    ...(codeModulesDiffer
      ? { codeModulesChanged: { before: cloneNode(canonicalBefore.codeModules), after: cloneNode(canonicalAfter.codeModules) } }
      : {})
  };
  return scope ? filterReceiptByScope(raw, canonicalBefore, canonicalAfter, scope) : raw;
}

export function mergeScopedReceipts(id: string, receipts: readonly ScopedPatchReceipt[]): ScopedPatchReceipt | undefined {
  if (receipts.length === 0) return undefined;
  if (receipts.length === 1) return { ...receipts[0], id };

  const addedMap = new Map<string, ScopedNodeLocation>();
  const removedMap = new Map<string, ScopedNodeLocation>();
  const modMap = new Map<string, { pageId: string; id: string; before: DesignElement; after: DesignElement }>();
  const pagesAddedMap = new Map<string, Page>();
  const pagesRemovedMap = new Map<string, { index: number; page: Page }>();
  let tokensChanged: ScopedPatchReceipt["tokensChanged"];
  let stylesChanged: ScopedPatchReceipt["stylesChanged"];
  let codeModulesChanged: ScopedPatchReceipt["codeModulesChanged"];

  for (const r of receipts) {
    for (const p of r.pagesAdded ?? []) {
      if (pagesRemovedMap.has(p.id)) {
        pagesRemovedMap.delete(p.id);
      } else {
        pagesAddedMap.set(p.id, cloneNode(p));
      }
    }
    for (const rp of r.pagesRemoved ?? []) {
      if (pagesAddedMap.has(rp.page.id)) {
        pagesAddedMap.delete(rp.page.id);
      } else if (!pagesRemovedMap.has(rp.page.id)) {
        pagesRemovedMap.set(rp.page.id, { index: rp.index, page: cloneNode(rp.page) });
      }
    }
    for (const a of r.added) {
      const k = `${a.pageId}:${a.node.id}`;
      if (removedMap.has(k)) {
        const orig = removedMap.get(k)!;
        removedMap.delete(k);
        modMap.set(k, { pageId: a.pageId, id: a.node.id, before: orig.node, after: cloneNode(a.node) });
      } else {
        addedMap.set(k, { ...a, node: cloneNode(a.node) });
      }
    }
    for (const m of r.modified) {
      const k = `${m.pageId}:${m.id}`;
      const addedPage = pagesAddedMap.get(m.pageId);
      if (addedPage) {
        const live = findElementById(addedPage.children, m.id);
        if (live) {
          const merged = applyNonChildProps(live, m.after);
          const replaced = replaceInChildren(addedPage.children, m.id, merged);
          if (replaced.replaced) pagesAddedMap.set(m.pageId, { ...addedPage, children: replaced.next });
        }
        continue;
      }
      const existingAdd = addedMap.get(k);
      if (existingAdd) {
        addedMap.set(k, { ...existingAdd, node: applyNonChildProps(existingAdd.node, m.after) });
        continue;
      }
      const existingMod = modMap.get(k);
      if (existingMod) {
        modMap.set(k, { ...existingMod, after: cloneNode(m.after) });
      } else {
        modMap.set(k, { pageId: m.pageId, id: m.id, before: cloneNode(m.before), after: cloneNode(m.after) });
      }
    }
    for (const rem of r.removed) {
      const k = `${rem.pageId}:${rem.node.id}`;
      if (addedMap.has(k)) {
        addedMap.delete(k);
      } else {
        const priorMod = modMap.get(k);
        modMap.delete(k);
        if (!removedMap.has(k)) {
          removedMap.set(k, priorMod ? { ...rem, node: priorMod.before } : { ...rem, node: cloneNode(rem.node) });
        }
      }
    }
    if (r.tokensChanged) {
      tokensChanged = tokensChanged
        ? { before: tokensChanged.before, after: cloneNode(r.tokensChanged.after) }
        : { before: cloneNode(r.tokensChanged.before), after: cloneNode(r.tokensChanged.after) };
    }
    if (r.stylesChanged) {
      stylesChanged = stylesChanged
        ? { before: stylesChanged.before, after: cloneNode(r.stylesChanged.after) }
        : { before: cloneNode(r.stylesChanged.before), after: cloneNode(r.stylesChanged.after) };
    }
    if (r.codeModulesChanged) {
      codeModulesChanged = codeModulesChanged
        ? { before: codeModulesChanged.before, after: cloneNode(r.codeModulesChanged.after) }
        : { before: cloneNode(r.codeModulesChanged.before), after: cloneNode(r.codeModulesChanged.after) };
    }
  }

  for (const [k, a] of [...addedMap.entries()]) {
    const addedPage = pagesAddedMap.get(a.pageId);
    if (addedPage) {
      pagesAddedMap.set(a.pageId, insertAtLocation(addedPage, a));
      addedMap.delete(k);
    }
  }

  const pagesAdded = [...pagesAddedMap.values()];
  const pagesRemoved = [...pagesRemovedMap.values()];
  const added = [...addedMap.values()];
  const modified = [...modMap.values()];
  const removed = [...removedMap.values()];
  if (
    pagesAdded.length === 0 &&
    pagesRemoved.length === 0 &&
    added.length === 0 &&
    modified.length === 0 &&
    removed.length === 0 &&
    !tokensChanged &&
    !stylesChanged &&
    !codeModulesChanged
  ) {
    return undefined;
  }

  return {
    id,
    pageId: pagesAdded[0]?.id ?? added[0]?.pageId ?? modified[0]?.pageId ?? removed[0]?.pageId ?? receipts[0].pageId,
    added,
    modified,
    removed,
    ...(pagesAdded.length > 0 ? { pagesAdded } : {}),
    ...(pagesRemoved.length > 0 ? { pagesRemoved } : {}),
    ...(tokensChanged ? { tokensChanged } : {}),
    ...(stylesChanged ? { stylesChanged } : {}),
    ...(codeModulesChanged ? { codeModulesChanged } : {})
  };
}

function applyNonChildProps(live: DesignElement, desired: DesignElement): DesignElement {
  const next = { ...cloneNode(desired) } as DesignElement;
  if (isContainer(live) && isContainer(next)) {
    (next as ContainerElement).children = live.children;
  }
  return next;
}

function finalizeDoc(doc: DesignDocument): DesignDocument {
  const synced = syncDocumentBindings(doc);
  return {
    ...synced,
    pages: synced.pages.map((p) => ({ ...p, children: relayoutDocumentTree(p.children) }))
  };
}

function allowedScopeIds(doc: DesignDocument, scope: AgentScope): Set<string> | null {
  if (scope.kind !== "subtree") return null;
  const page = findPage(doc, scope.pageId);
  if (!page) return new Set([scope.elementId]);
  const el = findElementById(page.children ?? [], scope.elementId);
  if (!el) return new Set([scope.elementId]);
  return new Set([scope.elementId, ...collectDescendantIds(el)]);
}

function collectReferencedCodeIds(elements: readonly DesignElement[], out: Set<string>): void {
  for (const el of elements) {
    if (el.type === "code" && el.codeId) out.add(el.codeId);
    if (isContainer(el) && el.children.length > 0) collectReferencedCodeIds(el.children, out);
  }
}

function scopeCodeModulesChanged(
  changed: ScopedPatchReceipt["codeModulesChanged"],
  added: readonly ScopedNodeLocation[],
  modified: ReadonlyArray<{ after: DesignElement }>
): ScopedPatchReceipt["codeModulesChanged"] {
  if (!changed) return undefined;
  const codeIds = new Set<string>();
  collectReferencedCodeIds(added.map((a) => a.node), codeIds);
  collectReferencedCodeIds(modified.map((m) => m.after), codeIds);
  if (codeIds.size === 0) return undefined;
  const before = (changed.before ?? []).filter((m) => codeIds.has(m.id));
  const after = (changed.after ?? []).filter((m) => codeIds.has(m.id));
  if (deepEqual(before, after)) return undefined;
  return { before: cloneNode(before), after: cloneNode(after) };
}

function applyCodeModulesDelta(
  current: CodeModuleDef[] | undefined,
  from: CodeModuleDef[] | undefined,
  to: CodeModuleDef[] | undefined
): CodeModuleDef[] | undefined {
  const fromById = new Map((from ?? []).map((m) => [m.id, m]));
  const toById = new Map((to ?? []).map((m) => [m.id, m]));
  const next = (current ?? []).filter((m) => !(fromById.has(m.id) && !toById.has(m.id)));
  const idxById = new Map(next.map((m, i) => [m.id, i]));
  for (const mod of to ?? []) {
    const prev = fromById.get(mod.id);
    if (prev && deepEqual(prev, mod)) continue;
    const cloned = cloneNode(mod);
    const existingIdx = idxById.get(mod.id);
    if (existingIdx !== undefined) next[existingIdx] = cloned;
    else {
      idxById.set(mod.id, next.length);
      next.push(cloned);
    }
  }
  return next.length > 0 ? next : undefined;
}

function filterReceiptByScope(
  receipt: ScopedPatchReceipt,
  beforeDoc: DesignDocument,
  afterDoc: DesignDocument,
  scope?: AgentScope
): ScopedPatchReceipt {
  if (!scope || scope.kind === "global") return receipt;
  if (scope.kind === "new_slot") {
    const added = receipt.added.filter((loc) => loc.pageId === scope.pageId);
    return {
      ...receipt,
      added,
      modified: [],
      removed: [],
      pagesAdded: undefined,
      pagesRemoved: undefined,
      tokensChanged: undefined,
      stylesChanged: undefined,
      codeModulesChanged: scopeCodeModulesChanged(receipt.codeModulesChanged, added, [])
    };
  }
  const allowedBefore = allowedScopeIds(beforeDoc, scope) ?? new Set<string>();
  const allowedAfter = allowedScopeIds(afterDoc, scope) ?? new Set<string>();
  const inScope = (id: string, parentId?: string | null) =>
    allowedBefore.has(id) ||
    allowedAfter.has(id) ||
    Boolean(parentId && (allowedBefore.has(parentId) || allowedAfter.has(parentId)));
  const added = receipt.added.filter((loc) => loc.pageId === scope.pageId && inScope(loc.node.id, loc.parentId));
  const modified = receipt.modified.filter((m) => m.pageId === scope.pageId && inScope(m.id));
  return {
    ...receipt,
    added,
    modified,
    removed: receipt.removed.filter((loc) => loc.pageId === scope.pageId && inScope(loc.node.id, loc.parentId)),
    pagesAdded: undefined,
    pagesRemoved: undefined,
    tokensChanged: undefined,
    stylesChanged: undefined,
    codeModulesChanged: scopeCodeModulesChanged(receipt.codeModulesChanged, added, modified)
  };
}

export function rebaseScopedDoc(
  latestDoc: DesignDocument,
  beforeDoc: DesignDocument,
  afterDoc: DesignDocument,
  scope?: AgentScope
): DesignDocument {
  if (latestDoc === beforeDoc) return afterDoc;
  if (scope?.kind === "global") return afterDoc;

  const canonicalBefore = canonicalizeDocForDiff(beforeDoc);
  const canonicalAfter = canonicalizeDocForDiff(afterDoc);
  const diff = diffDocuments(canonicalBefore, canonicalAfter);
  const rawReceipt = captureScopedReceipt("rebase", canonicalBefore, canonicalAfter, diff);
  const receipt = filterReceiptByScope(rawReceipt, canonicalBefore, canonicalAfter, scope);

  const beforePageIds = new Set(canonicalBefore.pages.map((p) => p.id));
  const afterPageById = new Map(afterDoc.pages.map((p) => [p.id, p]));
  let nextDoc: DesignDocument = applyReceiptDirection(latestDoc, receipt, "forward");

  if (!scope) {
    for (const p of afterDoc.pages) {
      if (!beforePageIds.has(p.id) && !nextDoc.pages.some((lp) => lp.id === p.id)) {
        nextDoc = { ...nextDoc, pages: [...nextDoc.pages, cloneNode(p)] };
      }
    }
    const removedPageIds = new Set(diff.pages.removed);
    if (removedPageIds.size > 0 && nextDoc.pages.length > removedPageIds.size) {
      nextDoc = { ...nextDoc, pages: nextDoc.pages.filter((p) => !removedPageIds.has(p.id)) };
    }
    for (const modPageId of diff.pages.modified) {
      const src = afterPageById.get(modPageId);
      if (!src) continue;
      nextDoc = {
        ...nextDoc,
        pages: nextDoc.pages.map((p) =>
          p.id === modPageId ? { ...p, name: src.name, background: src.background } : p
        )
      };
    }
  }

  return finalizeDoc(nextDoc);
}

function applyReceiptDirection(
  latestDoc: DesignDocument,
  receipt: ScopedPatchReceipt,
  direction: "forward" | "backward"
): DesignDocument {
  const removeIdsByPage = new Map<string, Set<string>>();
  const addByPage = new Map<string, ScopedNodeLocation[]>();
  const modByPage = new Map<string, Array<{ id: string; desired: DesignElement }>>();

  const pushRemove = (pageId: string, id: string) => {
    let set = removeIdsByPage.get(pageId);
    if (!set) {
      set = new Set();
      removeIdsByPage.set(pageId, set);
    }
    set.add(id);
  };
  const pushAdd = (loc: ScopedNodeLocation) => {
    let arr = addByPage.get(loc.pageId);
    if (!arr) {
      arr = [];
      addByPage.set(loc.pageId, arr);
    }
    arr.push(loc);
  };
  const pushMod = (pageId: string, id: string, desired: DesignElement) => {
    let arr = modByPage.get(pageId);
    if (!arr) {
      arr = [];
      modByPage.set(pageId, arr);
    }
    arr.push({ id, desired });
  };

  if (direction === "forward") {
    for (const r of receipt.removed) pushRemove(r.pageId, r.node.id);
    for (const a of receipt.added) pushAdd(a);
    for (const m of receipt.modified) pushMod(m.pageId, m.id, m.after);
  } else {
    for (const a of receipt.added) pushRemove(a.pageId, a.node.id);
    for (const r of receipt.removed) pushAdd(r);
    for (const m of receipt.modified) pushMod(m.pageId, m.id, m.before);
  }

  let pages = latestDoc.pages.map((page) => {
    let nextPage = page;
    const remSet = removeIdsByPage.get(page.id);
    if (remSet && remSet.size > 0) {
      nextPage = { ...nextPage, children: removeInChildren(nextPage.children, remSet) };
    }
    const adds = addByPage.get(page.id);
    if (adds && adds.length > 0) {
      for (const loc of adds) nextPage = insertAtLocation(nextPage, loc);
    }
    const mods = modByPage.get(page.id);
    if (mods && mods.length > 0) {
      let children = nextPage.children;
      for (const mod of mods) {
        const live = findElementById(children, mod.id);
        if (!live) continue;
        const merged = applyNonChildProps(live, mod.desired);
        const res = replaceInChildren(children, mod.id, merged);
        if (res.replaced) children = res.next;
      }
      nextPage = { ...nextPage, children };
    }
    return nextPage;
  });

  if (direction === "forward") {
    for (const p of receipt.pagesAdded ?? []) {
      if (!pages.some((existing) => existing.id === p.id)) {
        pages = [...pages, cloneNode(p)];
      }
    }
    if (receipt.pagesRemoved && receipt.pagesRemoved.length > 0) {
      const remPageIds = new Set(receipt.pagesRemoved.map((r) => r.page.id));
      const kept = pages.filter((p) => !remPageIds.has(p.id));
      if (kept.length > 0) pages = kept;
    }
  } else {
    if (receipt.pagesAdded && receipt.pagesAdded.length > 0) {
      const addPageIds = new Set(receipt.pagesAdded.map((p) => p.id));
      const kept = pages.filter((p) => !addPageIds.has(p.id));
      if (kept.length > 0) pages = kept;
    }
    if (receipt.pagesRemoved && receipt.pagesRemoved.length > 0) {
      const sorted = [...receipt.pagesRemoved].sort((a, b) => a.index - b.index);
      for (const entry of sorted) {
        if (pages.some((existing) => existing.id === entry.page.id)) continue;
        const next = [...pages];
        const idx = Math.max(0, Math.min(entry.index, next.length));
        next.splice(idx, 0, cloneNode(entry.page));
        pages = next;
      }
    }
  }

  const activePageId = pages.some((p) => p.id === latestDoc.activePageId)
    ? latestDoc.activePageId
    : pages[0]?.id ?? latestDoc.activePageId;

  let nextDoc: DesignDocument = { ...latestDoc, activePageId, pages };
  if (receipt.tokensChanged) {
    nextDoc = {
      ...nextDoc,
      tokens: cloneNode(direction === "forward" ? receipt.tokensChanged.after : receipt.tokensChanged.before)
    };
  }
  if (receipt.stylesChanged) {
    nextDoc = {
      ...nextDoc,
      styles: cloneNode(direction === "forward" ? receipt.stylesChanged.after : receipt.stylesChanged.before)
    };
  }
  if (receipt.codeModulesChanged) {
    const codeModules = applyCodeModulesDelta(
      nextDoc.codeModules,
      direction === "forward" ? receipt.codeModulesChanged.before : receipt.codeModulesChanged.after,
      direction === "forward" ? receipt.codeModulesChanged.after : receipt.codeModulesChanged.before
    );
    if (codeModules) nextDoc = { ...nextDoc, codeModules };
    else {
      const rest = { ...nextDoc };
      delete rest.codeModules;
      nextDoc = rest;
    }
  }
  return nextDoc;
}

export function applyScopedUndo(latestDoc: DesignDocument, receipt: ScopedPatchReceipt): DesignDocument {
  return finalizeDoc(applyReceiptDirection(latestDoc, receipt, "backward"));
}

export function applyScopedRedo(latestDoc: DesignDocument, receipt: ScopedPatchReceipt): DesignDocument {
  return finalizeDoc(applyReceiptDirection(latestDoc, receipt, "forward"));
}

export function buildScopedCompareDoc(latestDoc: DesignDocument, receipt: ScopedPatchReceipt): DesignDocument {
  return applyScopedUndo(latestDoc, receipt);
}
