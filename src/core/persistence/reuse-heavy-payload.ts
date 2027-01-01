import type { AssetRef, CodeModuleDef, DesignDocument } from "../dsl/types";

function sameCredit(a: AssetRef["credit"], b: AssetRef["credit"]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.name === b.name && a.url === b.url;
}

function sameAsset(a: AssetRef, b: AssetRef): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.uri.length === b.uri.length &&
    a.uri === b.uri &&
    a.width === b.width &&
    a.height === b.height &&
    a.duration === b.duration &&
    sameCredit(a.credit, b.credit)
  );
}

function reusedAssets(prev: AssetRef[] | undefined, next: AssetRef[] | undefined): AssetRef[] | undefined {
  if (!prev || !next || prev.length !== next.length || prev.length === 0) return next;
  const byId = new Map<string, AssetRef>();
  for (const asset of prev) byId.set(asset.id, asset);
  let reused = true;
  const out: AssetRef[] = new Array(next.length);
  for (let i = 0; i < next.length; i += 1) {
    const candidate = byId.get(next[i].id);
    const keep = candidate !== undefined && sameAsset(candidate, next[i]);
    out[i] = keep ? candidate : next[i];
    if (!keep || prev[i] !== candidate) reused = false;
  }
  return reused ? prev : out;
}

function sameCodeModule(a: CodeModuleDef, b: CodeModuleDef): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.name === b.name &&
      a.lang === b.lang &&
      a.allowNetwork === b.allowNetwork &&
      a.source.length === b.source.length &&
      a.source === b.source &&
      a.compiledJs === b.compiledJs &&
      a.compiledCss === b.compiledCss &&
      JSON.stringify(a.props ?? null) === JSON.stringify(b.props ?? null))
  );
}

function reusedCodeModules(
  prev: CodeModuleDef[] | undefined,
  next: CodeModuleDef[] | undefined
): CodeModuleDef[] | undefined {
  if (!prev || !next || prev.length !== next.length || prev.length === 0) return next;
  const byId = new Map<string, CodeModuleDef>();
  for (const mod of prev) byId.set(mod.id, mod);
  let reused = true;
  const out: CodeModuleDef[] = new Array(next.length);
  for (let i = 0; i < next.length; i += 1) {
    const candidate = byId.get(next[i].id);
    const keep = candidate !== undefined && sameCodeModule(candidate, next[i]);
    out[i] = keep ? candidate : next[i];
    if (!keep || prev[i] !== candidate) reused = false;
  }
  return reused ? prev : out;
}

export function reuseUnchangedPayloads(prev: DesignDocument | undefined, next: DesignDocument): DesignDocument {
  if (!prev || prev === next) return next;
  const assets = reusedAssets(prev.assets, next.assets);
  const codeModules = reusedCodeModules(prev.codeModules, next.codeModules);
  if (assets === next.assets && codeModules === next.codeModules) return next;
  const out: DesignDocument = { ...next };
  if (assets !== next.assets) {
    if (assets === undefined) delete out.assets;
    else out.assets = assets;
  }
  if (codeModules !== next.codeModules) {
    if (codeModules === undefined) delete out.codeModules;
    else out.codeModules = codeModules;
  }
  return out;
}
