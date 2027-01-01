import type { CodeElement, CodeModuleDef } from "../dsl/types";

interface SnapEntry {
  sig: string;
  html: string;
}

const snapshots = new Map<string, SnapEntry>();
const MAX_SNAPSHOTS = 64;

function codeModuleSnapshotSig(mod: Pick<CodeModuleDef, "id" | "lang" | "source" | "compiledJs" | "compiledCss">): string {
  const body = mod.lang === "html" ? mod.source : `${mod.compiledJs ?? ""}\0${mod.compiledCss ?? ""}`;
  return `${mod.id}\0${mod.lang}\0${body.length}\0${body.slice(0, 64)}\0${body.slice(-64)}`;
}

export function codeElementSnapshotSig(
  el: Pick<CodeElement, "props" | "themeMode" | "numberMode" | "width" | "height">,
  mod: Pick<CodeModuleDef, "id" | "lang" | "source" | "compiledJs" | "compiledCss">,
  docTheme?: string,
  docNumberMode?: string
): string {
  const modSig = codeModuleSnapshotSig(mod);
  const propsStr = el.props ? JSON.stringify(el.props) : "";
  const theme = el.themeMode || docTheme || "";
  const numMode = el.numberMode || docNumberMode || "";
  const w = Math.round(el.width);
  const h = Math.round(el.height);
  return `${modSig}\0${propsStr}\0${theme}\0${numMode}\0${w}x${h}`;
}

export function setCodeDomSnapshot(elementId: string, html: string, sig = ""): void {
  if (!elementId || !html) return;
  if (snapshots.has(elementId)) snapshots.delete(elementId);
  snapshots.set(elementId, { sig, html });
  if (snapshots.size > MAX_SNAPSHOTS) {
    const oldest = snapshots.keys().next().value;
    if (oldest !== undefined) snapshots.delete(oldest);
  }
}

export function getCodeDomSnapshot(elementId: string, expectedSig?: string): string | undefined {
  const entry = snapshots.get(elementId);
  if (!entry) return undefined;
  if (expectedSig && entry.sig !== expectedSig) return undefined;
  return entry.html;
}

export function deleteCodeDomSnapshot(elementId: string): void {
  snapshots.delete(elementId);
}
