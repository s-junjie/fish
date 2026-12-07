export const PAGE_DRAG_MIME = "application/x-fish-pages";

export type PageDropSlot = "above" | "below";

export function pageDragActive(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types).includes(PAGE_DRAG_MIME);
}

export function readPageDragId(dataTransfer: DataTransfer | null): string | null {
  if (!dataTransfer) return null;
  const id = dataTransfer.getData(PAGE_DRAG_MIME);
  return id || null;
}
