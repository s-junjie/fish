import type { DesignDocument } from "../../../../core/dsl/types";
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
import { str, type OpOutcome } from "./op-primitives";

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
  const next = setVariantValue(named, ensured.set.id, targetId, property, value);
  if (!next) {
    return { doc, outcome: { op, ok: false, detail: `could not set ${property}=${value}`, id: targetId } };
  }
  return { doc: next, outcome: { op, ok: true, detail: `set variant ${property}=${value}`, id: targetId } };
}

const SCRIPT_VARIANT_LABELS: VariantLabels = {
  property: (n) => `Property ${n}`,
  firstValue: "Default",
  nthValue: (n) => `Variant ${n}`
};
