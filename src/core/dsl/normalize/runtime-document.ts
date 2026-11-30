import type { DesignDocument } from "../types";
import { adoptTopLevelElements } from "../document-ops";
import { isPlainObject, type NormalizeContext, type NormalizeResult, type NormalizationRepair } from "./shared";
import { normalizeDocumentCore } from "./document-core";

export function normalizeRuntimeDocument(input: unknown, context?: NormalizeContext): NormalizeResult {
  const repairs: NormalizationRepair[] = [];
  const isObj = isPlainObject(input);
  const source = isObj
    ? (adoptTopLevelElements(input as unknown as DesignDocument) as unknown as Record<string, unknown>)
    : {};
  return normalizeDocumentCore(source, isObj, repairs, context);
}
