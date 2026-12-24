import { useCallback } from "preact/hooks";
import { AssetRef, DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { loadImageFromFile, loadImageFromUrl, embedExternalAsset, isSvg } from "../../core/interactions/image-loader";
import { loadVideoFromFile, loadVideoFromUrl, embedExternalVideoAsset, createVideoElement, isVideoAsset, isVideoFile } from "../../core/interactions/video-loader";
import { loadHtmlFromEmbedCode, loadHtmlFromFile, loadHtmlFromUrl, registerHtmlSource } from "../../core/interactions/html-embed-loader";
import { isFrameableUrl } from "../../core/dsl/html-source";
import { dedupeAssetForInsert } from "../../core/interactions/asset-dedupe";
import { captureHeadlessSnapshot } from "../../core/interactions/html-embed-snapshot";
import { createId } from "../../core/id";
import { createInstanceFromComponent } from "../../core/interactions/component-ops";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { findSwapTargetAtPoint, swapInstanceComponent, swapNestedInstance, swapRefusal } from "../../core/interactions/component-swap";
import { createImageFillElement } from "../../core/dsl/image-fill";
import { insertRemoteImage } from "../../core/plugins/remote-image";
import { t } from "../../i18n";
import type { AssetInsertPayload, AssetInsertResult } from "../../core/plugins/types";

export interface VectorImportPlacement {
  x?: number;
  y?: number;
  positionSize?: boolean;
  focus?: boolean;
}

interface AssetInsertionOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  select: (ids: Set<string>) => void;
  showHint?: (message: string) => void;
  dropTopLeft: (size: { width: number; height: number }) => { x: number; y: number };
  importVectorFile?: (file: File | Blob, placement?: VectorImportPlacement) => Promise<boolean> | boolean;
}

export function useAssetInsertion({
  docRef,
  commitSnapshot,
  select,
  showHint,
  dropTopLeft,
  importVectorFile
}: AssetInsertionOptions) {
  const placeMediaElement = useCallback(
    (rawElement: DesignElement, worldX?: number, worldY?: number, asset?: AssetRef, base?: DesignDocument) => {
      const doc = base ?? docRef.current;
      const positioned =
        worldX !== undefined && worldY !== undefined
          ? { x: worldX, y: worldY }
          : dropTopLeft({ width: rawElement.width, height: rawElement.height });
      const element = { ...rawElement, ...positioned };
      const cur = getActivePage(doc);
      let nextDoc = updateActivePageElements(doc, [...cur.children, element]);
      if (asset) nextDoc = { ...nextDoc, assets: [...(doc.assets || []), asset] };
      commitSnapshot(nextDoc);
      select(new Set([element.id]));
    },
    [dropTopLeft, docRef, commitSnapshot, select]
  );

  const insertMediaFile = async (file: File | Blob, worldX?: number, worldY?: number) => {
    try {
      if (isSvg(file) && importVectorFile) {
        const handled = await importVectorFile(file, {
          x: worldX,
          y: worldY,
          positionSize: true,
          focus: false
        });
        if (handled) return;
      }
      const res = isVideoFile(file)
        ? await loadVideoFromFile(file, 0, 0)
        : await loadImageFromFile(file, 0, 0);
      const deduped = dedupeAssetForInsert(docRef.current, res.element, res.asset);
      placeMediaElement(deduped.element, worldX, worldY, deduped.asset);
    } catch (err) {
      console.error("Failed to insert media file:", err);
      showHint?.(err instanceof Error ? err.message : "Failed to import media file");
    }
  };

  const insertImageFile = insertMediaFile;

  const insertVideoUrl = async (url: string, worldX?: number, worldY?: number, signal?: AbortSignal) => {
    const { asset, element: rawElement } = await loadVideoFromUrl(url, 0, 0, undefined, signal);
    if (signal?.aborted) return;
    placeMediaElement(rawElement, worldX, worldY, asset);
  };

  const insertImageUrl = async (url: string, worldX?: number, worldY?: number, signal?: AbortSignal) => {
    const { asset, element: rawElement } = await loadImageFromUrl(url, 0, 0, undefined, signal);
    if (signal?.aborted) return;
    placeMediaElement(rawElement, worldX, worldY, asset);
  };

  const insertHtmlUrl = async (url: string, worldX?: number, worldY?: number) => {
    const clean = url.trim();
    const el = isFrameableUrl(clean)
      ? loadHtmlFromUrl(clean, 0, 0)
      : loadHtmlFromEmbedCode(clean, 0, 0);
    placeMediaElement(el, worldX, worldY);
    showHint?.(t("htmlEmbed.framingNote"));
  };

  const insertHtmlFile = async (file: File | Blob, worldX?: number, worldY?: number) => {
    try {
      const loaded = await loadHtmlFromFile(file, 0, 0);
      const full = loaded.srcdoc ?? "";
      let base = docRef.current;
      let element: DesignElement = loaded;
      if (full) {
        const registered = registerHtmlSource(base, full);
        base = registered.doc;
        element = { ...loaded, srcdoc: registered.ref };
      }
      let asset: AssetRef | undefined;
      if (full) {
        const posterUri = await captureHeadlessSnapshot(full, loaded.width, loaded.height);
        if (posterUri) {
          const posterAsset: AssetRef = {
            id: createId("asset"),
            name: `${loaded.name || "HTML"} Poster`,
            uri: posterUri,
            width: loaded.width,
            height: loaded.height
          };
          element = { ...element, posterAssetId: posterAsset.id };
          const deduped = dedupeAssetForInsert(base, element, posterAsset);
          element = deduped.element;
          asset = deduped.asset;
        }
      }
      placeMediaElement(element, worldX, worldY, asset, base);
    } catch (err) {
      console.error("Failed to insert HTML file:", err);
      showHint?.(err instanceof Error ? err.message : t("htmlEmbed.loadFailed"));
    }
  };

  const insertAsset = useCallback(
    async (payload: AssetInsertPayload, worldX?: number, worldY?: number, swap = false) => {
      const at = (size: { width: number; height: number }) =>
        worldX !== undefined && worldY !== undefined ? { x: worldX, y: worldY } : dropTopLeft(size);

      let result: AssetInsertResult | null = null;
      if (payload.componentId) {
        if (swap && worldX !== undefined && worldY !== undefined) {
          const target = findSwapTargetAtPoint(docRef.current, worldX, worldY);
          if (target) {
            const refusal = swapRefusal(docRef.current, target.id, payload.componentId);
            if (refusal) {
              showHint?.(t(`component.swapRefused.${refusal}`));
              return;
            }
            const swapped =
              target.kind === "nested"
                ? swapNestedInstance(docRef.current, target.id, payload.componentId)
                : swapInstanceComponent(docRef.current, target.id, payload.componentId);
            if (swapped) {
              commitSnapshot(swapped);
              select(new Set([target.id]));
              return;
            }
            showHint?.(t("component.swapNotPossible"));
            return;
          }
        }
        const master = findMasterComponent(docRef.current, payload.componentId);
        const position = at({ width: master?.width ?? 0, height: master?.height ?? 0 });
        const { doc: nextDoc, instance } = createInstanceFromComponent(docRef.current, payload.componentId, position);
        if (!instance) return;
        commitSnapshot(nextDoc);
        select(new Set([instance.id]));
        return;
      }
      if (payload.insert === "element" && payload.element) {
        result = {
          element: {
            ...payload.element,
            id: createId(payload.element.type)
          }
        };
      } else if (payload.insert === "remote-image" && payload.result) {
        result = await insertRemoteImage(payload.result, { x: 0, y: 0 });
      } else if (payload.assetId) {
        const asset = (docRef.current.assets || []).find((a) => a.id === payload.assetId);
        if (!asset) return;
        const w = asset.width || 300;
        const h = asset.height || 200;
        const scale = Math.min(1, 400 / Math.max(w, h));
        result = isVideoAsset(docRef.current, asset)
          ? {
              element: createVideoElement({
                name: asset.name,
                x: 0,
                y: 0,
                width: w * scale,
                height: h * scale,
                assetId: asset.id
              })
            }
          : {
              element: createImageFillElement({
                name: asset.name,
                x: 0,
                y: 0,
                width: w * scale,
                height: h * scale,
                assetId: asset.id,
                fit: "cover"
              })
            };
      }
      if (!result) return;

      const element = { ...result.element, ...at({ width: result.element.width, height: result.element.height }) };
      const cur = getActivePage(docRef.current);
      let nextDoc = updateActivePageElements(docRef.current, [...cur.children, element]);
      if (result.asset) {
        nextDoc = { ...nextDoc, assets: [...(nextDoc.assets || []), result.asset] };
      }
      commitSnapshot(nextDoc);
      select(new Set([element.id]));
    },
    [dropTopLeft, commitSnapshot, select]
  );

  const dropAssetJson = useCallback(
    (payloadJson: string, worldX: number, worldY: number, swap = false) => {
      try {
        const payload = JSON.parse(payloadJson) as AssetInsertPayload;
        insertAsset(payload, worldX, worldY, swap);
      } catch (err) {
        console.error("Invalid asset drop payload:", err);
      }
    },
    [insertAsset]
  );

  const embedAsset = useCallback(
    async (assetId: string) => {
      const asset = (docRef.current.assets || []).find((a) => a.id === assetId);
      if (!asset) return;
      const isVideo = isVideoAsset(docRef.current, asset);
      try {
        const embedded = isVideo
          ? await embedExternalVideoAsset(asset)
          : await embedExternalAsset(asset);
        const nextAssets = (docRef.current.assets || []).map((a) => (a.id === assetId ? embedded : a));
        commitSnapshot({ ...docRef.current, assets: nextAssets });
        showHint?.(isVideo ? t("layers.embedVideoSuccess") : t("layers.embedSuccess"));
      } catch (err) {
        console.error("Failed to embed external asset:", err);
        showHint?.(isVideo ? t("layers.embedVideoFailed") : t("layers.embedFailed"));
      }
    },
    [commitSnapshot, showHint]
  );

  return {
    insertImageFile,
    insertMediaFile,
    insertImageUrl,
    insertVideoUrl,
    insertHtmlUrl,
    insertHtmlFile,
    insertAsset,
    dropAssetJson,
    embedAsset
  };
}
