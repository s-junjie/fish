import "../plugins/install-host-bridge";
import { readDocument } from "./doc-source";
import { normalizeDesignDocument } from "../dsl/normalize";
import { getActivePage } from "../dsl/document-ops";
import { findElementById } from "../geometry/tree-query";
import { syncDocumentBindings } from "../interactions/style-ops";
import { laidOutDocument, authoredCoordinates } from "../layout-report";
import {
  formatInspection,
  inspectElement,
  type InspectedSlot,
  type Inspection
} from "../../plugins/_shared/agent-core/inspect";
import { printElementsToFlatDsl } from "../../plugins/_shared/agent-core/flat-dsl";

export { formatInspection, inspectElement, type InspectedSlot, type Inspection };

export function inspect(
  file: string,
  elementId: string,
  opts: { json: boolean; allSlots?: boolean; dsl?: boolean; depth?: number }
): number {
  const read = readDocument(file);
  if ("error" in read) {
    console.error(read.error);
    return read.code;
  }
  const { src, value: raw } = read;

  const { document } = normalizeDesignDocument(raw);
  const prepared = laidOutDocument(syncDocumentBindings(document), raw).document;
  if (opts.dsl) {
    const el = findElementById(getActivePage(prepared).children, elementId);
    if (!el) {
      console.error(`${src.file}: no element with id "${elementId}"`);
      return 1;
    }
    console.log(printElementsToFlatDsl([el], prepared, { maxDepth: opts.depth }));
    return 0;
  }
  const found = inspectElement(prepared, elementId, {
    authored: authoredCoordinates(raw),
    allSlots: opts.allSlots
  });

  if (!found) {
    console.error(`${src.file}: no element with id "${elementId}"`);
    return 1;
  }
  if (opts.json) {
    console.log(JSON.stringify({ file: src.file, element: found }, null, 2));
    return 0;
  }
  console.log(`${src.file}`);
  console.log(formatInspection(found));
  return 0;
}

export function dumpCommand(file: string, opts: { page?: string; depth?: number }): number {
  const read = readDocument(file);
  if ("error" in read) {
    console.error(read.error);
    return read.code;
  }
  const { src, value: raw } = read;
  const { document } = normalizeDesignDocument(raw);
  const prepared = laidOutDocument(syncDocumentBindings(document), raw).document;
  const pages = prepared.pages ?? [];
  const targetPage = opts.page
    ? (pages.find((p) => p.id === opts.page) ??
        pages.find((p) => p.name === opts.page) ??
        pages.find((p) => p.name.toLowerCase() === opts.page!.toLowerCase()))
    : getActivePage(prepared);
  if (!targetPage) {
    console.error(`${src.file}: no page matching "${opts.page}"`);
    return 1;
  }
  console.log(
    printElementsToFlatDsl(targetPage.children ?? [], prepared, {
      page: targetPage.name || targetPage.id,
      includeTokens: true,
      maxDepth: opts.depth
    })
  );
  return 0;
}
