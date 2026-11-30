import { FishCommentsDocument, createEmptyCommentsDocument } from "./types";
import { mergeCommentsDocuments } from "./merge";
import { fileIdFromHtml, readFileIdFromShell } from "../persistence/file-identity";

export const COMMENTS_BLOCK_RE = /<script\s+id=["']fish-comments["'][^>]*>([\s\S]*?)<\/script>/i;
const DOC_BLOCK_RE = /<script\s+id=["']design-doc["'][^>]*>([\s\S]*?)<\/script>/i;

let activeCommentsDoc: FishCommentsDocument | null = null;

const deletedCommentIds = new Set<string>();

const commentsReplacedListeners = new Set<(comments: FishCommentsDocument) => void>();

export function setActiveComments(comments: FishCommentsDocument | null): void {
  activeCommentsDoc = comments;
}

export function getActiveComments(): FishCommentsDocument | null {
  return activeCommentsDoc;
}

export function noteCommentDeleted(threadId: string): void {
  deletedCommentIds.add(threadId);
}

export function clearDeletedCommentIds(): void {
  deletedCommentIds.clear();
}

export function onCommentsReplaced(listener: (comments: FishCommentsDocument) => void): () => void {
  commentsReplacedListeners.add(listener);
  return () => commentsReplacedListeners.delete(listener);
}

function readCommentsJson(text: string): FishCommentsDocument | null {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.threads)) {
      return {
        version: parsed.version || "0.1",
        threads: parsed.threads
      };
    }
  } catch (err) {
    console.warn("FISH: Failed to parse embedded #fish-comments JSON:", err);
  }
  return null;
}

export function parseCommentsBlock(html: string): FishCommentsDocument {
  const body = COMMENTS_BLOCK_RE.exec(html)?.[1]?.trim();
  if (!body) return createEmptyCommentsDocument();
  return readCommentsJson(body) ?? createEmptyCommentsDocument();
}

export function loadInitialComments(): FishCommentsDocument {
  if (typeof document === "undefined") {
    return createEmptyCommentsDocument();
  }
  const scriptEl = document.getElementById("fish-comments");
  if (!scriptEl || !scriptEl.textContent || !scriptEl.textContent.trim()) {
    return createEmptyCommentsDocument();
  }
  return readCommentsJson(scriptEl.textContent) ?? createEmptyCommentsDocument();
}

export function spliceCommentsBlock(html: string, comments: FishCommentsDocument): string {
  const hasComments = comments.threads.length > 0;
  const commentsJson = hasComments
    ? JSON.stringify(comments, null, 2).replace(/<\//g, "\\u003c/")
    : "";
  const commentsScriptBlock = hasComments
    ? `\n  <script id="fish-comments" type="application/json">\n${commentsJson}\n  </script>`
    : "";

  if (COMMENTS_BLOCK_RE.test(html)) {
    if (hasComments) {
      return html.replace(COMMENTS_BLOCK_RE, () => commentsScriptBlock.trim());
    }
    return html.replace(new RegExp(`\\s*${COMMENTS_BLOCK_RE.source}`, "i"), "");
  }

  if (DOC_BLOCK_RE.test(html)) {
    if (!hasComments) return html;
    return html.replace(DOC_BLOCK_RE, (match) => `${match}${commentsScriptBlock}`);
  }

  return html;
}

export function reconcileCommentsWithFile(text: string | undefined): FishCommentsDocument | undefined {
  if (!text) return undefined;
  const targetId = fileIdFromHtml(text);
  const ownId = readFileIdFromShell();
  if (!targetId || !ownId || targetId !== ownId) return undefined;
  return adoptRemoteComments(parseCommentsBlock(text));
}

export function reconcileCommentsBlock(
  fileId: string | undefined,
  commentsJson: string | undefined
): FishCommentsDocument | undefined {
  const ownId = readFileIdFromShell();
  if (!fileId || !ownId || fileId !== ownId) return undefined;
  return adoptRemoteComments(readCommentsJson(commentsJson ?? "") ?? createEmptyCommentsDocument());
}

function adoptRemoteComments(remote: FishCommentsDocument): FishCommentsDocument | undefined {
  const local = activeCommentsDoc;
  if (!local) {
    if (remote.threads.length === 0) return undefined;
    setActiveComments(remote);
    return remote;
  }

  const { document, changed } = mergeCommentsDocuments(local, remote, deletedCommentIds);
  if (!changed) return local;
  setActiveComments(document);
  for (const listener of commentsReplacedListeners) listener(document);
  return document;
}

