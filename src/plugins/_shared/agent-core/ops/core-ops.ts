import type { ComponentElement, DesignDocument, DesignElement, InstanceElement } from "../../../../core/dsl/types";
import type { InstanceSelection } from "../../../../core/interactions/instance-resolve";
import { canonicalKey, type NormalizationRepair } from "../../../../core/dsl/normalize/shared";
import { inferElementType, foldAuthoredElementAliases } from "../../../../core/dsl/normalize/element-aliases";
import { collectVariables, hasVarCallInValue, resolveValueTokens } from "../resolve-values";
import { applyTokenShorthandsToElement, createTokenVarResolver } from "../token-shorthand";
import {
  findElementById,
  findMasterComponent,
  findParentById,
  getActivePage,
  insertElementIntoContainer,
  isContainer,
  layoutOf,
  mapElements,
  removeElementFromTree,
  resolveInstanceChildren,
  resolveInstanceSelection,
  scaleElementGeometry,
  updateActivePageElements,
  variantName
} from "../../../_host";
import {
  CSS_PATCH_SPELLINGS,
  STRING_LENGTH_AXES,
  hasTokenRef,
  normalizePatchedElement,
  parentBoxOf,
  patchDerivedClone,
  preparePatch,
  unknownAuthoredKey,
  unknownAuthoredKeyInSubtree
} from "./patch-props";
import { placeElement } from "./placement";
import { isObj, mintId, num, str, type OpOutcome } from "./op-primitives";

export type { OpOutcome } from "./op-primitives";

export interface ApplyOpsResult {
  doc: DesignDocument;
  outcomes: OpOutcome[];
  changed: boolean;
}

export type OpStepResult = {
  doc: DesignDocument;
  outcome: Omit<OpOutcome, "index">;
};

export type OpHandler = (ctx: {
  doc: DesignDocument;
  els: DesignElement[];
  op: string;
  targetId: string | undefined;
  target: DesignElement | null;
  derived: InstanceSelection | null;
  raw: Record<string, unknown>;
  commit: (next: DesignElement[]) => DesignDocument;
  fail: (detail: string, id?: string) => OpStepResult;
}) => OpStepResult | null;

const EDGE_ANCHOR_KEYS: ReadonlySet<string> = new Set(["right", "bottom", "inset"]);

function needsNormalization(el: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(el)) {
    const canon = canonicalKey(key);
    if (CSS_PATCH_SPELLINGS.has(canon) || EDGE_ANCHOR_KEYS.has(canon)) return true;
    if (STRING_LENGTH_AXES.has(canon) && typeof value === "string") return true;
    if (hasTokenRef(value) || hasVarCallInValue(value)) return true;
  }
  const children = el.children;
  return Array.isArray(children) && children.some((child) => isObj(child) && needsNormalization(child));
}

function scalePatchedPath(before: DesignElement, after: DesignElement, props: Record<string, unknown>): DesignElement {
  if (before.type !== "path" || after.type !== "path") return after;
  const canon = new Set(Object.keys(props).map(canonicalKey));
  if (canon.has("d") || canon.has("path") || canon.has("path-data") || canon.has("network")) return after;
  if (!canon.has("width") && !canon.has("height") && !canon.has("size")) return after;
  if (!(before.width > 0 && before.height > 0)) return after;
  if (!(after.width > 0 && after.height > 0)) return after;
  return scaleElementGeometry(after, after.width / before.width, after.height / before.height);
}

function blockingTokenRepairs(repairs: readonly NormalizationRepair[]): NormalizationRepair[] {
  return repairs.filter((repair) => repair.severity !== "info");
}

function notableAdaptationNotes(repairs: readonly NormalizationRepair[]): string[] {
  const out: string[] = [];
  for (const r of repairs) {
    if (r.severity !== "info" || !r.message) continue;
    if (/folded|propagated|ignored on /i.test(r.message)) out.push(r.message);
  }
  return out;
}

export function refuseDerived(doc: DesignDocument, op: string, sel: InstanceSelection): OpStepResult {
  const id = sel.node.id;
  return {
    doc,
    outcome: {
      op,
      ok: false,
      detail: `"${id}" is a node inside instance "${sel.instanceId}", which is painted but never stored — ${op} cannot reach it; edit master "${sel.master.id}" or the instance itself`,
      id
    }
  };
}

export function runOps(doc: DesignDocument, input: unknown, extra?: OpHandler): ApplyOpsResult {
  const ops = Array.isArray(input)
    ? input
    : isObj(input) && Array.isArray(input.ops)
      ? input.ops
      : undefined;
  if (!ops) {
    return {
      doc,
      outcomes: [{ index: 0, op: "?", ok: false, detail: "ops must be an array, or { ops: [...] }" }],
      changed: false
    };
  }

  let current = doc;
  const outcomes: OpOutcome[] = [];
  for (let index = 0; index < ops.length; index += 1) {
    const rawOp = ops[index];
    try {
      const result = applyOne(current, rawOp, extra);
      current = result.doc;
      outcomes.push({ index, ...result.outcome });
    } catch (err) {
      const rec = isObj(rawOp) ? rawOp : {};
      const opName = str(rec.op) ?? "?";
      const opId = str(rec.targetId) ?? str(rec.id) ?? (isObj(rec.element) ? str(rec.element.id) : undefined);
      const detail = `${err instanceof Error ? err.message : String(err)} (op #${index}${opId ? `, id=${opId}` : ""})`;
      outcomes.push({ index, op: opName, ok: false, detail, ...(opId ? { id: opId } : {}) });
      return { doc, outcomes, changed: false };
    }
  }
  return { doc: current, outcomes, changed: current !== doc || outcomes.some((o) => o.ok) };
}

function foldAuthoredSubtree(el: Record<string, unknown>, path: string, repairs: NormalizationRepair[]): Record<string, unknown> {
  const type = ((typeof el.type === "string" ? el.type.trim() : "") || inferElementType(el) || "rect") as Parameters<typeof foldAuthoredElementAliases>[1];
  const folded = foldAuthoredElementAliases(el, type, path, repairs);
  const withType = typeof folded.type === "string" && folded.type.trim() ? folded : { ...folded, type };
  if (!Array.isArray(withType.children)) return withType;
  return {
    ...withType,
    children: withType.children.map((child, idx) =>
      isObj(child) ? foldAuthoredSubtree(child, `${path}/children/${idx}`, repairs) : child
    )
  };
}

function missingElementDetail(doc: DesignDocument, id: string): string {
  const active = getActivePage(doc);
  const pages = Array.isArray(doc.pages) ? doc.pages : [];
  for (const page of pages) {
    if (page.id === active.id) continue;
    if (findElementById(page.children, id)) {
      return `no element with id "${id}" on page "${active.name}" (found on page "${page.name}" — pass pageId: "${page.name}" or emit @page "${page.name}";)`;
    }
  }
  return `no element with id "${id}"`;
}

function resolveDerivedBySlotName(
  doc: DesignDocument,
  targetId: string
): { selection: InstanceSelection | null; hint?: string } {
  const els = getActivePage(doc).children;
  let bestInst: InstanceElement | null = null;
  const walkInstances = (list: readonly DesignElement[]) => {
    for (const el of list) {
      if (el.type === "instance" && targetId.startsWith(`${el.id}_`)) {
        if (!bestInst || el.id.length > bestInst.id.length) bestInst = el as InstanceElement;
      }
      if (isContainer(el) && el.children) walkInstances(el.children);
    }
  };
  walkInstances(els);
  if (!bestInst) return { selection: null };
  const inst = bestInst as InstanceElement;
  const master = findMasterComponent(doc, inst.componentId);
  if (!master) return { selection: null };
  const suffix = targetId.slice(inst.id.length + 1).trim();
  const suffixLower = suffix.toLowerCase();
  const resolved = resolveInstanceChildren(inst, master);
  const allClones: Array<{ cloneId: string; slotId: string; name: string; namePath: string }> = [];
  const collect = (list: readonly DesignElement[], prefixPath: string, parentNames: readonly string[]) => {
    for (const child of list) {
      const masterNodeId = (child as { __masterNodeId?: string }).__masterNodeId ?? child.id;
      const slotId = prefixPath ? `${prefixPath}/${masterNodeId}` : masterNodeId;
      const name = (child.name ?? "").trim();
      const nextNames = name ? [...parentNames, name] : [...parentNames];
      allClones.push({ cloneId: child.id, slotId, name, namePath: nextNames.join("/") });
      if (child.type === "instance") {
        const subMaster = findMasterComponent(doc, (child as InstanceElement).componentId);
        if (subMaster) collect(resolveInstanceChildren(child as InstanceElement, subMaster), slotId, nextNames);
      } else if (isContainer(child) && child.children) {
        collect(child.children, prefixPath, nextNames);
      }
    }
  };
  collect(resolved, "", []);
  const pathSegments = suffix.includes("/")
    ? suffix.split("/").map((s) => s.trim()).filter(Boolean)
    : null;
  const normalizedPath = pathSegments ? pathSegments.join("/") : "";
  const normalizedPathLower = normalizedPath.toLowerCase();
  let matches = allClones.filter((c) => c.name && c.name === suffix);
  if (matches.length !== 1 && pathSegments && pathSegments.length > 1) {
    const exactPath = allClones.filter((c) => c.namePath === normalizedPath || c.slotId === normalizedPath);
    if (exactPath.length === 1) {
      matches = exactPath;
    } else {
      const ciPath = allClones.filter(
        (c) => c.namePath.toLowerCase() === normalizedPathLower || c.slotId.toLowerCase() === normalizedPathLower
      );
      if (ciPath.length === 1) {
        matches = ciPath;
      } else {
        const suffixPath = allClones.filter((c) => c.namePath.toLowerCase().endsWith(`/${normalizedPathLower}`));
        if (suffixPath.length === 1) matches = suffixPath;
      }
    }
  }
  if (matches.length !== 1 && !pathSegments) {
    matches = allClones.filter((c) => c.name && c.name.toLowerCase() === suffixLower);
  }
  if (matches.length === 1) {
    const sel = resolveInstanceSelection(doc, matches[0].cloneId);
    if (sel) return { selection: sel };
  }
  const slotList = allClones
    .slice(0, 12)
    .map((c) => (c.name ? `${c.slotId} ("${c.name}")` : c.slotId))
    .join(", ");
  const suffixNote =
    matches.length > 1
      ? `ambiguous slot name "${suffix}" (${matches.length} matches) in instance "${inst.id}"`
      : `no slot "${suffix}" in instance "${inst.id}" (master "${master.id}")`;
  return {
    selection: null,
    hint: slotList ? `${suffixNote}. Available slots: ${slotList}` : suffixNote
  };
}

export function applyPatchOp(
  doc: DesignDocument,
  targetId: string,
  props: Record<string, unknown>,
  opts?: { allowNoop?: boolean; expectedChildren?: string[] }
): OpStepResult {
  const els = getActivePage(doc).children;
  const target = findElementById(els, targetId);
  let derived: InstanceSelection | null = !target ? resolveInstanceSelection(doc, targetId) : null;
  if (!target && !derived) {
    const byName = resolveDerivedBySlotName(doc, targetId);
    if (byName.selection) {
      derived = byName.selection;
    } else {
      return {
        doc,
        outcome: { op: "patch", ok: false, detail: byName.hint ?? missingElementDetail(doc, targetId), id: targetId }
      };
    }
  }
  if (derived) return patchDerivedClone(doc, derived, props, opts);
  if (opts?.expectedChildren && opts.expectedChildren.length > 0 && target) {
    const currentChildIds = isContainer(target) && Array.isArray(target.children) ? target.children.map((c) => c.id) : [];
    const sameOrder =
      currentChildIds.length === opts.expectedChildren.length &&
      currentChildIds.every((id, idx) => id === opts.expectedChildren![idx]);
    if (!sameOrder) {
      return {
        doc,
        outcome: {
          op: "patch",
          ok: false,
          detail: `"children" cannot be changed inside a patch block — use @move #child in #parent [at N]; to reparent or reorder existing elements`,
          id: targetId
        }
      };
    }
    if (Object.keys(props).length === 0) {
      return { doc, outcome: { op: "patch", ok: true, detail: "children already match (unchanged)", id: targetId } };
    }
  }
  const unreadable = target ? unknownAuthoredKey(props, target.type, { allowAssetFillPatch: true }) : null;
  if (unreadable) return { doc, outcome: { op: "patch", ok: false, detail: unreadable, id: targetId } };
  const propCanon = new Set(Object.keys(props).map(canonicalKey));
  if (
    propCanon.has("fills") &&
    (propCanon.has("fill") || propCanon.has("background") || propCanon.has("background-color"))
  ) {
    return {
      doc,
      outcome: {
        op: "patch",
        ok: false,
        detail: 'patch sets both "fills" and a colour alias ("background"/"fill") — keep one: "fills" replaces the whole stack',
        id: targetId
      }
    };
  }
  const parent = findParentById(els, targetId);
  const parentLayout = parent ? (layoutOf(parent) ?? null) : null;
  const vars = collectVariables(doc.variables);
  const tokenRepairs: NormalizationRepair[] = [];
  const patchNotes: string[] = [];
  const patched = mapElements(els, (el) => {
    if (el.id !== targetId) return el;
    const prepared = preparePatch(el, props);
    patchNotes.push(...prepared.notes);
    if (!prepared.css && props.network === undefined) {
      return scalePatchedPath(el, prepared.element as unknown as DesignElement, props);
    }
    return scalePatchedPath(
      el,
      normalizePatchedElement(prepared.element, parentLayout, vars, {
        tokens: doc.tokens,
        modes: doc,
        parentSizing: parent?.sizing ?? null,
        parentBox: parentBoxOf(parent, parentLayout),
        onRepair: (repair) => tokenRepairs.push(repair)
      }),
      props
    );
  });
  const blocking = blockingTokenRepairs(tokenRepairs);
  if (blocking.length > 0) {
    return { doc, outcome: { op: "patch", ok: false, detail: blocking[0].message, id: targetId } };
  }
  let next = updateActivePageElements(doc, patched);
  if (props.variantProperties) {
    const merged = findElementById(getActivePage(next).children, targetId);
    if (merged?.type === "component") {
      const coords = (merged as ComponentElement).variantProperties ?? {};
      const renamed = variantName(coords, merged.name ?? "");
      next = updateActivePageElements(
        next,
        mapElements(getActivePage(next).children, (el) =>
          el.id === targetId ? { ...el, name: renamed } : el
        )
      );
    }
  }
  const allNotes = [...patchNotes, ...notableAdaptationNotes(tokenRepairs)];
  return {
    doc: next,
    outcome: {
      op: "patch",
      ok: true,
      detail: `patched ${Object.keys(props).join(", ")}`,
      id: targetId,
      ...(allNotes.length > 0 ? { notes: allNotes } : {})
    }
  };
}

function applyOne(doc: DesignDocument, raw: unknown, extra?: OpHandler): OpStepResult {
  if (!isObj(raw)) return { doc, outcome: { op: "?", ok: false, detail: "op must be an object" } };
  const op = str(raw.op);
  if (!op) return { doc, outcome: { op: "?", ok: false, detail: "op is missing its `op` name" } };

  const els = getActivePage(doc).children;
  const commit = (next: DesignElement[]): DesignDocument => updateActivePageElements(doc, next);
  const fail = (detail: string, id?: string): OpStepResult => ({
    doc,
    outcome: { op, ok: false, detail, id }
  });
  const targetId = str(raw.targetId);
  const target = targetId ? findElementById(els, targetId) : null;
  const derived: InstanceSelection | null =
    targetId && !target ? resolveInstanceSelection(doc, targetId) : null;
  if (targetId && !target && !derived && op !== "replace" && op !== "patch") return fail(missingElementDetail(doc, targetId), targetId);

  if (extra) {
    const handled = extra({ doc, els, op, targetId, target, derived, raw, commit, fail });
    if (handled) return handled;
  }

  switch (op) {
    case "patch": {
      if (!targetId) return fail("patch needs `targetId`");
      const props = raw.props;
      if (!isObj(props)) return fail("patch needs `props: { ... }`", targetId);
      const expectedChildren = Array.isArray(raw.expectedChildren)
        ? raw.expectedChildren.filter((v): v is string => typeof v === "string" && Boolean(v))
        : undefined;
      return applyPatchOp(doc, targetId, props, {
        allowNoop: raw.allowNoop === true,
        ...(expectedChildren && expectedChildren.length > 0 ? { expectedChildren } : {})
      });
    }

    case "replace": {
      if (!targetId) return fail("replace needs `targetId`");
      const element = raw.element;
      if (!isObj(element)) return fail("replace needs `element: { ... }`", targetId);
      if (!target && !derived) {
        return applyOne(
          doc,
          {
            op: "insert",
            ...(raw.parentId !== undefined ? { parentId: raw.parentId } : {}),
            ...(raw.index !== undefined ? { index: raw.index } : {}),
            ...(raw.position !== undefined ? { position: raw.position } : {}),
            element: { ...element, id: targetId }
          },
          extra
        );
      }
      const unreadable = unknownAuthoredKeyInSubtree(element, str(element.type) ?? target?.type ?? "");
      if (unreadable) return fail(unreadable, targetId);
      if (derived) return refuseDerived(doc, op, derived);
      const parent = targetId ? findParentById(els, targetId) : null;
      const parentLayout = parent ? (layoutOf(parent) ?? null) : null;
      const vars = collectVariables(doc.variables);
      const tokenRepairs: NormalizationRepair[] = [];
      const replacement = normalizePatchedElement(foldAuthoredSubtree({ ...element, id: targetId }, "/replace", tokenRepairs), parentLayout, vars, {
        tokens: doc.tokens,
        modes: doc,
        parentSizing: parent?.sizing ?? null,
        parentBox: parentBoxOf(parent, parentLayout),
        onRepair: (repair) => tokenRepairs.push(repair)
      });
      const blockingReplace = blockingTokenRepairs(tokenRepairs);
      if (blockingReplace.length > 0) return fail(blockingReplace[0].message, targetId);
      const next = commit(mapElements(els, (el) => (el.id === targetId ? replacement : el)));
      return { doc: next, outcome: { op, ok: true, detail: "subtree replaced (id kept)", id: targetId } };
    }

    case "remove": {
      const singleId = targetId ?? str(raw.id);
      const ids = Array.isArray(raw.targetIds)
        ? raw.targetIds.filter((v): v is string => typeof v === "string")
        : singleId
          ? [singleId]
          : [];
      if (ids.length === 0) return fail("remove needs `targetIds: [...]`");
      let list = els;
      const removed: string[] = [];
      for (const id of ids) {
        const [nextList, gone] = removeElementFromTree(list, id);
        if (gone) removed.push(id);
        list = nextList;
      }
      const missing = ids.filter((id) => !removed.includes(id));
      const unreachable = missing
        .map((id) => resolveInstanceSelection(doc, id))
        .filter((n): n is InstanceSelection => Boolean(n));
      const nextDoc = removed.length > 0 ? commit(list) : doc;
      if (unreachable.length > 0) {
        const named = unreachable.map((s) => s.node.id).join(", ");
        const master = unreachable[0].master.id;
        return {
          doc: nextDoc,
          outcome: {
            op,
            ok: false,
            detail: `${removed.length > 0 ? `removed ${removed.join(", ")}; ` : ""}${named} ${unreachable.length === 1 ? "is" : "are"} inside instance "${unreachable[0].instanceId}", painted but never stored — remove cannot reach ${unreachable.length === 1 ? "it" : "them"}; edit master "${master}"`,
            id: unreachable[0].node.id
          }
        };
      }
      return {
        doc: nextDoc,
        outcome: {
          op,
          ok: removed.length > 0,
          detail: missing.length > 0 ? `removed ${removed.join(", ")}; not found: ${missing.join(", ")}` : `removed ${removed.join(", ")}`
        }
      };
    }

    case "insert": {
      const element = raw.element;
      if (!isObj(element)) return fail("insert needs `element: { ... }`");
      const rawType = str(element.type);
      const elType = rawType ?? inferElementType(element);
      if (!elType) return fail('insert needs `element.type` ("frame" | "text" | "rect" | "ellipse" | "path" | ...)');
      const unreadable = unknownAuthoredKeyInSubtree(element, elType);
      if (unreadable) return fail(unreadable);
      const id = str(element.id) ?? mintId("el");
      const rawParentId = str(raw.parentId);
      const activePageId = getActivePage(doc).id;
      const resolvedParent = rawParentId ? findElementById(els, rawParentId) : null;
      const isRootAlias =
        !resolvedParent && (rawParentId === "root" || rawParentId === "canvas" || rawParentId === activePageId);
      const parentId = isRootAlias ? undefined : rawParentId;
      const parent = parentId ? resolvedParent : null;
      if (parentId && !parent) {
        const parentDerived = resolveInstanceSelection(doc, parentId);
        return parentDerived
          ? refuseDerived(doc, op, parentDerived)
          : fail(missingElementDetail(doc, parentId), parentId);
      }
      if (parent && !isContainer(parent)) {
        return fail(`"${parentId}" is a ${parent.type}; only a frame / component can take children`, parentId);
      }
      const vars = collectVariables(doc.variables);
      const tokenRepairs: NormalizationRepair[] = [];
      const baseEl = foldAuthoredSubtree(rawType ? { ...element, id } : { ...element, id, type: elType }, "/insert", tokenRepairs);
      const withTokens = applyTokenShorthandsToElement(baseEl, doc.tokens, doc, "/insert", tokenRepairs, vars);
      const blockingInsert = blockingTokenRepairs(tokenRepairs);
      if (blockingInsert.length > 0) return fail(blockingInsert[0].message, id);
      const resolved = resolveValueTokens(withTokens, vars, createTokenVarResolver(doc.tokens, doc));
      if (resolved.unresolved.length > 0) {
        return fail(`"${resolved.unresolved[0].text}": no custom property (define it in :root as a token or in "variables", or write var(--name, fallback))`, id);
      }
      const resolvedEl = resolved.value as Record<string, unknown>;
      const rawPlaced = placeElement(els, resolvedEl as unknown as DesignElement, raw.position, parentId);
      if (!rawPlaced) return fail(`no container with id "${parentId}"`, parentId);
      const parentLayout = parent ? (layoutOf(parent) ?? null) : null;
      const hasCss = needsNormalization(rawPlaced as unknown as Record<string, unknown>);
      const placed = hasCss || withTokens !== baseEl || resolved.value !== withTokens
        ? normalizePatchedElement(rawPlaced as unknown as Record<string, unknown>, parentLayout, vars, {
            tokens: doc.tokens,
            modes: doc,
            parentSizing: parent?.sizing ?? null,
            parentBox: parentBoxOf(parent, parentLayout),
            onRepair: (repair) => tokenRepairs.push(repair)
          })
        : rawPlaced;
      const blockingPlaced = blockingTokenRepairs(tokenRepairs);
      if (blockingPlaced.length > 0) return fail(blockingPlaced[0].message, id);
      const rawIndex = num(raw.index);
      const insertIndex = rawIndex !== undefined ? Math.max(0, Math.floor(rawIndex)) : undefined;
      const withChild = commit(insertElementIntoContainer(els, placed, parentId, insertIndex));
      const insertNotes = notableAdaptationNotes(tokenRepairs);
      return {
        doc: withChild,
        outcome: {
          op,
          ok: true,
          detail: parentId ? `inserted into ${parentId}` : "inserted at canvas level",
          id,
          ...(insertNotes.length > 0 ? { notes: insertNotes } : {})
        }
      };
    }

    default:
      return fail(`unknown op "${op}"`);
  }
}
