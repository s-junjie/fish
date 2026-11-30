import { useState, useCallback } from "preact/hooks";
import { useHostLifecycle } from "./lifecycle";
import {
  loadInitialComments,
  setActiveComments,
  noteCommentDeleted,
  onCommentsReplaced
} from "../../core/data-bridge";
import type {
  FishCommentsDocument,
  CommentThread,
  CommentTarget,
  CommentMessage
} from "../../core/comments/types";
import { createEmptyCommentsDocument, normalizeCommentsDocument } from "../../core/comments/types";
import { computeRelativeOffset } from "../../core/comments/anchor";
import { computeParentOrigin } from "../../core/geometry/tree-coords";
import { elementWorldAABB } from "../../core/geometry/tree-hit";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";

const USER_AUTHOR = { id: "user", name: "User", role: "user" as const };

function makeMessage(content: string): CommentMessage {
  return {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    author: USER_AUTHOR,
    content,
    createdAt: new Date().toISOString()
  };
}

export function useComments(
  docRef: { current: DesignDocument },
  onPersist?: () => void
) {
  const [comments, setComments] = useState<FishCommentsDocument>(() => {
    const initial = loadInitialComments();
    setActiveComments(initial);
    return initial;
  });
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [draftTarget, setDraftTarget] = useState<CommentTarget | null>(null);

  const updateComments = useCallback(
    (next: FishCommentsDocument) => {
      setComments(next);
      setActiveComments(next);
      onPersist?.();
    },
    [onPersist]
  );

  useHostLifecycle(() => onCommentsReplaced((next) => setComments(next)));

  const handleCommentAtElement = useCallback(
    (el: DesignElement, worldPoint: { x: number; y: number }) => {
      const page = getActivePage(docRef.current);
      const parentOrigin = computeParentOrigin(page.children, el.id);
      const worldBox = elementWorldAABB(el, parentOrigin.x, parentOrigin.y);
      const offset = computeRelativeOffset(worldPoint, worldBox);
      setDraftTarget({
        elementId: el.id,
        relativeOffset: offset,
        canvasPoint: worldPoint,
        elementSnapshot: {
          name: el.name || el.type,
          type: el.type
        }
      });
      setActiveThreadId(null);
    },
    [docRef]
  );

  const handleCommentAtCanvas = useCallback((worldPoint: { x: number; y: number }) => {
    setDraftTarget({
      canvasPoint: worldPoint
    });
    setActiveThreadId(null);
  }, []);

  const handleAddComment = useCallback(
    (target: CommentTarget, content: string) => {
      const now = new Date().toISOString();
      const newThread: CommentThread = {
        id: `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        pageId: getActivePage(docRef.current).id,
        target,
        status: "open",
        createdAt: now,
        updatedAt: now,
        messages: [makeMessage(content)]
      };
      updateComments({
        ...comments,
        threads: [...comments.threads, newThread]
      });
      setDraftTarget(null);
      setActiveThreadId(null);
    },
    [comments, docRef, updateComments]
  );

  const handleReplyComment = useCallback(
    (threadId: string, content: string) => {
      updateComments({
        ...comments,
        threads: comments.threads.map((t) =>
          t.id === threadId
            ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, makeMessage(content)] }
            : t
        )
      });
      setActiveThreadId((curr) => (curr === threadId ? null : curr));
    },
    [comments, updateComments]
  );

  const setStatus = useCallback(
    (threadId: string, status: CommentThread["status"]) => {
      updateComments({
        ...comments,
        threads: comments.threads.map((t) =>
          t.id === threadId ? { ...t, status, updatedAt: new Date().toISOString() } : t
        )
      });
    },
    [comments, updateComments]
  );

  const handleResolveComment = useCallback(
    (threadId: string) => {
      setStatus(threadId, "resolved");
      setActiveThreadId((curr) => (curr === threadId ? null : curr));
    },
    [setStatus]
  );

  const handleReopenComment = useCallback(
    (threadId: string) => setStatus(threadId, "open"),
    [setStatus]
  );

  const handleMoveComment = useCallback(
    (threadId: string, target: CommentTarget) => {
      updateComments({
        ...comments,
        threads: comments.threads.map((t) =>
          t.id === threadId ? { ...t, target, updatedAt: new Date().toISOString() } : t
        )
      });
    },
    [comments, updateComments]
  );

  const handleDeleteComment = useCallback(
    (threadId: string) => {
      noteCommentDeleted(threadId);
      updateComments({
        ...comments,
        threads: comments.threads.filter((t) => t.id !== threadId)
      });
      if (activeThreadId === threadId) setActiveThreadId(null);
    },
    [comments, activeThreadId, updateComments]
  );

  const replaceComments = useCallback(
    (raw: unknown) => {
      const next = normalizeCommentsDocument(raw) ?? createEmptyCommentsDocument();
      updateComments(next);
      setActiveThreadId(null);
      setDraftTarget(null);
    },
    [updateComments]
  );

  return {
    comments,
    activeThreadId,
    setActiveThreadId,
    draftTarget,
    setDraftTarget,
    handleCommentAtElement,
    handleCommentAtCanvas,
    handleAddComment,
    handleReplyComment,
    handleResolveComment,
    handleReopenComment,
    handleMoveComment,
    handleDeleteComment,
    replaceComments
  };
}
