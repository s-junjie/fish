import { DesignDocument, CodeElement, AssetRef } from "../../core/dsl/types";
import { updateActivePageElements, getActivePage } from "../../core/dsl/document-ops";
import { flattenElements } from "../../core/geometry/tree-ops";
import { mapElements } from "../../core/geometry/tree-edit";
import { createId } from "../../core/id";
import { pinSnapshotViewport } from "../../core/code/convert-to-editable";
import { rasterizeHtml } from "../../core/export-code-embed";

interface SnapshotTarget {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument, options?: { skipHistory?: boolean }) => void;
}

let live: SnapshotTarget | null = null;
let installed = false;
const lastRasterKeys = new Map<string, string>();
const rasterSeqs = new Map<string, number>();

function commitCodePoster(elementId: string, dataUrl: string): boolean {
  if (!live || !elementId || !dataUrl.startsWith("data:image/")) return false;
  const curDoc = live.docRef.current;
  const activePage = getActivePage(curDoc);
  const targetEl = flattenElements(activePage.children).find(
    (el): el is CodeElement => el.id === elementId && el.type === "code"
  );
  if (!targetEl) return false;

  const assetId = targetEl.posterAssetId || createId("asset");
  const existingAssets = (curDoc.assets || []).filter((a) => a.id !== assetId);
  if ((curDoc.assets || []).find((a) => a.id === assetId)?.uri === dataUrl) return false;

  const posterAsset: AssetRef = {
    id: assetId,
    name: `${targetEl.name || "Code"} Poster`,
    uri: dataUrl,
    width: targetEl.width,
    height: targetEl.height
  };

  const updatedElements = mapElements(activePage.children, (el) =>
    el.id === targetEl.id ? { ...el, posterAssetId: assetId } : el
  );

  const nextDoc: DesignDocument = {
    ...updateActivePageElements(curDoc, updatedElements),
    assets: [...existingAssets, posterAsset]
  };
  live.commitSnapshot(nextDoc, { skipHistory: true });
  return true;
}

export function rasterizeCodeDomToPoster(elementId: string, html: string, sig = ""): void {
  if (!live || !elementId || !html.trim()) return;
  const curDoc = live.docRef.current;
  const targetEl = flattenElements(getActivePage(curDoc).children).find(
    (el): el is CodeElement => el.id === elementId && el.type === "code"
  );
  if (!targetEl) return;
  if (/<canvas\b/i.test(html) && targetEl.posterAssetId) return;

  const key = `${sig}\0${html.length}\0${html.slice(-64)}`;
  if (lastRasterKeys.get(elementId) === key && targetEl.posterAssetId) return;

  const seq = (rasterSeqs.get(elementId) ?? 0) + 1;
  rasterSeqs.set(elementId, seq);

  const w = Math.max(16, Math.round(targetEl.width));
  const h = Math.max(16, Math.round(targetEl.height));
  const scale = Math.min(2, Math.max(1, 1024 / Math.max(w, h, 1)));
  const pinned = pinSnapshotViewport(html, w, h);

  void rasterizeHtml(pinned, w, h, scale).then((dataUrl) => {
    if (!dataUrl || rasterSeqs.get(elementId) !== seq) return;
    if (commitCodePoster(elementId, dataUrl) || lastRasterKeys.get(elementId) !== key) {
      lastRasterKeys.set(elementId, key);
    }
  });
}

function handleMessage(e: MessageEvent): void {
  if (!live || !e.data || typeof e.data !== "object") return;
  if (e.data.type !== "fish:snapshot-response" && e.data.type !== "fish:snapshot-ready") return;
  const { id, dataUrl } = e.data;
  if (typeof id !== "string" || !id) return;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return;

  if (typeof document !== "undefined") {
    const iframe = document.querySelector<HTMLIFrameElement>(
      `iframe[data-code-embed-id="${CSS.escape(id)}"]`
    );
    if (!iframe || e.source !== iframe.contentWindow) return;
  }

  commitCodePoster(id, dataUrl);
}

export function useCodeSnapshotListener(
  docRef: { current: DesignDocument },
  commitSnapshot: (doc: DesignDocument, options?: { skipHistory?: boolean }) => void
) {
  live = { docRef, commitSnapshot };
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("message", handleMessage);
}
