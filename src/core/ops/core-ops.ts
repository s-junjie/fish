import type { ComponentElement, DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { resolveInstanceSelection, type InstanceSelection } from "../interactions/instance-resolve";
import {
  findElementById,
  findParentById,
  isContainer,
  mapElements,
  removeElementFromTree
} from "../geometry/tree-ops";
import { variantName } from "../interactions/variant-naming";
import { layoutOf } from "../dsl/layout-flat";
import { canonicalKey, type NormalizationRepair } from "../dsl/normalize/shared";
import { collectVariables, hasVarCallInValue, resolveValueTokens } from "../dsl/normalize/resolve-values";
import { applyTokenShorthandsToElement, createTokenVarResolver } from "../dsl/normalize/token-shorthand";
import {
  CSS_PATCH_SPELLINGS,
  STRING_LENGTH_AXES,
  hasTokenRef,
  normalizePatchedElement,
  parentBoxOf,
  patchDerivedClone,
  preparePatch,
  unknownAuthoredKey
} from "./patch-props";
import { placeElement } from "./placement";
import { isObj, mintId, str, type OpOutcome } from "./op-primitives";
import { scaleElementGeometry } from "../geometry/scale-geometry";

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

function needsNormalization(el: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(el)) {
    const canon = canonicalKey(key);
    if (CSS_PATCH_SPELLINGS.has(canon)) return true;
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
  if (!canon.has("width") && !canon.has("height")) return after;
  if (!(before.width > 0 && before.height > 0)) return after;
  if (!(after.width > 0 && after.height > 0)) return after;
  return scaleElementGeometry(after, after.width / before.width, after.height / before.height);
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
    const result = applyOne(current, ops[index], extra);
    current = result.doc;
    outcomes.push({ index, ...result.outcome });
  }
  return { doc: current, outcomes, changed: current !== doc || outcomes.some((o) => o.ok) };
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
  if (targetId && !target && !derived) return fail(`no element with id "${targetId}"`, targetId);

  if (extra) {
    const handled = extra({ doc, els, op, targetId, target, derived, raw, commit, fail });
    if (handled) return handled;
  }

  switch (op) {
    case "patch": {
      if (!targetId) return fail("patch needs `targetId`");
      const props = raw.props;
      if (!isObj(props)) return fail("patch needs `props: { ... }`", targetId);
      if (derived) return patchDerivedClone(doc, derived, props);
      const unreadable = target ? unknownAuthoredKey(props, target.type) : null;
      if (unreadable) return fail(unreadable, targetId);
      const parent = targetId ? findParentById(els, targetId) : null;
      const parentLayout = parent ? (layoutOf(parent) ?? null) : null;
      const vars = collectVariables(doc.variables);
      const tokenRepairs: NormalizationRepair[] = [];
      const patched = mapElements(els, (el) => {
        if (el.id !== targetId) return el;
        const prepared = preparePatch(el, props);
        if (!prepared.css && props.network === undefined) {
          return scalePatchedPath(el, prepared.element as unknown as DesignElement, props);
        }
        return scalePatchedPath(
          el,
          normalizePatchedElement(prepared.element, parentLayout, vars, {
            tokens: doc.tokens,
            modes: doc,
            parentBox: parentBoxOf(parent, parentLayout),
            onRepair: (repair) => tokenRepairs.push(repair)
          }),
          props
        );
      });
      if (tokenRepairs.length > 0) return fail(tokenRepairs[0].message, targetId);
      let next = commit(patched);
      if (props.variantProperties && targetId) {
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
      return { doc: next, outcome: { op, ok: true, detail: `patched ${Object.keys(props).join(", ")}`, id: targetId } };
    }

    case "replace": {
      if (!targetId) return fail("replace needs `targetId`");
      const element = raw.element;
      if (!isObj(element)) return fail("replace needs `element: { ... }`", targetId);
      const unreadable = unknownAuthoredKey(element, str(element.type) ?? target?.type ?? "");
      if (unreadable) return fail(unreadable, targetId);
      if (derived) return refuseDerived(doc, op, derived);
      const parent = targetId ? findParentById(els, targetId) : null;
      const parentLayout = parent ? (layoutOf(parent) ?? null) : null;
      const vars = collectVariables(doc.variables);
      const tokenRepairs: NormalizationRepair[] = [];
      const replacement = normalizePatchedElement({ ...element, id: targetId }, parentLayout, vars, {
        tokens: doc.tokens,
        modes: doc,
        parentBox: parentBoxOf(parent, parentLayout),
        onRepair: (repair) => tokenRepairs.push(repair)
      });
      if (tokenRepairs.length > 0) return fail(tokenRepairs[0].message, targetId);
      const next = commit(mapElements(els, (el) => (el.id === targetId ? replacement : el)));
      return { doc: next, outcome: { op, ok: true, detail: "subtree replaced (id kept)", id: targetId } };
    }

    case "remove": {
      const ids = Array.isArray(raw.targetIds) ? raw.targetIds.filter((v): v is string => typeof v === "string") : targetId ? [targetId] : [];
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
      const unreadable = unknownAuthoredKey(element, str(element.type) ?? "");
      if (unreadable) return fail(unreadable);
      const id = str(element.id) ?? mintId("el");
      const parentId = str(raw.parentId);
      const parent = parentId ? findElementById(els, parentId) : null;
      if (parentId && !parent) {
        const parentDerived = resolveInstanceSelection(doc, parentId);
        return parentDerived
          ? refuseDerived(doc, op, parentDerived)
          : fail(`no element with id "${parentId}"`, parentId);
      }
      if (parent && !isContainer(parent)) {
        return fail(`"${parentId}" is a ${parent.type}; only a frame / component can take children`, parentId);
      }
      const vars = collectVariables(doc.variables);
      const baseEl = { ...element, id };
      const tokenRepairs: NormalizationRepair[] = [];
      const withTokens = applyTokenShorthandsToElement(baseEl, doc.tokens, doc, "/insert", tokenRepairs, vars);
      if (tokenRepairs.length > 0) return fail(tokenRepairs[0].message, id);
      const resolved = resolveValueTokens(withTokens, vars, createTokenVarResolver(doc.tokens, doc));
      if (resolved.unresolved.length > 0) {
        return fail(`"${resolved.unresolved[0].text}": no custom property (define it in "variables" or add a fallback)`, id);
      }
      const resolvedEl = resolved.value as Record<string, unknown>;
      const rawPlaced = placeElement(els, resolvedEl as unknown as DesignElement, raw.position, parentId);
      if (!rawPlaced) return fail(`insert: no container with id "${parentId}"`, parentId);
      const parentLayout = parent ? (layoutOf(parent) ?? null) : null;
      const hasCss = needsNormalization(rawPlaced as unknown as Record<string, unknown>);
      const placed = hasCss || withTokens !== baseEl || resolved.value !== withTokens
        ? normalizePatchedElement(rawPlaced as unknown as Record<string, unknown>, parentLayout, vars, {
            tokens: doc.tokens,
            modes: doc,
            parentBox: parentBoxOf(parent, parentLayout),
            onRepair: (repair) => tokenRepairs.push(repair)
          })
        : rawPlaced;
      if (tokenRepairs.length > 0) return fail(tokenRepairs[0].message, id);
      const withChild = parentId
        ? commit(mapElements(els, (el) => (el.id === parentId && isContainer(el) ? { ...el, children: [...(el.children ?? []), placed] } as DesignElement : el)))
        : commit([...els, placed]);
      return { doc: withChild, outcome: { op, ok: true, detail: parentId ? `inserted into ${parentId}` : "inserted at canvas level", id } };
    }

    default:
      return fail(`unknown op "${op}"`);
  }
}
