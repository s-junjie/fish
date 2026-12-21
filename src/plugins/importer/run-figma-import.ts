import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import { getActivePage } from "../_host";
import { refuseClipboardText, refuseFile } from "../_shared/import-common/import-limits";
import { withImportedDesignSystem } from "../_shared/import-common/imported-tokens";
import { FigmaBundleError } from "./figma/figma-bundle";
import { FigmaExportError } from "./figma/figma-export";
import { figmaImportErrorMessage, readFigmaImportFile } from "./figma/figma-file-read";
import { landFigmaImport } from "./figma/figma-landing";
import { getStrings } from "./i18n";

export interface ImportSummary {
  source: "Figma" | "HTML";
  message: string;
  elements: number;
  tokens: number;
  styles: number;
  downgraded: number;
}

export async function runFigmaImport(
  context: PluginHostContext,
  input: { file: File; envelope?: unknown } | { text: string },
  options: {
    paste: boolean;
    onProgress?: (done: number, total: number) => void;
  }
): Promise<ImportSummary> {
  const s = getStrings(context.locale);

  let file: File;
  let envelope: unknown;
  if ("text" in input) {
    const oversize = refuseClipboardText(input.text);
    if (oversize) throw new Error(s.refusalMessage(oversize));
    file = new File([input.text], "fish-figma-export.json", { type: "application/json" });
  } else {
    const oversize = refuseFile(input.file.size);
    if (oversize) throw new Error(s.refusalMessage(oversize));
    file = input.file;
    envelope = input.envelope;
  }

  try {
    const { result, notes: extraNotes } = await readFigmaImportFile(
      file,
      { styles: context.docRef.current.styles ?? [], tokens: context.docRef.current.tokens ?? [] },
      {
        envelope,
        locale: context.locale,
        onProgress: (stage, done, total) => {
          if (stage === "images" && total > 0) {
            options.onProgress?.(done, total);
          }
        }
      }
    );

    const landing = landFigmaImport(context.docRef.current, result, { paste: options.paste });
    context.commitSnapshot({
      ...landing.doc,
      ...withImportedDesignSystem(landing.doc, result.tokens)
    });
    context.select(landing.landedIds);
    context.focusElements(landing.landed);

    const { elementCount, pageCount, downgraded, unmapped, styleBindings, tokensCreated, stylesCreated } = result.report;
    const name = landing.ontoCurrentPage
      ? getActivePage(landing.doc).name
      : result.pages[result.activePageIndex].name;
    const partial = downgraded.length > 0;
    const message = landing.ontoCurrentPage
      ? (partial ? s.figmaPastedPartial(elementCount, name, downgraded.length) : s.figmaPasted(elementCount, name))
      : (partial ? s.figmaDonePartial(elementCount, name, downgraded.length) : s.figmaDone(elementCount, name, pageCount));
    const notes = [
      tokensCreated > 0 ? s.figmaTokenNote(tokensCreated) : "",
      stylesCreated > 0 ? s.figmaStyleNote(stylesCreated) : "",
      styleBindings > 0 ? s.figmaBoundNote(styleBindings) : "",
      unmapped.length > 0 ? s.figmaUnmappedNote(unmapped.length) : "",
      ...extraNotes
    ].filter(Boolean);
    const fullMessage = notes.length > 0 ? `${message} · ${notes.join(" · ")}` : message;
    context.notify(fullMessage);

    return {
      source: "Figma",
      message: fullMessage,
      elements: elementCount,
      tokens: tokensCreated,
      styles: stylesCreated,
      downgraded: downgraded.length
    };
  } catch (err) {
    if (!(err instanceof FigmaExportError || err instanceof FigmaBundleError)) {
      console.error("Figma import failed:", err);
    }
    throw new Error(figmaImportErrorMessage(err, context.locale));
  }
}
