import { getActivePage } from "../dsl/document-ops";
import type { DesignElement, DesignDocument } from "../dsl/types";
import { ELEMENT_TYPES } from "../dsl/schema-enums";
import { normalizeRuntimeDocument } from "../dsl/normalize/runtime-document";
import { normalizeElement } from "../dsl/normalize/element";
import { isPlainObject } from "../dsl/normalize/shared";
import { collectReferencedMasters } from "./clipboard-payload";
import { createId } from "../id";

const ELEMENT_TYPE_SET: ReadonlySet<string> = new Set(ELEMENT_TYPES);

export interface DslClipParseResult {
  elements: DesignElement[];
  masters?: DesignElement[];
  assets?: DesignDocument["assets"];
  styles?: DesignDocument["styles"];
  clipId: string;
}

function isLikelyElementObject(val: unknown): boolean {
  if (!isPlainObject(val)) return false;
  const obj = val as Record<string, unknown>;
  return typeof obj.type === "string" && ELEMENT_TYPE_SET.has(obj.type);
}

function normalizeElementList(rawList: unknown[]): DesignElement[] {
  const elements: DesignElement[] = [];
  const seenIds = new Set<string>();
  const repairs: any[] = [];

  rawList.forEach((raw, idx) => {
    const el = normalizeElement(raw, `/elements/${idx}`, idx, repairs, "el_", null, false, seenIds);
    if (el) elements.push(el);
  });

  return elements;
}

export function parseDslClipboardText(text: string): DslClipParseResult | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return null;
    if (!parsed.some(isLikelyElementObject)) return null;

    const elements = normalizeElementList(parsed);
    if (elements.length === 0) return null;

    return {
      elements,
      clipId: createId("clip")
    };
  }

  if (!isPlainObject(parsed)) return null;

  const obj = parsed as Record<string, unknown>;

  const hasDocSignals =
    typeof obj.$schema === "string" ||
    obj.docId !== undefined ||
    obj.version !== undefined ||
    Array.isArray(obj.pages) ||
    (Array.isArray(obj.elements) && (obj.canvas !== undefined || obj.name !== undefined || obj.id !== undefined));

  if (hasDocSignals) {
    try {
      const normalizedDoc = normalizeRuntimeDocument(obj).document;
      const docElements = getActivePage(normalizedDoc).children;

      if (docElements.length > 0) {
        const masters = collectReferencedMasters(normalizedDoc, docElements);
        return {
          elements: docElements,
          masters,
          assets: normalizedDoc.assets,
          styles: normalizedDoc.styles,
          clipId: createId("clip")
        };
      }
    } catch {
    }
  }

  if (Array.isArray(obj.elements) && obj.elements.length > 0 && obj.elements.some(isLikelyElementObject)) {
    const elements = normalizeElementList(obj.elements);
    if (elements.length > 0) {
      return {
        elements,
        clipId: createId("clip")
      };
    }
  }

  if (isLikelyElementObject(obj)) {
    const seenIds = new Set<string>();
    const repairs: any[] = [];
    const el = normalizeElement(obj, "/element", 0, repairs, "el_", null, false, seenIds);
    if (el) {
      return {
        elements: [el],
        clipId: createId("clip")
      };
    }
  }

  return null;
}
