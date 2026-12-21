import { importFigmaFile as importFigmaJson, type ImportFigmaFileOutcome } from "./figma-import";
import type { FigmaImportOptions } from "./figma-types";
import { FigmaExportError, parseFigmaExport } from "./figma-export";
import { looksLikeZip, readFigmaBundle, FigmaBundleError } from "./figma-bundle";
import { blobsFromImageFills } from "./figma-assets";
import { getStrings } from "../i18n";


export type FigmaReadProgress = (stage: "images", done: number, total: number) => void;

export interface FigmaFileRead {
  result: ImportFigmaFileOutcome;
  notes: string[];
}

export async function readFigmaImportFile(
  file: File,
  existing: FigmaImportOptions,
  options?: { onProgress?: FigmaReadProgress; envelope?: unknown; locale?: string }
): Promise<FigmaFileRead> {
  const s = getStrings(options?.locale);
  const bundle = options?.envelope ? null : await readBundle(file);
  const envelope = options?.envelope ?? bundle?.manifest ?? undefined;
  const parsed = parseFigmaExport(envelope ?? (await readManifestText(file, s.errNotExport)));

  const imageBlobs = bundle ? bundle.images : blobsFromImageFills(parsed.imageFills);

  const result = await importFigmaJson(
    parsed.variables || parsed.styles
      ? {
          document: parsed.document,
          variables: parsed.variables,
          variableCollections: parsed.variableCollections,
          styles: parsed.styles
        }
      : parsed.document,
    { ...existing, onProgress: options?.onProgress, imageBlobs }
  );

  const lostLayers = parsed.unreadable.reduce((sum, gap) => sum + gap.count, 0) + (bundle?.missing.length ?? 0);
  return {
    result,
    notes: lostLayers > 0 ? [s.figmaExportPartialNote(lostLayers)] : []
  };
}

async function readBundle(file: File) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return looksLikeZip(head) ? readFigmaBundle(file) : null;
}

async function readManifestText(file: File, errNotExport: string): Promise<unknown> {
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new FigmaExportError(errNotExport);
  }
}

export function figmaImportErrorMessage(err: unknown, locale = "en"): string {
  const s = getStrings(locale);
  if (err instanceof FigmaExportError || err instanceof FigmaBundleError) return err.message;
  if (err instanceof SyntaxError) return s.errNotExport;
  return err instanceof Error && err.message ? err.message : s.figmaFailed;
}
