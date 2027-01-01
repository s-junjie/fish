import { signal } from "@preact/signals";
import type { DesignDocument, DesignElement, FontSpec, TextElement, TextStyleDefinition } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { flattenElements } from "../geometry/tree-ops";
import { clearTextMeasureCache, notifyAsyncFontLoaded } from "../geometry/text-measure";
import { cssFamilyName, declaresFallback, firstNamedFamily } from "../font-stack";
import { subscribeLocalFonts } from "./local-font-access";
import { fetchWebFaces, isWebFontCssUrl, webFontCssUrl, weightsInUrl } from "./google-css";
import { canonicalWebFamily } from "./google-catalog";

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
const SAMPLE_LIMIT = 1200;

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
let carriedBytes = new Set<string>();
let carriedRemote = new Set<string>();
const webReady = new Set<string>();
const webFailed = new Set<string>();
const webLoading = new Set<string>();
const registeredSources = new Set<string>();
let recordedStacks = new Map<string, string>();
let samples = new Map<string, string>();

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
  if (carriedBytes.has(namedKey)) return "installed";
  if (webFailed.has(namedKey)) return "missing";
  if (carriedRemote.has(namedKey)) return webReady.has(namedKey) ? "installed" : "remote";
  const servable = canonicalWebFamily(named) !== null;
  if (granted) {
    if (granted.has(namedKey)) return "installed";
    return servable || webFamilies.has(namedKey) ? "remote" : "missing";
  }
  if (webFamilies.has(namedKey)) return "remote";
  const memo = decided.get(namedKey);
  if (memo) return memo;
const answer = probed(named) ?? "installed";
  if (answer === "missing" && servable) return "remote";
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

export function deliverWebFont(family: string): void {
  const key = keyOf(firstNamedFamily(family) || family);
  if (!key) return;
  webReady.add(key);
  webFailed.delete(key);
  notifyAsyncFontLoaded();
  publish();
}

export function failWebFont(family: string): void {
  const key = keyOf(firstNamedFamily(family) || family);
  if (!key) return;
  webFailed.add(key);
  webLoading.delete(key);
  publish();
}

export function isWebFontReady(family: string): boolean {
  return webReady.has(keyOf(firstNamedFamily(family) || family));
}

export async function prepareWebFamily(family: string): Promise<void> {
  const named = firstNamedFamily(family) || family;
  const key = keyOf(named);
  if (!key || !canonicalWebFamily(named)) return;
  if (webReady.has(key)) return;
  if (webFailed.has(key)) {
    webFailed.delete(key);
    publish();
  }
  await loadWebFont({ family: named, src: webFontCssUrl(named, [400, 700]) }, samples.get(key) ?? "");
}

export function retryWebFont(family: string): void {
  const key = keyOf(firstNamedFamily(family) || family);
  if (!key) return;
  webFailed.delete(key);
  webReady.delete(key);
  publish();
}

export function resetFontStatus(): void {
  decided.clear();
  carriedBytes = new Set();
  carriedRemote = new Set();
  recordedStacks = new Map();
  samples = new Map();
  webFamilies.clear();
  webReady.clear();
  webFailed.clear();
  webLoading.clear();
  registeredSources.clear();
  granted = null;
  snapshot = [];
}
interface Scan {
  usage: Map<string, FontUsage>;
stacks: Map<string, string>;
  bytes: Set<string>;
  remote: Set<string>;
  samples: Map<string, string>;
  weights: Map<string, Set<number>>;
}

function scanDocument(doc: DesignDocument): Scan {
  const usage = new Map<string, FontUsage>();
  const stacks = new Map<string, string>();
  const bytes = new Set<string>();
  const remote = new Set<string>();
  const found = new Map<string, string>();
  const weights = new Map<string, Set<number>>();

  for (const font of doc.fonts ?? []) {
    if (!font?.src || !font.family) continue;
    const key = keyOf(firstNamedFamily(font.family) || font.family);
    if (/^https?:/i.test(font.src.trim())) remote.add(key);
    else bytes.add(key);
  }

  const record = (
    stack: string | undefined,
    kind: "texts" | "spans" | "styles",
    textId?: string,
    content?: string,
    weight?: number | "normal" | "bold"
  ) => {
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
    if (content) {
      const previous = found.get(key) ?? "";
      if (previous.length < SAMPLE_LIMIT) found.set(key, previous + content);
    }
    const numeric = typeof weight === "number" ? weight : weight === "bold" ? 700 : 400;
    const list = weights.get(key) ?? new Set<number>();
    list.add(numeric);
    weights.set(key, list);
  };

  const roots: DesignElement[] = doc.pages?.length
    ? doc.pages.flatMap((page) => page.children ?? [])
    : getActivePage(doc).children ?? [];

  for (const el of flattenElements(roots)) {
    if (el.type !== "text") continue;
    const text = el as TextElement;
    record(text.style?.fontFamily, "texts", text.id, text.content, text.style?.fontWeight);
    for (const span of text.spans ?? []) {
      record(span.style?.fontFamily, "spans", undefined, span.text, span.style?.fontWeight);
    }
  }

  for (const style of doc.styles ?? []) {
    if (style.styleType !== "text") continue;
    const textStyle = style as TextStyleDefinition;
    record(textStyle.style?.fontFamily, "styles", undefined, undefined, textStyle.style?.fontWeight);
  }

  return { usage, stacks, bytes, remote, samples: found, weights };
}

const EMPTY_SCAN: Scan = {
  usage: new Map(),
  stacks: new Map(),
  bytes: new Set(),
  remote: new Set(),
  samples: new Map(),
  weights: new Map()
};

export interface WebFontPlanEntry {
  family: string;
  weights: number[];
}

export function refreshFontStatus(doc: DesignDocument | null): void {
  const scan = doc ? scanDocument(doc) : EMPTY_SCAN;
  carriedBytes = scan.bytes;
  carriedRemote = scan.remote;
  recordedStacks = scan.stacks;
  samples = scan.samples;
  const plan = new Map<string, WebFontPlanEntry>();
  for (const [key, list] of scan.weights) {
    const entry = scan.usage.get(key);
    if (entry) plan.set(key, { family: entry.family, weights: [...list] });
  }
  registerDocumentFonts(doc, plan);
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

async function loadWebFont(font: FontSpec, sample: string): Promise<void> {
  const family = firstNamedFamily(font.family) || font.family;
  const key = keyOf(family);
  if (!key || !font.src) return;
  if (webReady.has(key) || webFailed.has(key) || webLoading.has(key)) return;
  if (typeof document === "undefined" || typeof FontFace === "undefined" || !document.fonts) return;
  webLoading.add(key);
  try {
    const faces = await fetchWebFaces(font.src);
    if (faces.length === 0) throw new Error("the stylesheet named no face");
    for (const face of faces) {
      const faceKey = `${key}|${face.weight}|${face.style}|${face.range}|${face.src}`;
      if (registeredSources.has(faceKey)) continue;
      registeredSources.add(faceKey);
      const descriptors: FontFaceDescriptors = { style: face.style, weight: String(face.weight) };
      if (face.range) descriptors.unicodeRange = face.range;
      document.fonts.add(new FontFace(family, `url(${JSON.stringify(face.src)})`, descriptors));
    }
    const weight = typeof font.weight === "number" ? font.weight : 400;
    const asked = weightsInUrl(font.src);
    const list = asked.length > 0 ? asked : [weight];
    await Promise.all(
      list.map((w) => document.fonts.load(`${w} 16px ${cssFamilyName(family)}`, sample || "BESbswy"))
    );
    deliverWebFont(family);
  } catch {
    failWebFont(family);
  }
}

export function registerDocumentFonts(
  doc: DesignDocument | null,
  plan?: ReadonlyMap<string, WebFontPlanEntry>
): void {
  if (typeof document === "undefined" || typeof FontFace === "undefined" || !document.fonts) return;
  const declared = new Set<string>();
  for (const font of doc?.fonts ?? []) {
    if (!font?.src || !font.family) continue;
    const key = keyOf(firstNamedFamily(font.family) || font.family);
    declared.add(key);
    if (isWebFontCssUrl(font.src)) {
      void loadWebFont(font, samples.get(key) ?? "");
      continue;
    }
    const faceKey = `${key}|${font.weight ?? ""}|${font.style ?? ""}|${font.src}`;
    if (registeredSources.has(faceKey)) continue;
    registeredSources.add(faceKey);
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
  for (const [key, entry] of plan ?? []) {
    if (declared.has(key)) continue;
    if (!canonicalWebFamily(entry.family)) continue;
    void loadWebFont(
      { family: entry.family, src: webFontCssUrl(entry.family, entry.weights) },
      samples.get(key) ?? ""
    );
  }
}
