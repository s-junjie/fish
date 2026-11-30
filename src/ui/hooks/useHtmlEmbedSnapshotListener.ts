import { DesignDocument, HtmlEmbedElement, AssetRef } from "../../core/dsl/types";
import { updateActivePageElements, getActivePage } from "../../core/dsl/document-ops";
import { flattenElements } from "../../core/geometry/tree-ops";
import { mapElements } from "../../core/geometry/tree-edit";
import { createId } from "../../core/id";

interface SnapshotTarget {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument, options?: { skipHistory?: boolean }) => void;
}

let live: SnapshotTarget | null = null;
let installed = false;

function handleMessage(e: MessageEvent): void {
  if (!e.data || typeof e.data !== "object") return;
  if (e.data.type !== "fish:snapshot-response" && e.data.type !== "fish:snapshot-ready") return;
  const { id, dataUrl } = e.data;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return;

  const curDoc = live!.docRef.current;
  const activePage = getActivePage(curDoc);
  let targetEl: HtmlEmbedElement | undefined;
  if (id) {
    targetEl = flattenElements(activePage.children).find(
      (el): el is HtmlEmbedElement => el.id === id && el.type === "html"
    );
  }
  if (!targetEl) return;

  const assetId = targetEl.posterAssetId || createId("asset");
  const existingAssets = (curDoc.assets || []).filter((a) => a.id !== assetId);
  if ((curDoc.assets || []).find((a) => a.id === assetId)?.uri === dataUrl) return;

  const posterAsset: AssetRef = {
    id: assetId,
    name: `${targetEl.name || "HTML"} Poster`,
    uri: dataUrl,
    width: targetEl.width,
    height: targetEl.height
  };

  const updatedElements = mapElements(activePage.children, (el) =>
    el.id === targetEl!.id ? { ...el, posterAssetId: assetId } : el
  );

  const nextDoc: DesignDocument = {
    ...updateActivePageElements(curDoc, updatedElements),
    assets: [...existingAssets, posterAsset]
  };
  live!.commitSnapshot(nextDoc, { skipHistory: true });
}

export function useHtmlEmbedSnapshotListener(
  docRef: { current: DesignDocument },
  commitSnapshot: (doc: DesignDocument, options?: { skipHistory?: boolean }) => void
) {
  live = { docRef, commitSnapshot };
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("message", handleMessage);
}
