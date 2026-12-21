import "../plugins/install-host-bridge";
import { importHtmlDocument } from "../../plugins/_shared/html-import/html-import";
import { DEFAULT_VIEWPORT_HEIGHT, DEFAULT_VIEWPORT_WIDTH, type ImportResult } from "../../plugins/_shared/html-import/html-types";

export interface HarnessResult {
  elements: ImportResult["elements"];
  assets: ImportResult["assets"];
  missing: ImportResult["missing"];
  tokens?: ImportResult["tokens"];
  report: Omit<ImportResult["report"], "sources">;
}

async function importPage(
  html: string,
  viewportWidth: number,
  viewportHeight: number,
  rootName: string
): Promise<HarnessResult> {
  const result = await importHtmlDocument(html, {
    viewportWidth: viewportWidth || DEFAULT_VIEWPORT_WIDTH,
    viewportHeight: viewportHeight || DEFAULT_VIEWPORT_HEIGHT,
    rootName: rootName || "Imported Page"
  });
  const { sources, ...report } = result.report;
  void sources;
  return {
    elements: result.elements,
    assets: result.assets,
    missing: result.missing,
    tokens: result.tokens,
    report
  };
}

declare global {
  interface Window {
    fishImportPage?: typeof importPage;
  }
}

window.fishImportPage = importPage;
