import type { DesignDocument, DesignElement } from "../../../../core/dsl/types";
import type { VariantLabels } from "../../../../core/interactions/component-variants";
import {
  addVariant,
  addVariantProperty,
  addVariantPropertyToSet,
  findElementById,
  getActivePage,
  mapElements,
  setVariantValue,
  updateActivePageElements
} from "../../../_host";
import { applyPatchOp } from "./core-ops";
import { isObj, str, type OpOutcome } from "./op-primitives";

interface ChildOverrideEntry {
  target: string;
  props: Record<string, unknown>;
}

function buildCloneIdMap(
  sourceChildren: readonly DesignElement[],
  clonedChildren: readonly DesignElement[],
  idMap: Map<string, string>,
  nameMap: Map<string, string[]>
): void {
  const len = Math.min(sourceChildren.length, clonedChildren.length);
  for (let i = 0; i < len; i += 1) {
    const src = sourceChildren[i];
    const dst = clonedChildren[i];
    idMap.set(src.id, dst.id);
    const name = (dst.name ?? "").trim();
    if (name) {
      const list = nameMap.get(name) ?? [];
      list.push(dst.id);
      nameMap.set(name, list);
    }
    const srcKids = (src as { children?: DesignElement[] }).children;
    const dstKids = (dst as { children?: DesignElement[] }).children;
    if (Array.isArray(srcKids) && Array.isArray(dstKids)) {
      buildCloneIdMap(srcKids, dstKids, idMap, nameMap);
    }
  }
}

function repointComponentReferences(doc: DesignDocument, oldId: string, newId: string): DesignDocument {
  if (oldId === newId || !Array.isArray(doc.pages)) return doc;
  let changed = false;
  const pages = doc.pages.map((page) => {
    let pageChanged = false;
    const children = mapElements(page.children ?? [], (el) => {
      if (el.type !== "instance") return el;
      let nextInst: typeof el | null = null;
      if (el.componentId === oldId) {
        nextInst = { ...el, componentId: newId };
      }
      if (
        Array.isArray(el.overrides) &&
        el.overrides.some((ov) => (ov.property as string) === "componentId" && ov.value === oldId)
      ) {
        const nextOverrides = el.overrides.map((ov) =>
          (ov.property as string) === "componentId" && ov.value === oldId ? { ...ov, value: newId } : ov
        );
        nextInst = { ...(nextInst ?? el), overrides: nextOverrides };
      }
      if (nextInst) {
        pageChanged = true;
        return nextInst;
      }
      return el;
    });
    if (!pageChanged) return page;
    changed = true;
    return { ...page, children };
  });
  return changed ? { ...doc, pages } : doc;
}

function resolveDirectVariantChild(
  segment: string,
  variantChildren: DesignElement[],
  idMap: ReadonlyMap<string, string>,
  nameMap: ReadonlyMap<string, string[]>
): string | undefined {
  const clean = segment.trim().replace(/^#/, "");
  const mapped = idMap.get(clean);
  if (mapped) return mapped;
  if (findElementById(variantChildren, clean)) return clean;
  const byName = nameMap.get(clean);
  if (byName && byName.length === 1) return byName[0];
  return undefined;
}

function applyVariantBodyPatches(
  doc: DesignDocument,
  op: string,
  variantId: string,
  raw: Record<string, unknown>,
  sourceChildren?: readonly DesignElement[]
): { ok: true; doc: DesignDocument } | { ok: false; outcome: Omit<OpOutcome, "index"> } {
  let nextDoc = doc;
  if (isObj(raw.props) && Object.keys(raw.props).length > 0) {
    const patched = applyPatchOp(nextDoc, variantId, raw.props);
    if (!patched.outcome.ok) {
      return { ok: false, outcome: { op, ok: false, detail: patched.outcome.detail, id: variantId } };
    }
    nextDoc = patched.doc;
  }
  const childOverrides = Array.isArray(raw.childOverrides)
    ? (raw.childOverrides as ChildOverrideEntry[]).filter((e) => isObj(e) && typeof e.target === "string" && isObj(e.props))
    : [];
  if (childOverrides.length === 0) return { ok: true, doc: nextDoc };

  const variantEl = findElementById(getActivePage(nextDoc).children, variantId);
  const variantChildren = (variantEl as { children?: DesignElement[] } | null)?.children ?? [];
  const idMap = new Map<string, string>();
  const nameMap = new Map<string, string[]>();
  if (sourceChildren && sourceChildren.length > 0) {
    buildCloneIdMap(sourceChildren, variantChildren, idMap, nameMap);
  } else {
    buildCloneIdMap(variantChildren, variantChildren, idMap, nameMap);
  }

  for (const entry of childOverrides) {
    const cleanTarget = entry.target.trim().replace(/^#/, "");
    const segments = cleanTarget.includes("/")
      ? cleanTarget.split("/").map((s) => s.trim().replace(/^#/, "")).filter(Boolean)
      : [cleanTarget];
    const headId = resolveDirectVariantChild(segments[0] ?? "", variantChildren, idMap, nameMap);
    if (!headId) {
      return {
        ok: false,
        outcome: {
          op,
          ok: false,
          detail: `override target "${cleanTarget}" not found inside variant "${variantId}"`,
          id: variantId
        }
      };
    }
    const rest = segments.slice(1);
    const primaryTarget = rest.length > 0 ? `${headId}_${rest.join("_")}` : headId;
    let patched = applyPatchOp(nextDoc, primaryTarget, entry.props);
    if (!patched.outcome.ok && rest.length > 1) {
      const slashTarget = `${headId}_${rest.join("/")}`;
      const fallback = applyPatchOp(nextDoc, slashTarget, entry.props);
      if (fallback.outcome.ok) patched = fallback;
    }
    if (!patched.outcome.ok) {
      return {
        ok: false,
        outcome: {
          op,
          ok: false,
          detail: `override "${cleanTarget}" in variant "${variantId}": ${patched.outcome.detail}`,
          id: primaryTarget
        }
      };
    }
    nextDoc = patched.doc;
  }
  return { ok: true, doc: nextDoc };
}

export function applyComponentIntent(
  doc: DesignDocument,
  op: string,
  targetId: string | undefined,
  raw: Record<string, unknown>
): { doc: DesignDocument; outcome: Omit<OpOutcome, "index"> } | null {
  if (op !== "make-variant" && op !== "add-variant") return null;
  if (!targetId) {
    return { doc, outcome: { op, ok: false, detail: `${op} needs \`targetId\`` } };
  }

  if (op === "add-variant") {
    const property = str(raw.property);
    const sourceEl = findElementById(getActivePage(doc).children, targetId);
    const sourceChildren = (sourceEl as { children?: DesignElement[] } | null)?.children ?? [];
    const added = addVariant(doc, targetId, SCRIPT_VARIANT_LABELS, property);
    if (!added.variant) {
      return {
        doc,
        outcome: {
          op,
          ok: false,
          detail: `"${targetId}" is not a variant of a set, or its set declares no properties`,
          id: targetId
        }
      };
    }
    let nextDoc = added.doc;
    let variantId = added.variant.id;
    let variantDisplayName = added.variant.name;
    const desiredId = str(raw.id)?.trim();
    if (desiredId && desiredId !== variantId) {
      if (findElementById(getActivePage(nextDoc).children, desiredId)) {
        return { doc, outcome: { op, ok: false, detail: `variant id "${desiredId}" already exists`, id: desiredId } };
      }
      nextDoc = updateActivePageElements(
        nextDoc,
        mapElements(getActivePage(nextDoc).children, (el) => (el.id === variantId ? { ...el, id: desiredId } : el))
      );
      variantId = desiredId;
    }
    const desiredValue = str(raw.value)?.trim();
    if (property && desiredValue) {
      const setEl = getActivePage(nextDoc).children.find(
        (el) => el.type === "componentSet" && (el.children ?? []).some((c) => c.id === variantId)
      );
      if (setEl) {
        const updated = setVariantValue(nextDoc, setEl.id, variantId, property, desiredValue);
        if (updated) {
          nextDoc = updated;
          const renamed = findElementById(getActivePage(nextDoc).children, variantId);
          if (renamed?.name) variantDisplayName = renamed.name;
        }
      }
    }
    const patchedBody = applyVariantBodyPatches(nextDoc, op, variantId, raw, sourceChildren);
    if (!patchedBody.ok) return { doc, outcome: patchedBody.outcome };
    nextDoc = patchedBody.doc;
    return {
      doc: nextDoc,
      outcome: {
        op,
        ok: true,
        detail: `added variant ${variantDisplayName} (${variantId})`,
        id: variantId
      }
    };
  }

  const property = str(raw.property) ?? str(raw.axis);
  const value = str(raw.value);
  if (!property || !value) {
    return {
      doc,
      outcome: { op, ok: false, detail: "make-variant needs `property` and `value`", id: targetId }
    };
  }
  const ensured = addVariantProperty(doc, targetId, SCRIPT_VARIANT_LABELS, property);
  if (!ensured.set) {
    return {
      doc,
      outcome: { op, ok: false, detail: `"${targetId}" is not a component`, id: targetId }
    };
  }
  const named = ensured.property === property
    ? ensured.doc
    : addVariantPropertyToSet(ensured.doc, ensured.set.id, SCRIPT_VARIANT_LABELS, property).doc;
  let nextDoc = setVariantValue(named, ensured.set.id, targetId, property, value);
  if (!nextDoc) {
    return { doc, outcome: { op, ok: false, detail: `could not set ${property}=${value}`, id: targetId } };
  }
  let variantId = targetId;
  const desiredId = str(raw.id)?.trim();
  if (desiredId && desiredId !== variantId) {
    if (findElementById(getActivePage(nextDoc).children, desiredId)) {
      return { doc, outcome: { op, ok: false, detail: `variant id "${desiredId}" already exists`, id: desiredId } };
    }
    const previousId = variantId;
    nextDoc = updateActivePageElements(
      nextDoc,
      mapElements(getActivePage(nextDoc).children, (el) => (el.id === previousId ? { ...el, id: desiredId } : el))
    );
    nextDoc = repointComponentReferences(nextDoc, previousId, desiredId);
    variantId = desiredId;
  }
  const patchedBody = applyVariantBodyPatches(nextDoc, op, variantId, raw);
  if (!patchedBody.ok) return { doc, outcome: patchedBody.outcome };
  nextDoc = patchedBody.doc;
  return { doc: nextDoc, outcome: { op, ok: true, detail: `set variant ${property}=${value}`, id: variantId } };
}

const SCRIPT_VARIANT_LABELS: VariantLabels = {
  property: (n) => `Property ${n}`,
  firstValue: "Default",
  nthValue: (n) => `Variant ${n}`
};
