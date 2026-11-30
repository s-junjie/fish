import { signal } from "@preact/signals";
import type { DesignDocument, DesignElement, TextElement, TextStyleDefinition } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { flattenElements } from "../geometry/tree-ops";
import { clearTextMeasureCache, notifyAsyncFontLoaded } from "../geometry/text-measure";
import { cssFamilyName, declaresFallback, firstNamedFamily } from "../font-stack";
import { subscribeLocalFonts } from "./local-font-access";

export type FontStatus = "installed" | "remote" | "missing";

export interface FontUsage {
  family: string;
  status: FontStatus;
texts: number;
spans: number;
styles: number;
firstTextId?: string;
}

export type FontWidthProbe = (cssFont: string) => number | null;

const PROBE_TEXT = "mmmmmmmmmmlliWWQ@#%&";
const PROBE_SIZE = 16;
const PROBE_TOLERANCE = 0.01;

let injectedProbe: FontWidthProbe | null = null;
let canvasContext: CanvasRenderingContext2D | null | undefined;

function defaultProbe(cssFont: string): number | null {
  if (typeof document === "undefined") return null;
  if (canvasContext === undefined) {
    canvasContext = null;
    try {
      canvasContext = document.createElement("canvas").getContext("2d");
    } catch {
      canvasContext = null;
    }
  }
  if (!canvasContext) return null;
  canvasContext.font = cssFont;
  const width = canvasContext.measureText(PROBE_TEXT).width;
  return Number.isFinite(width) && width > 0 ? width : null;
}

export function setFontWidthProbe(probe: FontWidthProbe | null): void {
  injectedProbe = probe;
  decided.clear();
}

const widthOf = (cssFont: string): number | null => (injectedProbe ?? defaultProbe)(cssFont);

function probed(family: string): FontStatus | null {
  const token = cssFamilyName(family);
  const prefix = `400 ${PROBE_SIZE}px `;
  const mono = widthOf(`${prefix}monospace`);
  const serif = widthOf(`${prefix}serif`);
  if (mono === null || serif === null) return null;
  const withMono = widthOf(`${prefix}${token}, monospace`);
  const withSerif = widthOf(`${prefix}${token}, serif`);
  if (withMono === null || withSerif === null) return null;
  const sameMono = Math.abs(withMono - mono) <= PROBE_TOLERANCE;
  const sameSerif = Math.abs(withSerif - serif) <= PROBE_TOLERANCE;
  return sameMono && sameSerif ? "missing" : "installed";
}

let granted: Set<string> | null = null;
const webFamilies = new Set<string>();
let carried = new Set<string>();
let recordedStacks = new Map<string, string>();

const decided = new Map<string, FontStatus>();
let snapshot: FontUsage[] = [];
const listeners = new Set<() => void>();

export const fontStatusRevision = signal(0);

const keyOf = (family: string): string => family.trim().toLowerCase();

function decide(family: string): FontStatus {
  const key = keyOf(family);
  if (!key) return "installed";
if (declaresFallback(family)) return "installed";
  const named = firstNamedFamily(family);
  const namedKey = keyOf(named);
  if (!namedKey) return "installed";
  if (carried.has(namedKey)) return "installed";
  if (granted) return granted.has(namedKey) ? "installed" : webFamilies.has(namedKey) ? "remote" : "missing";
  if (webFamilies.has(namedKey)) return "remote";
  const memo = decided.get(namedKey);
  if (memo) return memo;
const answer = probed(named) ?? "installed";
  decided.set(namedKey, answer);
  return answer;
}

export function fontStatusOf(family: string | undefined | null): FontStatus {
  return decide(family ?? "");
}

export function fontStatusSnapshot(): readonly FontUsage[] {
  return snapshot;
}

export function subscribeFontStatus(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function textFontStatus(el: DesignElement): { family: string; status: FontStatus } | null {
  if (el.type !== "text") return null;
  const text = el as TextElement;
  const own = text.style?.fontFamily;
  if (own) {
    const status = decide(own);
    if (status !== "installed") return { family: firstNamedFamily(own) || own, status };
  }
  for (const span of text.spans ?? []) {
    const family = span.style?.fontFamily;
    if (!family) continue;
    const status = decide(family);
    if (status !== "installed") return { family: firstNamedFamily(family) || family, status };
  }
  return null;
}

export function noteWebFontFamily(family: string, state: "remote" | "absent"): void {
  const key = keyOf(family);
  if (!key) return;
  const had = webFamilies.has(key);
  if (state === "remote") webFamilies.add(key);
  else webFamilies.delete(key);
  if (had !== (state === "remote")) publish();
}

export function resetFontStatus(): void {
  decided.clear();
  carried = new Set();
  recordedStacks = new Map();
  webFamilies.clear();
  granted = null;
  snapshot = [];
}
interface Scan {
  usage: Map<string, FontUsage>;
stacks: Map<string, string>;
  carried: Set<string>;
}

function scanDocument(doc: DesignDocument): Scan {
  const usage = new Map<string, FontUsage>();
  const stacks = new Map<string, string>();
  const carry = new Set<string>();

  for (const font of doc.fonts ?? []) {
if (font?.src && font.family) carry.add(keyOf(firstNamedFamily(font.family) || font.family));
  }

  const record = (stack: string | undefined, kind: "texts" | "spans" | "styles", textId?: string) => {
const family = firstNamedFamily(stack);
    if (!family) return;
    const key = keyOf(family);
    let entry = usage.get(key);
    if (!entry) {
      entry = { family, status: "installed", texts: 0, spans: 0, styles: 0 };
      usage.set(key, entry);
      if (stack) stacks.set(key, stack);
    }
    entry[kind]++;
    if (kind === "texts" && textId && !entry.firstTextId) entry.firstTextId = textId;
  };

  const roots: DesignElement[] = doc.pages?.length
    ? doc.pages.flatMap((page) => page.children ?? [])
    : getActivePage(doc).children ?? [];

  for (const el of flattenElements(roots)) {
    if (el.type !== "text") continue;
    const text = el as TextElement;
    record(text.style?.fontFamily, "texts", text.id);
    for (const span of text.spans ?? []) record(span.style?.fontFamily, "spans");
  }

  for (const style of doc.styles ?? []) {
    if (style.styleType !== "text") continue;
    record((style as TextStyleDefinition).style?.fontFamily, "styles");
  }

  return { usage, stacks, carried: carry };
}

export function refreshFontStatus(doc: DesignDocument | null): void {
  registerDocumentFonts(doc);
  const scan = doc
    ? scanDocument(doc)
    : { usage: new Map<string, FontUsage>(), stacks: new Map<string, string>(), carried: new Set<string>() };
  carried = scan.carried;
  recordedStacks = scan.stacks;
  const previous = new Map(snapshot.map((entry) => [keyOf(entry.family), entry.status]));
  const beforeSignature = signatureOf(snapshot);

  let moved = false;
  const next: FontUsage[] = [];
  for (const entry of scan.usage.values()) {
    const status = decide(scan.stacks.get(keyOf(entry.family)) ?? entry.family);
    if (previous.get(keyOf(entry.family)) !== status) moved = true;
    next.push({ ...entry, status });
  }
  snapshot = next.sort((a, b) => a.family.localeCompare(b.family));
  if (moved) clearTextMeasureCache();
if (moved || signatureOf(snapshot) !== beforeSignature) {
    fontStatusRevision.value += 1;
    for (const listener of [...listeners]) listener();
  }
}

function signatureOf(list: readonly FontUsage[]): string {
  return list.map((e) => `${e.family}\u0000${e.status}\u0000${e.texts}\u0000${e.spans}\u0000${e.styles}`).join("\n");
}

function publish(): void {
  let moved = false;
  snapshot = snapshot.map((entry) => {
    const stack = recordedStacks.get(keyOf(entry.family)) ?? entry.family;
    const status = decide(stack);
    if (status !== entry.status) moved = true;
    return status === entry.status ? entry : { ...entry, status };
  });
  if (moved) clearTextMeasureCache();
  if (moved) {
    fontStatusRevision.value += 1;
    for (const listener of [...listeners]) listener();
  }
}

subscribeLocalFonts((result) => {
  if (!result.ok || result.families.length === 0) return;
  granted = new Set(result.families.map(keyOf));
  decided.clear();
  publish();
});

const registeredFaces = new Set<string>();

export function registerDocumentFonts(doc: DesignDocument | null): void {
  if (typeof document === "undefined" || typeof FontFace === "undefined" || !document.fonts) return;
  for (const font of doc?.fonts ?? []) {
    if (!font?.src || !font.family) continue;
    const key = `${keyOf(font.family)}|${font.weight ?? ""}|${font.style ?? ""}|${font.src}`;
    if (registeredFaces.has(key)) continue;
    registeredFaces.add(key);
    try {
      const face = new FontFace(font.family, `url(${JSON.stringify(font.src)})`, {
        ...(font.weight !== undefined ? { weight: String(font.weight) } : {}),
        ...(font.style ? { style: font.style } : {})
      });
      document.fonts.add(face);
      face.load().then(
() => notifyAsyncFontLoaded(),
() => {}
      );
    } catch {
}
  }
}
