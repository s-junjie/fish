import { ASSET_MIME } from "../../core/plugins/types";
import { acceptsDroppedFiles, partitionDroppedFiles } from "../../core/import/dropped-intake";


interface UseCanvasFileDropOptions {
  canvasContainerRef: { current: HTMLDivElement | null };
  pan: { x: number; y: number };
  zoom: number;
  enabled: boolean;
  onInsertImage?: (file: File | Blob, worldX: number, worldY: number) => void;
  onAssetDrop?: (payloadJson: string, worldX: number, worldY: number, swap?: boolean) => void;
  onImportFiles?: (files: File[]) => void;
}

let live: UseCanvasFileDropOptions | null = null;
let installed = false;

function worldPoint(clientX: number, clientY: number) {
  const rect = live?.canvasContainerRef.current?.getBoundingClientRect();
  if (!rect || !live) return null;
  return {
    worldX: Math.round((clientX - rect.left - live.pan.x) / live.zoom),
    worldY: Math.round((clientY - rect.top - live.pan.y) / live.zoom)
  };
}

function handleDragOver(e: DragEvent) {
  const dt = e.dataTransfer;
  if (!dt) return;
  if (dt.types.includes(ASSET_MIME) || acceptsDroppedFiles(dt)) {
    e.preventDefault();
    dt.dropEffect = "copy";
  }
}

function handleDrop(e: DragEvent) {
  const options = live;
  if (!options) return;
  const assetPayload = e.dataTransfer?.getData(ASSET_MIME);
  if (assetPayload && options.onAssetDrop) {
    const at = worldPoint(e.clientX, e.clientY);
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    options.onAssetDrop(assetPayload, at.worldX, at.worldY, e.altKey);
    return;
  }

  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length === 0) return;
  const { media, documents } = partitionDroppedFiles(files);
  const placesMedia = media.length > 0 && Boolean(options.onInsertImage);
  const takesDocuments = documents.length > 0 && Boolean(options.onImportFiles);
  if (!placesMedia && !takesDocuments) return;

  e.preventDefault();
  e.stopPropagation();
  const at = placesMedia ? worldPoint(e.clientX, e.clientY) : null;
  if (at && options.onInsertImage) for (const file of media) options.onInsertImage(file, at.worldX, at.worldY);
  if (takesDocuments) options.onImportFiles?.(documents);
}

function guardDragOver(e: DragEvent) {
  if (!live?.enabled || e.defaultPrevented) return;
  const dt = e.dataTransfer;
  if (!dt || !acceptsDroppedFiles(dt)) return;
  e.preventDefault();
  dt.dropEffect = "copy";
}

function guardDrop(e: DragEvent) {
  const options = live;
  if (!options?.enabled || e.defaultPrevented) return;
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length === 0) return;
  const { media, documents } = partitionDroppedFiles(files);
  if (media.length === 0 && documents.length === 0) return;
  e.preventDefault();
  if (documents.length > 0) options.onImportFiles?.(documents);
  if (media.length === 0 || !options.onInsertImage) return;
  const rect = options.canvasContainerRef.current?.getBoundingClientRect();
  if (!rect) return;
  const worldX = Math.round((rect.width / 2 - options.pan.x) / options.zoom);
  const worldY = Math.round((rect.height / 2 - options.pan.y) / options.zoom);
  for (const file of media) options.onInsertImage(file, worldX, worldY);
}

export function useCanvasFileDrop(options: UseCanvasFileDropOptions) {
  live = options;
  if (installed || typeof window === "undefined") return { handleDragOver, handleDrop };
  installed = true;
  window.addEventListener("dragover", guardDragOver);
  window.addEventListener("drop", guardDrop);
  return { handleDragOver, handleDrop };
}
