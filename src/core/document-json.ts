import type { DesignDocument } from "./dsl/types";
import { adoptTopLevelElements } from "./dsl/document-ops";
import { normalizeRuntimeDocument } from "./dsl/normalize/runtime-document";
import type { NormalizationRepair } from "./dsl/normalize/shared";
import { applyCssSpelling } from "./dsl/css-spelling";
import { syncDocumentBindings } from "./interactions/style-ops";
import { HTML_REF_PREFIX, htmlSourceKey, isHtmlSourceRef } from "./interactions/html-embed-loader";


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
  const plain = applyCssSpelling(canonicalDocument(doc, onRepair) as unknown as Record<string, unknown>);
  return foldHtmlSources(plain);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function foldHtmlSources(plain: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(plain.pages)) return plain;
  const known: Record<string, unknown> = isRecord(plain.htmlSources) ? plain.htmlSources : {};
  const referenced = new Set<string>();
  const fresh: Record<string, unknown> = {};
  let folded = 0;
  const walk = (nodes: unknown[]): unknown[] =>
    nodes.map((node) => {
      if (!isRecord(node)) return node;
      let out = node;
      if (node.type === "html" && typeof node.srcdoc === "string" && node.srcdoc) {
        if (isHtmlSourceRef(node.srcdoc)) {
          referenced.add(node.srcdoc.slice(HTML_REF_PREFIX.length));
        } else {
          const key = htmlSourceKey(node.srcdoc);
          referenced.add(key);
          if (!(key in fresh)) fresh[key] = { text: node.srcdoc };
          out = { ...node, srcdoc: HTML_REF_PREFIX + key };
          folded += 1;
        }
      }
      if (Array.isArray(out.children)) out = { ...out, children: walk(out.children) };
      return out;
    });
  const pages = plain.pages.map((page) =>
    isRecord(page) && Array.isArray(page.children)
      ? { ...page, children: walk(page.children) }
      : page
  );
  const stale = Object.keys(known).some((key) => !referenced.has(key));
  if (folded === 0 && !stale) return plain;
  const sources: Record<string, unknown> = {};
  for (const key of Object.keys(known)) {
    if (referenced.has(key)) sources[key] = known[key];
  }
  for (const key of referenced) {
    if (!(key in sources) && key in fresh) sources[key] = fresh[key];
  }
  return { ...plain, pages, htmlSources: sources };
}

export interface DocumentTextParts {
  jsonParts: string[];
  assetUris: Record<string, string>;
}

const HTML_SOURCES_SENTINEL = "__FISH_HTML_SOURCES_SENTINEL__";
const HTML_SOURCES_SENTINEL_BLOCK = `  "htmlSources": {\n    "${HTML_SOURCES_SENTINEL}": 1\n  }`;
const htmlSourceEntryCache = new WeakMap<object, { key: string; escapedEntry: string }>();

function formatHtmlSourceEntry(key: string, value: unknown): string {
  if (isRecord(value)) {
    const cached = htmlSourceEntryCache.get(value);
    if (cached && cached.key === key) return cached.escapedEntry;
    const indented = JSON.stringify(value, null, 2).replace(/\n/g, "\n    ");
    const escapedEntry = `    ${JSON.stringify(key)}: ${indented}`.replace(/<\//g, "\\u003c/");
    htmlSourceEntryCache.set(value, { key, escapedEntry });
    return escapedEntry;
  }
  const indented = JSON.stringify(value, null, 2).replace(/\n/g, "\n    ");
  return `    ${JSON.stringify(key)}: ${indented}`.replace(/<\//g, "\\u003c/");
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

  const rawSources = body.htmlSources;
  if (!isRecord(rawSources) || Object.keys(rawSources).length === 0) {
    return {
      jsonParts: [JSON.stringify(body, null, 2).replace(/<\//g, "\\u003c/")],
      assetUris
    };
  }

  const placeholderBody: Record<string, unknown> = {
    ...body,
    htmlSources: { [HTML_SOURCES_SENTINEL]: 1 }
  };
  const shellJson = JSON.stringify(placeholderBody, null, 2);
  const idx = shellJson.lastIndexOf(HTML_SOURCES_SENTINEL_BLOCK);
  if (idx === -1) {
    return {
      jsonParts: [JSON.stringify(body, null, 2).replace(/<\//g, "\\u003c/")],
      assetUris
    };
  }

  const before = shellJson.slice(0, idx).replace(/<\//g, "\\u003c/");
  const after = shellJson.slice(idx + HTML_SOURCES_SENTINEL_BLOCK.length).replace(/<\//g, "\\u003c/");
  const keys = Object.keys(rawSources);
  const jsonParts: string[] = [before, '  "htmlSources": {\n'];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    jsonParts.push(formatHtmlSourceEntry(k, rawSources[k]));
    if (i < keys.length - 1) jsonParts.push(",\n");
  }
  jsonParts.push("\n  }", after);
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
