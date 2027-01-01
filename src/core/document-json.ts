import type { DesignDocument } from "./dsl/types";
import { adoptTopLevelElements } from "./dsl/document-ops";
import { normalizeRuntimeDocument } from "./dsl/normalize/runtime-document";
import type { NormalizationRepair } from "./dsl/normalize/shared";
import { applyCssSpelling } from "./dsl/css-spelling";
import { syncDocumentBindings } from "./interactions/style-ops";

export interface DocumentTextOptions {
  pretty: boolean;
  assets?: "inline" | "external";
  onRepair?: (repair: NormalizationRepair) => void;
}

export interface DocumentText {
  json: string;
  assetUris: Record<string, string>;
}

export function documentToPlainObject(
  doc: DesignDocument,
  onRepair?: (repair: NormalizationRepair) => void
): Record<string, unknown> {
  return applyCssSpelling(canonicalDocument(doc, onRepair) as unknown as Record<string, unknown>);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface DocumentTextParts {
  jsonParts: string[];
  assetUris: Record<string, string>;
}

const CODE_MODULES_SENTINEL = "__FISH_CODE_MODULES_SENTINEL__";
const CODE_MODULES_SENTINEL_BLOCK = `  "codeModules": [\n    "${CODE_MODULES_SENTINEL}"\n  ]`;
const codeModuleEntryCache = new WeakMap<object, string>();

function formatCodeModuleEntry(value: unknown): string {
  if (isRecord(value)) {
    const cached = codeModuleEntryCache.get(value);
    if (cached !== undefined) return cached;
    const indented = JSON.stringify(value, null, 2).replace(/\n/g, "\n    ");
    const escaped = `    ${indented}`.replace(/<\//g, "\\u003c/");
    codeModuleEntryCache.set(value, escaped);
    return escaped;
  }
  const indented = JSON.stringify(value, null, 2).replace(/\n/g, "\n    ");
  return `    ${indented}`.replace(/<\//g, "\\u003c/");
}

export function toDocumentText(doc: DesignDocument, opts: DocumentTextOptions): DocumentText {
  const plain = documentToPlainObject(doc, opts.onRepair);
  const { body, assetUris } =
    opts.assets === "external" ? splitAssetUris(plain) : { body: plain, assetUris: {} };
  return { json: JSON.stringify(body, null, opts.pretty ? 2 : undefined), assetUris };
}

export function toDocumentTextParts(doc: DesignDocument, opts: DocumentTextOptions): DocumentTextParts {
  const plain = documentToPlainObject(doc, opts.onRepair);
  const { body, assetUris } =
    opts.assets === "external" ? splitAssetUris(plain) : { body: plain, assetUris: {} };

  if (!opts.pretty) {
    return {
      jsonParts: [JSON.stringify(body).replace(/<\//g, "\\u003c/")],
      assetUris
    };
  }

  const rawModules = body.codeModules;
  if (!Array.isArray(rawModules) || rawModules.length === 0) {
    return {
      jsonParts: [JSON.stringify(body, null, 2).replace(/<\//g, "\\u003c/")],
      assetUris
    };
  }

  const placeholderBody: Record<string, unknown> = {
    ...body,
    codeModules: [CODE_MODULES_SENTINEL]
  };
  const shellJson = JSON.stringify(placeholderBody, null, 2);
  const idx = shellJson.lastIndexOf(CODE_MODULES_SENTINEL_BLOCK);
  if (idx === -1) {
    return {
      jsonParts: [JSON.stringify(body, null, 2).replace(/<\//g, "\\u003c/")],
      assetUris
    };
  }

  const before = shellJson.slice(0, idx).replace(/<\//g, "\\u003c/");
  const after = shellJson.slice(idx + CODE_MODULES_SENTINEL_BLOCK.length).replace(/<\//g, "\\u003c/");
  const jsonParts: string[] = [before, '  "codeModules": [\n'];
  for (let i = 0; i < rawModules.length; i++) {
    jsonParts.push(formatCodeModuleEntry(rawModules[i]));
    if (i < rawModules.length - 1) jsonParts.push(",\n");
  }
  jsonParts.push("\n  ]", after);
  return { jsonParts, assetUris };
}

export function documentJson(
  doc: DesignDocument,
  onRepair?: (repair: NormalizationRepair) => void
): string {
  return toDocumentText(doc, { pretty: true, assets: "inline", onRepair }).json;
}

export function compactDocumentJson(
  doc: DesignDocument,
  onRepair?: (repair: NormalizationRepair) => void
): string {
  return toDocumentText(doc, { pretty: false, assets: "inline", onRepair }).json;
}

export function canonicalDocument(
  doc: DesignDocument,
  onRepair?: (repair: NormalizationRepair) => void
): DesignDocument {
  const { document, repairs } = normalizeRuntimeDocument(adoptTopLevelElements(doc), { preserveUnknown: true });
  for (const repair of repairs) onRepair?.(repair);
  return syncDocumentBindings(document);
}

function splitAssetUris(plain: Record<string, unknown>): {
  body: Record<string, unknown>;
  assetUris: Record<string, string>;
} {
  const assets = plain.assets;
  if (!Array.isArray(assets)) return { body: plain, assetUris: {} };
  const assetUris: Record<string, string> = {};
  const stripped = assets.map((ref) => {
    if (!ref || typeof ref !== "object") return ref;
    const { uri, ...rest } = ref as { uri?: unknown } & Record<string, unknown>;
    if (typeof uri === "string" && uri) assetUris[String((ref as { id?: unknown }).id)] = uri;
    return rest;
  });
  return { body: { ...plain, assets: stripped }, assetUris };
}
