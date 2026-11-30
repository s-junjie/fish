import type { AssetRef, DesignDocument, HtmlSource } from "../dsl/types";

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

function sameSource(a: HtmlSource, b: HtmlSource): boolean {
  return a.language === b.language && a.text.length === b.text.length && a.text === b.text;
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

function reusedSources(
  prev: Record<string, HtmlSource> | undefined,
  next: Record<string, HtmlSource> | undefined
): Record<string, HtmlSource> | undefined {
  if (!prev || !next) return next;
  const keys = Object.keys(next);
  const sameSize = keys.length === Object.keys(prev).length;
  let reused = sameSize;
  const out: Record<string, HtmlSource> = {};
  for (const key of keys) {
    const candidate = prev[key];
    const keep = candidate !== undefined && sameSource(candidate, next[key]);
    out[key] = keep ? candidate : next[key];
    if (!keep) reused = false;
  }
  return reused ? prev : out;
}

export function reuseUnchangedPayloads(prev: DesignDocument | undefined, next: DesignDocument): DesignDocument {
  if (!prev || prev === next) return next;
  const assets = reusedAssets(prev.assets, next.assets);
  const htmlSources = reusedSources(prev.htmlSources, next.htmlSources);
  if (assets === next.assets && htmlSources === next.htmlSources) return next;
  const out: DesignDocument = { ...next };
  if (assets !== next.assets) {
    if (assets === undefined) delete out.assets;
    else out.assets = assets;
  }
  if (htmlSources !== next.htmlSources) {
    if (htmlSources === undefined) delete out.htmlSources;
    else out.htmlSources = htmlSources;
  }
  return out;
}
