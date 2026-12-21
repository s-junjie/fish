
import type { FigmaFileResponse, FigmaNode, FigmaStyle, FigmaVariable, FigmaVariableCollection } from "./figma-types";

export const FISH_EXPORT_FORMAT = "fish.figma.export";
export const FISH_EXPORT_VERSION = 1;

export interface FigmaPluginExport {
  format: typeof FISH_EXPORT_FORMAT;
  version: number;
  source?: { plugin?: string; api?: string; scope?: string; exportedAt?: string | null };
  document: FigmaNode;
  images?: Record<string, string>;
  variables?: FigmaVariable[];
  variableCollections?: FigmaVariableCollection[];
  styles?: FigmaStyle[];
  unreadable?: Record<string, number>;
}

export interface ParsedFigmaExport {
  document: FigmaNode;
  variables?: FigmaVariable[];
  variableCollections?: FigmaVariableCollection[];
  styles?: FigmaStyle[];
  imageFills: Record<string, string>;
  rootName: string;
  unreadable: Array<{ property: string; count: number }>;
}

export function isFigmaPluginExport(value: unknown): boolean {
  return Boolean(value) && typeof value === "object" && (value as { format?: unknown }).format === FISH_EXPORT_FORMAT;
}

export function isFigmaExportText(text: string): boolean {
  if (!text || !text.includes(FISH_EXPORT_FORMAT)) return false;
  try {
    return isFigmaPluginExport(JSON.parse(text));
  } catch {
    return false;
  }
}

const UNREADABLE_NOTES: Record<string, string> = {
  preserveRatio:
    "Figma's plugin API cannot read a frame's aspect-ratio lock, so frames that used one import without it. Resizing them will no longer keep their proportions.",
  videoBytes:
    "Figma's plugin API cannot read the bytes behind a video fill — it publishes the clip's hash and nothing that resolves it, where an image has `getImageByHash` — so video layers import as a still of the frame the export captured, not as the clip."
};

export class FigmaExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FigmaExportError";
  }
}

export function parseFigmaExport(value: unknown): ParsedFigmaExport {
  if (!isFigmaPluginExport(value)) {
    throw new FigmaExportError("That file is not a FISH Figma export.");
  }

  const envelope = value as FigmaPluginExport;
  if (envelope.version !== FISH_EXPORT_VERSION) {
    throw new FigmaExportError(
      `That export was written by a different version of the FISH plugin (file version ${String(envelope.version)}, this build reads ${FISH_EXPORT_VERSION}).`
    );
  }

  const document = envelope.document;
  if (!document || document.type !== "DOCUMENT" || !Array.isArray(document.children) || document.children.length === 0) {
    throw new FigmaExportError("That export carries no document — re-export it from the Figma plugin.");
  }

  const images = envelope.images ?? {};
  if (typeof images !== "object") {
    throw new FigmaExportError("That export's image table is not readable.");
  }

  return {
    document,
    variables: Array.isArray(envelope.variables) ? envelope.variables : undefined,
    variableCollections: Array.isArray(envelope.variableCollections) ? envelope.variableCollections : undefined,
    styles: Array.isArray(envelope.styles) ? envelope.styles : undefined,
    imageFills: images,
    rootName: typeof document.name === "string" && document.name ? document.name : "Figma export",
    unreadable: Object.entries(envelope.unreadable ?? {})
      .filter(([, count]) => typeof count === "number" && count > 0)
      .map(([property, count]) => ({ property, count, ...(UNREADABLE_NOTES[property] ? { value: UNREADABLE_NOTES[property] } : {}) }))
  };
}
