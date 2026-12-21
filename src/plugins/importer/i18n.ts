import type { ImportRefusal } from "../_shared/import-common/import-limits";

export interface ImporterStrings {
  dropHeadline: string;
  dropHint: string;
  pasteButton: string;
  figmaPluginDesc: string;
  figmaPluginLink: string;
  pasteFallbackPlaceholder: string;
  pasteCancel: string;
  unsupportedInput: string;
  htmlPendingPhase: string;
  errNotExport: string;
  figmaFailed: string;
  figmaProgressImages: (n: number, k: number) => string;
  figmaDone: (n: number, name: string, k: number) => string;
  figmaDonePartial: (n: number, name: string, k: number) => string;
  figmaPasted: (n: number, name: string) => string;
  figmaPastedPartial: (n: number, name: string, k: number) => string;
  figmaTokenNote: (n: number) => string;
  figmaStyleNote: (n: number) => string;
  figmaBoundNote: (n: number) => string;
  figmaUnmappedNote: (n: number) => string;
  figmaExportPartialNote: (n: number) => string;
  htmlUntitled: string;
  htmlEmptyFile: string;
  htmlAlreadyImporting: string;
  htmlFailed: string;
  htmlFailedWithError: (error: string) => string;
  htmlDone: (n: number, name: string) => string;
  htmlDonePartial: (n: number, name: string, k: number) => string;
  htmlTokenNote: (n: number) => string;
  htmlBoundNote: (n: number) => string;
  htmlUnmappedNote: (n: number) => string;
  htmlStageMount: string;
  htmlStageAssets: string;
  htmlStageMeasure: string;
  htmlStageBuild: string;
  htmlCancelled: string;
  cancelAction: string;
  assetsMissing: (elements: number, missing: number) => string;
  assetsMissingHint: string;
  assetsPickFolder: string;
  assetsFolderFallback: string;
  assetsAttached: (n: number, name: string) => string;
  assetsAttachedPartial: (n: number, name: string, k: number) => string;
  assetsNoMatch: (name: string) => string;
  refusalMessage: (refusal: ImportRefusal) => string;
  summaryElements: (n: number) => string;
  summaryTokens: (n: number) => string;
  summaryStyles: (n: number) => string;
  summaryDowngraded: (n: number) => string;
}

const pluralEn = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;
const mb = (bytes: number) => Math.max(1, Math.round(bytes / 1_000_000));

const en: ImporterStrings = {
  dropHeadline: "Drop .zip, .json, or .html here",
  dropHint: "Click to choose file · or press ⌘V / Ctrl+V",
  pasteButton: "Paste from Clipboard",
  figmaPluginDesc: "Importing from Figma? Run the FISH Export plugin to copy layers or save a .zip, then drop or paste it here.",
  figmaPluginLink: "Get FISH Export on Figma Community ↗",
  pasteFallbackPlaceholder: "Press ⌘V / Ctrl+V here to paste export or HTML…",
  pasteCancel: "Cancel",
  unsupportedInput: "Unsupported content. Drop or paste a Figma export (.zip, .json, copied export) or HTML (.html, clip).",
  htmlPendingPhase: "HTML import will be wired in the next step.",
  errNotExport: "That file is not a FISH Figma export — run the FISH Export plugin in Figma first",
  figmaFailed: "Could not import from Figma",
  figmaProgressImages: (n, k) => `Preparing images — ${n} of ${k}`,
  figmaDone: (n, name, k) => `Imported ${pluralEn(n, "layer", "layers")} from ${name} as ${pluralEn(k, "page", "pages")}`,
  figmaDonePartial: (n, name, k) =>
    `Imported ${pluralEn(n, "layer", "layers")} from ${name} — ${pluralEn(k, "container", "containers")} kept measured position`,
  figmaPasted: (n, name) => `Pasted ${pluralEn(n, "layer", "layers")} into ${name}`,
  figmaPastedPartial: (n, name, k) =>
    `Pasted ${pluralEn(n, "layer", "layers")} into ${name} — ${pluralEn(k, "container", "containers")} kept measured position`,
  figmaTokenNote: (n) => `${pluralEn(n, "design token", "design tokens")} imported from variables`,
  figmaStyleNote: (n) => `${pluralEn(n, "Figma style", "Figma styles")} imported`,
  figmaBoundNote: (n) => `${pluralEn(n, "fill or stroke", "fills and strokes")} matched an existing style`,
  figmaUnmappedNote: (n) => `${pluralEn(n, "layer property", "layer properties")} had no FISH equivalent`,
  figmaExportPartialNote: (n) => `${pluralEn(n, "layer", "layers")} lost a property Figma's plugin API cannot read`,
  htmlUntitled: "Imported Page",
  htmlEmptyFile: "That file has no content to import",
  htmlAlreadyImporting: "An HTML import is already in progress. Please wait...",
  htmlFailed: "Could not import that HTML document",
  htmlFailedWithError: (error) => `Could not import that HTML document: ${error}`,
  htmlDone: (n, name) => `Imported ${pluralEn(n, "element", "elements")} from ${name}`,
  htmlDonePartial: (n, name, k) =>
    `Imported ${pluralEn(n, "element", "elements")} from ${name} — ${pluralEn(k, "container", "containers")} kept measured position`,
  htmlTokenNote: (n) => `${pluralEn(n, "design token", "design tokens")} imported from CSS variables`,
  htmlBoundNote: (n) => `${pluralEn(n, "fill or stroke", "fills and strokes")} matched an existing style`,
  htmlUnmappedNote: (n) => `${pluralEn(n, "style", "styles")} had no FISH equivalent and was left out`,
  htmlStageMount: "Parsing DOM and stylesheets...",
  htmlStageAssets: "Loading fonts and decoding images...",
  htmlStageMeasure: "Measuring rendered layout and geometry...",
  htmlStageBuild: "Building editable vector layers...",
  htmlCancelled: "Import cancelled",
  cancelAction: "Cancel",
  assetsMissing: (elements, missing) =>
    `Imported ${pluralEn(elements, "element", "elements")} · ${pluralEn(missing, "image", "images")} could not be read`,
  assetsMissingHint: "Relative paths — choose the folder they live in",
  assetsPickFolder: "Choose folder…",
  assetsFolderFallback: "the folder",
  assetsAttached: (n, name) => `Attached ${pluralEn(n, "image", "images")} from ${name}`,
  assetsAttachedPartial: (n, name, k) => `Attached ${pluralEn(n, "image", "images")} from ${name} — ${k} still missing`,
  assetsNoMatch: (name) => `Nothing in ${name} matched — try the folder above it`,
  refusalMessage: (r) => {
    if (r.kind === "too-large") return `That is about ${mb(r.actual)} MB — past the ${mb(r.limit)} MB limit`;
    if (r.kind === "too-many-elements") return `That holds more than ${r.limit} layers, so it was not imported`;
    return `That nests more than ${r.limit} levels deep, so it was not imported`;
  },
  summaryElements: (n) => pluralEn(n, "layer", "layers"),
  summaryTokens: (n) => pluralEn(n, "token", "tokens"),
  summaryStyles: (n) => pluralEn(n, "style", "styles"),
  summaryDowngraded: (n) => `${n} locked`
};

export function getStrings(_locale = "en"): ImporterStrings {
  return en;
}
