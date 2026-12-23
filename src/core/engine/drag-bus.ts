export interface DragPreviewState {
  active: boolean;
  rootIds: ReadonlySet<string> | null;
  dx: number;
  dy: number;
}

type DragPreviewListener = (state: DragPreviewState) => void;

const listeners = new Set<DragPreviewListener>();
let latestState: DragPreviewState = {
  active: false,
  rootIds: null,
  dx: 0,
  dy: 0
};

export function publishDragPreview(
  rootIds: ReadonlySet<string> | null,
  dx: number,
  dy: number
): void {
  const active = Boolean(rootIds && rootIds.size > 0);
  latestState = active
    ? { active: true, rootIds, dx, dy }
    : { active: false, rootIds: null, dx: 0, dy: 0 };
  for (const listener of listeners) {
    listener(latestState);
  }
}

export function clearDragPreview(): void {
  if (!latestState.active) return;
  latestState = { active: false, rootIds: null, dx: 0, dy: 0 };
  for (const listener of listeners) {
    listener(latestState);
  }
}

export function subscribeDragPreview(listener: DragPreviewListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLatestDragPreview(): DragPreviewState {
  return latestState;
}
