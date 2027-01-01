import type { CodeElement, CodeLanguage, CodeModuleDef, DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { flattenElements } from "../geometry/tree-ops";
import { mapElements } from "../geometry/tree-edit";
import { createId } from "../id";
import { CODE_DEFAULT_HEIGHT, CODE_DEFAULT_WIDTH, compileCodeModule, extractHtmlTitle } from "../code";

export function findCodeModule(doc: Pick<DesignDocument, "codeModules">, codeId: string): CodeModuleDef | undefined {
  return doc.codeModules?.find((m) => m.id === codeId);
}

export function countCodeInstances(doc: Pick<DesignDocument, "pages">, codeId: string): number {
  let count = 0;
  for (const page of doc.pages ?? []) {
    for (const el of flattenElements(page.children ?? [])) {
      if (el.type === "code" && el.codeId === codeId) count++;
    }
  }
  return count;
}

export function inferCodeLanguageFromName(filename: string): CodeLanguage {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  return "tsx";
}


export function looksLikeCodeComponentSnippet(text: string): CodeLanguage | null {
  const trimmed = text.trim();
  if (trimmed.length < 24) return null;
  if (/defineProperties\s*\(|export\s+default\s+(?:function|class|\()|from\s+["'](?:react|fish:react|figma:react)["']/.test(trimmed)) {
    return "tsx";
  }
  if (/data-fish-props|window\.FISH\b/.test(trimmed) || (/<script\b/i.test(trimmed) && /<[a-z]/i.test(trimmed))) {
    return "html";
  }
  return null;
}

export function buildCodeModule(spec: {
  id?: string;
  name: string;
  lang: CodeLanguage;
  source: string;
  allowNetwork?: boolean;
}): { module: CodeModuleDef; error?: { message: string; line?: number; column?: number }; bareImports: string[]; durationMs: number } {
  const compiled = compileCodeModule({ lang: spec.lang, source: spec.source, name: spec.name });
  const mod: CodeModuleDef = {
    id: spec.id ?? createId("code_mod"),
    name: spec.name.trim() || "Code Component",
    lang: spec.lang,
    source: spec.source,
    ...(spec.lang === "tsx" && compiled.js ? { compiledJs: compiled.js } : {}),
    ...(spec.lang === "tsx" && compiled.css ? { compiledCss: compiled.css } : {}),
    ...(compiled.props.length > 0 ? { props: compiled.props } : {}),
    ...(spec.allowNetwork ? { allowNetwork: true } : {})
  };
  return {
    module: mod,
    ...(compiled.error ? { error: compiled.error } : {}),
    bareImports: compiled.bareImports,
    durationMs: compiled.durationMs
  };
}

export function upsertCodeModule(doc: DesignDocument, mod: CodeModuleDef): DesignDocument {
  const list = doc.codeModules ?? [];
  const idx = list.findIndex((m) => m.id === mod.id);
  const next = idx === -1 ? [...list, mod] : list.map((m, i) => (i === idx ? mod : m));
  return { ...doc, codeModules: next };
}

export function createCodeElement(spec: {
  id?: string;
  name?: string;
  codeId: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  props?: Record<string, string | number | boolean>;
  alwaysLive?: boolean;
}): CodeElement {
  return {
    id: spec.id ?? createId("code"),
    type: "code",
    ...(spec.name ? { name: spec.name } : {}),
    codeId: spec.codeId,
    x: Math.round(spec.x),
    y: Math.round(spec.y),
    width: Math.max(24, Math.round(spec.width ?? CODE_DEFAULT_WIDTH)),
    height: Math.max(24, Math.round(spec.height ?? CODE_DEFAULT_HEIGHT)),
    ...(spec.props && Object.keys(spec.props).length > 0 ? { props: spec.props } : {}),
    ...(spec.alwaysLive !== undefined ? { alwaysLive: spec.alwaysLive } : {})
  };
}

export function insertCodeComponent(
  doc: DesignDocument,
  spec: {
    name?: string;
    lang: CodeLanguage;
    source?: string;
    x: number;
    y: number;
    width?: number;
    height?: number;
    props?: Record<string, string | number | boolean>;
    allowNetwork?: boolean;
  }
): { doc: DesignDocument; element: CodeElement; module: CodeModuleDef; error?: { message: string; line?: number; column?: number } } {
  const source = spec.source ?? "";
  const htmlTitle = spec.lang === "html" && source ? extractHtmlTitle(source) : undefined;
  const name = spec.name?.trim() || htmlTitle || "Code Component";
  const built = buildCodeModule({
    name,
    lang: spec.lang,
    source,
    allowNetwork: spec.allowNetwork
  });
  const element = createCodeElement({
    name,
    codeId: built.module.id,
    x: spec.x,
    y: spec.y,
    width: spec.width ?? CODE_DEFAULT_WIDTH,
    height: spec.height ?? CODE_DEFAULT_HEIGHT,
    props: spec.props
  });
  const withModule = upsertCodeModule(doc, built.module);
  const active = getActivePage(withModule);
  const nextDoc = updateActivePageElements(withModule, [...active.children, element]);
  return { doc: nextDoc, element, module: built.module, error: built.error };
}

export function updateCodeElementProps(
  doc: DesignDocument,
  elementId: string,
  patch: Record<string, string | number | boolean | undefined>
): DesignDocument {
  const active = getActivePage(doc);
  const children = mapElements(active.children, (el: DesignElement) => {
    if (el.id !== elementId || el.type !== "code") return el;
    const nextProps: Record<string, string | number | boolean> = { ...(el.props ?? {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete nextProps[k];
      else nextProps[k] = v;
    }
    const copy: CodeElement = { ...el };
    if (Object.keys(nextProps).length > 0) copy.props = nextProps;
    else delete copy.props;
    return copy;
  });
  return updateActivePageElements(doc, children);
}

export function detachCodeElement(
  doc: DesignDocument,
  elementId: string
): { doc: DesignDocument; codeId: string | null } {
  const active = getActivePage(doc);
  const target = flattenElements(active.children).find(
    (el): el is CodeElement => el.id === elementId && el.type === "code"
  );
  if (!target) return { doc, codeId: null };
  const original = findCodeModule(doc, target.codeId);
  if (!original) return { doc, codeId: null };
  const clonedId = createId("code_mod");
  const cloned: CodeModuleDef = { ...original, id: clonedId, name: `${original.name} Copy` };
  const withMod = upsertCodeModule(doc, cloned);
  const children = mapElements(getActivePage(withMod).children, (el: DesignElement) =>
    el.id === elementId && el.type === "code" ? { ...el, codeId: clonedId } : el
  );
  return { doc: updateActivePageElements(withMod, children), codeId: clonedId };
}


export function parseEmbedUrlInput(raw: string): { src: string; name: string; width?: number; height?: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  let width: number | undefined;
  let height: number | undefined;
  if (/<iframe\b/i.test(trimmed)) {
    const m = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i.exec(trimmed);
    if (!m) return null;
    candidate = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    const wm = /\bwidth\s*=\s*(?:"(\d+(?:\.\d+)?)(?:px)?"|'(\d+(?:\.\d+)?)(?:px)?'|(\d+(?:\.\d+)?)(?:px)?)/i.exec(trimmed);
    const hm = /\bheight\s*=\s*(?:"(\d+(?:\.\d+)?)(?:px)?"|'(\d+(?:\.\d+)?)(?:px)?'|(\d+(?:\.\d+)?)(?:px)?)/i.exec(trimmed);
    const wVal = wm ? Number(wm[1] ?? wm[2] ?? wm[3]) : NaN;
    const hVal = hm ? Number(hm[1] ?? hm[2] ?? hm[3]) : NaN;
    if (Number.isFinite(wVal) && wVal > 0) width = Math.round(wVal);
    if (Number.isFinite(hVal) && hVal > 0) height = Math.round(hVal);
  }
  if (candidate.startsWith("//")) candidate = `https:${candidate}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return {
      src: parsed.toString(),
      name: parsed.hostname || "Web Embed",
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {})
    };
  } catch {
    return null;
  }
}

export function buildIframeEmbedHtml(src: string, title = "Web Embed"): string {
  const safeSrc = src.replace(/"/g, "&quot;");
  const safeTitle = title.replace(/[<>&"]/g, "");
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;display:block;overflow:hidden}</style></head><body><iframe src="${safeSrc}" title="${safeTitle}" allowfullscreen loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe></body></html>`;
}
