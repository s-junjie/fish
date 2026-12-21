import { useState, useRef, useLayoutEffect, useCallback } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { MessageSquare, AlertCircle, Check } from "lucide-react";
import { t } from "../../i18n";
import { DARK_RING_CLASS } from "../ring-style";
import {
  resolveCommentCanvasPoint,
  canvasToViewportPoint,
  computeRelativeOffset,
  type ElementBounds
} from "../../core/comments/anchor";
import type { FishCommentsDocument, CommentTarget } from "../../core/comments/types";
import { CommentPopover } from "./CommentPopover";
import { CommentPortal } from "./comment-portal";
import { CommentComposer } from "../comments/CommentComposer";

const POPOVER_WIDTH = 360;
const PIN_SIZE = 28;

function samePx(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.5;
}

export interface CommentsOverlayProps {
  comments: FishCommentsDocument;
  pageId: string;
  viewport: { panX: number; panY: number; zoom: number };
  findElement: (elementId: string) => CommentHitBox | undefined;
  hitTestElement?: (worldX: number, worldY: number) => string | null;
  onAddComment: (target: CommentTarget, content: string) => void;
  onReplyComment: (threadId: string, content: string) => void;
  onResolveComment: (threadId: string) => void;
  onSolveCommentWithAi?: (threadId: string) => void;
  onReopenComment: (threadId: string) => void;
  onDeleteComment: (threadId: string) => void;
  onMoveComment?: (threadId: string, target: CommentTarget) => void;
  draftTarget?: CommentTarget | null;
  setDraftTarget?: (target: CommentTarget | null) => void;
  activeThreadId?: string | null;
  setActiveThreadId?: (id: string | null) => void;
  hidden?: boolean;
}

export interface CommentHitBox extends ElementBounds {
  name?: string;
  type?: string;
}

export function CommentsOverlay({
  comments,
  pageId,
  viewport,
  findElement,
  hitTestElement,
  onAddComment,
  onReplyComment,
  onResolveComment,
  onSolveCommentWithAi,
  onReopenComment,
  onDeleteComment,
  onMoveComment,
  draftTarget: propsDraftTarget,
  setDraftTarget: propsSetDraftTarget,
  activeThreadId: propsActiveThreadId,
  setActiveThreadId: propsSetActiveThreadId,
  hidden = false
}: CommentsOverlayProps) {
  const [internalActiveThreadId, setInternalActiveThreadId] = useState<string | null>(null);
  const [internalDraftTarget, setInternalDraftTarget] = useState<CommentTarget | null>(null);

  const activeThreadId = propsActiveThreadId !== undefined ? propsActiveThreadId : internalActiveThreadId;
  const setActiveThreadId = propsSetActiveThreadId ?? setInternalActiveThreadId;

  const draftTarget = propsDraftTarget !== undefined ? propsDraftTarget : internalDraftTarget;
  const setDraftTarget = propsSetDraftTarget ?? setInternalDraftTarget;

  const [draft, setDraft] = useState<{ at: CommentTarget | null; text: string }>({ at: null, text: "" });
  const draftContent = draft.at === draftTarget ? draft.text : "";
  const setDraftContent = (text: string) => setDraft({ at: draftTarget, text });
  const rootRef = useRef<HTMLDivElement>(null);
  const [origin, setOrigin] = useState({ left: 0, top: 0 });

  const [drag, setDrag] = useState<{
    threadId: string;
    clientX: number;
    clientY: number;
    hitId: string | null;
  } | null>(null);
  const dragRef = useRef<{ threadId: string; startX: number; startY: number; moved: boolean } | null>(null);

  const measureOrigin = useCallback(() => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    setOrigin((prev) =>
      samePx(prev.left, rect.left) && samePx(prev.top, rect.top)
        ? prev
        : { left: rect.left, top: rect.top }
    );
  }, []);

  useLayoutEffect(() => {
    measureOrigin();
    const node = rootRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measureOrigin);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measureOrigin]);

  const pageThreads = comments.threads.filter((t) => t.pageId === pageId);
  const activeThread = pageThreads.find((t) => t.id === activeThreadId) ?? null;

  const pinThreads = pageThreads.filter(
    (thread) => thread.status !== "resolved" || thread.id === activeThreadId
  );

  const clientToCanvas = (clientX: number, clientY: number) => ({
    x: (clientX - origin.left - viewport.panX) / viewport.zoom,
    y: (clientY - origin.top - viewport.panY) / viewport.zoom
  });

  const elementAt = (clientX: number, clientY: number): string | null => {
    const stack = document.elementsFromPoint(clientX, clientY);
    for (const node of stack) {
      const el = node as HTMLElement;
      if (el.closest?.("[data-comment-pin],[data-ui-layer=comments-overlay]")) continue;
      const id = el.closest?.("[data-element-id]")?.getAttribute("data-element-id");
      if (id && findElement(id)) return id;
    }
    if (hitTestElement) {
      const pt = clientToCanvas(clientX, clientY);
      const id = hitTestElement(pt.x, pt.y);
      if (id && findElement(id)) return id;
    }
    return null;
  };

  const startPinDrag = (threadId: string, e: PointerEvent) => {
    if (!onMoveComment) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = { threadId, startX: e.clientX, startY: e.clientY, moved: false };

    const onMove = (move: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      if (
        !current.moved &&
        Math.abs(move.clientX - current.startX) < 3 &&
        Math.abs(move.clientY - current.startY) < 3
      ) {
        return;
      }
      current.moved = true;
      setDrag({
        threadId: current.threadId,
        clientX: move.clientX,
        clientY: move.clientY,
        hitId: elementAt(move.clientX, move.clientY)
      });
    };

    const onUp = (up: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const current = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!current) return;

      if (!current.moved) {
        setDraftTarget(null);
        setActiveThreadId(activeThreadId === current.threadId ? null : current.threadId);
        return;
      }

      const point = clientToCanvas(up.clientX, up.clientY);
      const hitId = elementAt(up.clientX, up.clientY);
      const box = hitId ? findElement(hitId) : undefined;
      const target: CommentTarget =
        hitId && box
          ? {
              elementId: hitId,
              relativeOffset: computeRelativeOffset(point, box),
              canvasPoint: point,
              elementSnapshot: { name: box.name ?? hitId, type: box.type ?? "element" }
            }
          : { canvasPoint: point };
      onMoveComment(current.threadId, target);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const hasOpenCard = Boolean(activeThread || draftTarget);
  const overlayHost = useRefEffect<HTMLDivElement>(
    (el) => {
      rootRef.current = el;
      if (!hasOpenCard || typeof document.addEventListener !== "function") return;
      const closeAll = () => {
        setActiveThreadId(null);
        setDraftTarget(null);
      };
      const onPointerDown = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        if (
          target.closest(
            "[data-ui-panel=comment-popover],[data-ui-panel=comment-composer],[data-comment-pin],[data-ui-panel=right]"
          )
        ) {
          return;
        }
        closeAll();
        if (target.closest("[data-canvas-root]")) {
          e.preventDefault();
          e.stopPropagation();
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.isComposing || (e as any).keyCode === 229) return;
        if (e.key === "Escape") closeAll();
      };
      document.addEventListener("mousedown", onPointerDown, true);
      document.addEventListener("keydown", onKeyDown);
      return () => {
        document.removeEventListener("mousedown", onPointerDown, true);
        document.removeEventListener("keydown", onKeyDown);
      };
    },
    [hasOpenCard, setActiveThreadId, setDraftTarget]
  );

  const toWindowPoint = (target: CommentTarget) => {
    const point = resolveCommentCanvasPoint(target, findElement);
    const screen = canvasToViewportPoint(point, viewport);
    return { x: origin.left + screen.x, y: origin.top + screen.y };
  };

  const handleCreateDraft = () => {
    const trimmed = draftContent.trim();
    if (!trimmed || !draftTarget) return;
    onAddComment(draftTarget, trimmed);
    setDraftTarget(null);
  };


  const draftPoint = draftTarget
    ? canvasToViewportPoint(resolveCommentCanvasPoint(draftTarget, findElement), viewport)
    : null;

  if (hidden) {
    return <div ref={overlayHost} data-ui-layer="comments-overlay" className="absolute inset-0 pointer-events-none" />;
  }

  return (
    <div
      ref={overlayHost}
      data-ui-layer="comments-overlay"
      className="absolute inset-0 pointer-events-none overflow-hidden z-30"
    >
      {pinThreads.map((thread, index) => {
        const point = resolveCommentCanvasPoint(thread.target, findElement);
        const screenPt = canvasToViewportPoint(point, viewport);
        const isResolved = thread.status === "resolved";
        const isSelected = activeThreadId === thread.id;
        const isDragging = drag?.threadId === thread.id;
        const x = isDragging ? drag.clientX - origin.left : screenPt.x;
        const y = isDragging ? drag.clientY - origin.top : screenPt.y;
        const isSolid = !isResolved;
        const face = isResolved
          ? "bg-field text-ink-muted shadow-panel"
          : "bg-brand text-brand-ink fish-comment-pin";
        const selectedRing = isSelected
          ? "ring-2 ring-brand/40"
          : "";

        return (
          <button
            key={thread.id}
            type="button"
            data-comment-pin={thread.id}
            style={{ transform: `translate3d(${x}px, ${y - PIN_SIZE}px, 0)` }}
            className={`absolute left-0 top-0 p-0 bg-transparent border-0 select-none ${
              isDragging ? "pointer-events-none cursor-grabbing z-40" : "pointer-events-auto cursor-grab"
            }`}
            aria-label={t("comments.pinLabel", { n: index + 1 })}
            onPointerDown={(e) => startPinDrag(thread.id, e)}
            onKeyDown={(e) => {
              if (e.isComposing || (e as any).keyCode === 229) return;
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              setDraftTarget(null);
              setActiveThreadId(isSelected ? null : thread.id);
            }}
          >
            <div
              style={{ borderRadius: "14px 14px 14px 3px", transformOrigin: `0 ${PIN_SIZE}px` }}
              className={`w-7 h-7 flex items-center justify-center select-none transition-transform duration-micro ease-snap ${
                isSelected ? "scale-110" : "hover:scale-105"
              } ${selectedRing} ${face}`}
            >
              {isResolved ? (
                <Check size={12} className="text-ink-muted" />
              ) : point.isOrphan ? (
                <AlertCircle size={12} className={isSolid ? "text-brand-ink" : "text-measure-coral"} />
              ) : (
                <span className="font-sans text-ui font-bold leading-none select-none">{index + 1}</span>
              )}
            </div>
          </button>
        );
      })}

      {drag?.hitId && (() => {
        const box = findElement(drag.hitId);
        if (!box) return null;
        const topLeft = canvasToViewportPoint({ x: box.x, y: box.y }, viewport);
        return (
          <div
            data-comment-drop-target={drag.hitId}
            style={{
              transform: `translate3d(${topLeft.x}px, ${topLeft.y}px, 0)`,
              width: `${box.width * viewport.zoom}px`,
              height: `${box.height * viewport.zoom}px`
            }}
            className="absolute left-0 top-0 border-2 border-canvas-select rounded-swatch pointer-events-none"
          />
        );
      })()}

      {activeThread && (
        <CommentPortal anchor={toWindowPoint(activeThread.target)} width={POPOVER_WIDTH}>
          <CommentPopover
            thread={activeThread}
            isOrphan={resolveCommentCanvasPoint(activeThread.target, findElement).isOrphan}
            onReply={onReplyComment}
            onResolve={(id) => {
              onResolveComment(id);
              setActiveThreadId(null);
            }}
            onSolveWithAi={onSolveCommentWithAi}
            onReopen={onReopenComment}
            onDelete={(id) => {
              onDeleteComment(id);
              setActiveThreadId(null);
            }}
            onClose={() => setActiveThreadId(null)}
          />
        </CommentPortal>
      )}

      {draftTarget && draftPoint && (
        <>
          <div
            data-comment-draft-pin="true"
            style={{
              transform: `translate3d(${draftPoint.x}px, ${draftPoint.y - PIN_SIZE}px, 0)`,
              borderRadius: "14px 14px 14px 2px",
              transformOrigin: `0 ${PIN_SIZE}px`
            }}
            className={`absolute left-0 top-0 w-7 h-7 flex items-center justify-center bg-surface text-brand-strong border-2 border-brand ${DARK_RING_CLASS} pointer-events-none z-40 animate-pulse select-none`}
          >
            <MessageSquare size={12} className="text-brand-strong" />
          </div>
          <CommentPortal anchor={toWindowPoint(draftTarget)} width={POPOVER_WIDTH}>
            <CommentComposer
              targetLabel={
                draftTarget.elementSnapshot?.name ?? draftTarget.elementId ?? t("comments.canvasTarget")
              }
              value={draftContent}
              onInput={setDraftContent}
              onSubmit={handleCreateDraft}
              onCancel={() => setDraftTarget(null)}
            />
          </CommentPortal>
        </>
      )}
    </div>
  );
}
