import type { DesignDocument } from "../types";
import { adoptTopLevelElements } from "../document-ops";
import { isPlainObject, NormalizeContext, NormalizeResult, NormalizationRepair } from "./shared";
import { AUTHORED_NORMALIZE_HOOKS } from "./authored-hooks";
import { normalizeDocumentCore } from "./document-core";
import { collectVariables, resolveValueTokens } from "./resolve-values";
import { applyTokenShorthandsToDocument, createTokenVarResolver } from "./token-shorthand";

export {
  normalizeFontSpecs,
  normalizeHtmlSources,
  normalizeAssetRefs,
  normalizeDocumentModes,
  normalizeStyles,
  KNOWN_TOP_LEVEL_KEYS
} from "./document-core";

export function normalizeDesignDocument(input: unknown, context?: NormalizeContext): NormalizeResult {
  const repairs: NormalizationRepair[] = [];
  const isObj = isPlainObject(input);
  if (isObj && Array.isArray(input.elements) && input.elements.length > 0 && Array.isArray(input.pages)) {
    const pages = Array.isArray(input.pages) ? input.pages : [];
    const hasPageChildren = pages.some((p) => isPlainObject(p) && Array.isArray(p.children) && p.children.length > 0);
    repairs.push({
      kind: "document",
      path: "/elements",
      severity: "info",
      message: hasPageChildren
        ? "top-level elements[] ignored because pages[] already has children"
        : "top-level elements[] adopted into pages[0].children"
    });
  }
  const sourceInput: Record<string, unknown> = isObj
    ? (adoptTopLevelElements(input as unknown as DesignDocument) as unknown as Record<string, unknown>)
    : {};

  const variables = collectVariables(sourceInput.variables);
  const withTokens = applyTokenShorthandsToDocument(sourceInput, repairs, variables);
  const tokenResolver = createTokenVarResolver(withTokens.tokens, withTokens);
  const { value: resolvedSource, unresolved } = resolveValueTokens(withTokens, variables, tokenResolver);
  const source = resolvedSource as Record<string, unknown>;
  for (const hit of unresolved) {
    repairs.push({
      kind: "document",
      path: hit.path || "/",
      message: `"${hit.text}": no custom property (define it in :root as a token or in "variables", or write var(--name, fallback))`
    });
  }

  return normalizeDocumentCore(source, isObj, repairs, context, AUTHORED_NORMALIZE_HOOKS);
}
