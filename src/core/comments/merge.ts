import type { CommentThread, FishCommentsDocument } from "./types";

export interface MergeResult {
  document: FishCommentsDocument;
  changed: boolean;
  adoptedIds: string[];
}

function stampOf(thread: CommentThread): number {
  const at = Date.parse(thread.updatedAt ?? "");
  return Number.isNaN(at) ? 0 : at;
}

export function mergeCommentsDocuments(
  local: FishCommentsDocument,
  remote: FishCommentsDocument,
  deletedIds: Iterable<string> = []
): MergeResult {
  const deleted = deletedIds instanceof Set ? deletedIds : new Set(deletedIds);
  const remoteById = new Map<string, CommentThread>();
  for (const thread of remote.threads) remoteById.set(thread.id, thread);

  const adoptedIds: string[] = [];
  const threads = local.threads.map((thread) => {
    const fromFile = remoteById.get(thread.id);
    if (!fromFile) return thread;
    remoteById.delete(thread.id);
    if (stampOf(fromFile) > stampOf(thread)) return fromFile;
    return thread;
  });

  for (const thread of remote.threads) {
    if (!remoteById.has(thread.id)) continue;
    remoteById.delete(thread.id);
    if (deleted.has(thread.id)) continue;
    if (thread.status === "archived") continue;
    adoptedIds.push(thread.id);
    threads.push(thread);
  }

  const document: FishCommentsDocument = { version: "0.1", threads };
  const changed = adoptedIds.length > 0 || JSON.stringify(document) !== JSON.stringify(local);
  return { document, changed, adoptedIds };
}
