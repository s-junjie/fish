import { DesignDocument } from "./dsl/types";
import { findPage, getActivePage, updateActivePageElements, withActivePage } from "./dsl/document-ops";
import { DEFAULT_CANVAS_BACKGROUND } from "./dsl/defaults";
import { mintDocId } from "./id";
import { parseLenientJson } from "./dsl/lenient-json";
import { LATEST_DOCUMENT_VERSION } from "./dsl/version";
import { relayoutDocumentTree } from "./compile";
import { instanceSizeResolver } from "./interactions/instance-size";
import { computePayloadHash } from "./persistence/recovery";
import { refreshFontStatus } from "./fonts/font-status";
import { mergeAssets, parseAssetsText, readDocument } from "./persistence/container";
import { setOpenedFileHash } from "./persistence/save-in-place";
import { parseReportRequest } from "./export-request";

export * from "./persistence/file-handle";
export * from "./persistence/file-paths";
export * from "./persistence/file-identity";
export * from "./comments/comments-bridge";
export * from "./persistence/container";
export * from "./persistence/save-in-place";

export function createEmptyDocument(): DesignDocument {
  const canvas: DesignDocument["canvas"] = {
    width: 1920,
    height: 1080,
    unit: "px",
    background: { type: "solid", color: DEFAULT_CANVAS_BACKGROUND }
  };
  const now = new Date().toISOString();
  return {
    docId: mintDocId(),
    id: "fish_doc_empty",
    version: LATEST_DOCUMENT_VERSION,
    name: "Untitled",
    createdAt: now,
    updatedAt: now,
    canvas,
    pages: [{ id: "page_1", name: "Page 1", canvas, children: [] }],
    activePageId: "page_1"
  };
}

let loadFailure: string | undefined;

export function getLoadFailure(): string | undefined {
  return loadFailure;
}

function releasePayloadText(): void {
  if (typeof window === "undefined") return;
  if (parseReportRequest(window.location.search)) return;
  for (const id of ["design-doc", "fish-assets"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = "";
  }
}

export function loadInitialDocument(): DesignDocument {
  loadFailure = undefined;
  if (typeof document === "undefined") {
    return createEmptyDocument();
  }

  const scriptEl = document.getElementById("design-doc");
  setOpenedFileHash(computePayloadHash(scriptEl?.textContent ?? ""));
  if (!scriptEl || !scriptEl.textContent || !/\S/.test(scriptEl.textContent)) {
    return createEmptyDocument();
  }

  try {
    const assetsEl = document.getElementById("fish-assets");
    const parsed = mergeAssets(
      parseLenientJson<DesignDocument>(scriptEl.textContent),
      parseAssetsText(assetsEl?.textContent ?? "")
    );
    if (!parsed.docId) {
      parsed.docId = mintDocId();
    }
    delete parsed.$schema;
    const normalized = readDocument(parsed);
    releasePayloadText();
    const requestedPage =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("page") : null;
    const matchedPage = requestedPage ? findPage(normalized, requestedPage) : undefined;
    const initialDoc = matchedPage ? withActivePage(normalized, matchedPage.id) : normalized;
    refreshFontStatus(initialDoc);
    return updateActivePageElements(
      initialDoc,
      relayoutDocumentTree(
        getActivePage(initialDoc).children,
        instanceSizeResolver(initialDoc)
      )
    );
  } catch (err) {
    console.warn("FISH: Failed to parse embedded #design-doc JSON, falling back to an empty document:", err);
    loadFailure = err instanceof Error ? err.message : String(err);
    return createEmptyDocument();
  }
}
