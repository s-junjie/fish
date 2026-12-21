import { useState, useCallback, useRef } from "preact/hooks";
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
import { AI_AUTHOR, createEmptyCommentsDocument, normalizeCommentsDocument } from "../../core/comments/types";
import { computeRelativeOffset, resolveElementWorldBox } from "../../core/comments/anchor";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";

const USER_AUTHOR = { id: "user", name: "User", role: "user" as const };

function makeMessage(content: string, asAi = false): CommentMessage {
  return {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    author: asAi ? AI_AUTHOR : USER_AUTHOR,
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
  const commentsRef = useRef(comments);
  commentsRef.current = comments;

  const updateComments = useCallback(
    (next: FishCommentsDocument) => {
      commentsRef.current = next;
      setComments(next);
      setActiveComments(next);
      onPersist?.();
    },
    [onPersist]
  );

  useHostLifecycle(() => onCommentsReplaced((next) => setComments(next)));

  const handleCommentAtElement = useCallback(
    (el: DesignElement, worldPoint: { x: number; y: number }) => {
      const worldBox = resolveElementWorldBox(docRef.current, el);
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
        ...commentsRef.current,
        threads: [...commentsRef.current.threads, newThread]
      });
      setDraftTarget(null);
      setActiveThreadId(null);
    },
    [docRef, updateComments]
  );

  const handleReplyComment = useCallback(
    (threadId: string, content: string, asAi = false) => {
      updateComments({
        ...commentsRef.current,
        threads: commentsRef.current.threads.map((t) =>
          t.id === threadId
            ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, makeMessage(content, asAi)] }
            : t
        )
      });
      setActiveThreadId((curr) => (curr === threadId ? null : curr));
    },
    [updateComments]
  );

  const setStatus = useCallback(
    (threadId: string, status: CommentThread["status"]) => {
      updateComments({
        ...commentsRef.current,
        threads: commentsRef.current.threads.map((t) =>
          t.id === threadId ? { ...t, status, updatedAt: new Date().toISOString() } : t
        )
      });
    },
    [updateComments]
  );

  const handleResolveComment = useCallback(
    (threadId: string, replyContent?: string, asAi = false) => {
      const now = new Date().toISOString();
      updateComments({
        ...commentsRef.current,
        threads: commentsRef.current.threads.map((t) =>
          t.id === threadId
            ? {
                ...t,
                status: "resolved",
                updatedAt: now,
                messages: replyContent ? [...t.messages, makeMessage(replyContent, asAi)] : t.messages
              }
            : t
        )
      });
      setActiveThreadId((curr) => (curr === threadId ? null : curr));
    },
    [updateComments]
  );

  const handleReopenComment = useCallback(
    (threadId: string) => setStatus(threadId, "open"),
    [setStatus]
  );

  const handleMoveComment = useCallback(
    (threadId: string, target: CommentTarget) => {
      updateComments({
        ...commentsRef.current,
        threads: commentsRef.current.threads.map((t) =>
          t.id === threadId ? { ...t, target, updatedAt: new Date().toISOString() } : t
        )
      });
    },
    [updateComments]
  );

  const handleDeleteComment = useCallback(
    (threadId: string) => {
      noteCommentDeleted(threadId);
      updateComments({
        ...commentsRef.current,
        threads: commentsRef.current.threads.filter((t) => t.id !== threadId)
      });
      if (activeThreadId === threadId) setActiveThreadId(null);
    },
    [activeThreadId, updateComments]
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
