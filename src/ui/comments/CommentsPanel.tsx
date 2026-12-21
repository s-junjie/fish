import { useMemo, useState } from "preact/hooks";
import { Check, Sparkles, Trash2, RotateCcw } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../Button";
import { SUB_LABEL_CLASS } from "../label-tier";
import { SegmentedControl } from "../SegmentedControl";
import type { CommentThread, FishCommentsDocument } from "../../core/comments/types";

export type CommentFilter = "all" | "open" | "resolved";

export interface CommentsPanelProps {
  comments: FishCommentsDocument;
  pageId: string;
  pageNames: Record<string, string>;
  activeThreadId?: string | null;
  onFocusThread: (threadId: string) => void;
  onResolve: (threadId: string) => void;
  onSolveWithAi?: (threadId: string) => void;
  onReopen: (threadId: string) => void;
  onDelete: (threadId: string) => void;
}

const EMPTY_HINT_CLASS = "px-2 py-6 text-center text-row leading-snug text-ink-muted select-none";

function ThreadRow({
  thread,
  active,
  pageLabel,
  onFocus,
  onResolve,
  onSolveWithAi,
  onReopen,
  onDelete
}: {
  thread: CommentThread;
  active: boolean;
  pageLabel?: string;
  onFocus: () => void;
  onResolve: () => void;
  onSolveWithAi?: () => void;
  onReopen: () => void;
  onDelete: () => void;
}) {
  const last = thread.messages[thread.messages.length - 1];
  const resolved = thread.status === "resolved";

  return (
    <div
      data-comment-row={thread.id}
      role="button"
      tabIndex={0}
      onClick={onFocus}
      onKeyDown={(e) => {
        if (e.isComposing || (e as any).keyCode === 229) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onFocus();
        }
      }}
      className={`group relative flex flex-col gap-1 px-2 py-2 rounded-ctl cursor-default font-sans transition-colors duration-micro ease-snap ${
        active ? "bg-selection" : "hover:bg-selection-subtree-solid"
      }`}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            resolved ? "bg-ink-muted" : "bg-brand"
          }`}
        />
        <span className="text-row text-ink truncate flex-1">
          {thread.target.elementSnapshot?.name ?? thread.target.elementId ?? t("comments.canvasTarget")}
        </span>
        <div className="absolute right-1.5 top-2 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity duration-micro">
          {resolved ? (
            <Button
              size="icon"
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                onReopen();
              }}
              title={t("comments.reopen")}
              aria-label={t("comments.reopen")}
            >
              <RotateCcw size={12} />
            </Button>
          ) : (
            <>
              {onSolveWithAi && (
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSolveWithAi();
                  }}
                  title={t("comments.solveWithAi")}
                  aria-label={t("comments.solveWithAi")}
                >
                  <Sparkles size={12} />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  onResolve();
                }}
                title={t("comments.resolve")}
                aria-label={t("comments.resolve")}
              >
                <Check size={12} />
              </Button>
            </>
          )}
          <Button
            size="icon"
            variant="danger"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            title={t("comments.delete")}
            aria-label={t("comments.delete")}
          >
            <Trash2 size={12} />
          </Button>
        </div>
      </div>

      <p
        className={`text-ui leading-snug break-words line-clamp-2 ${
          resolved ? "text-ink-muted" : "text-ink-dim"
        }`}
      >
        {last?.content ?? ""}
      </p>

      <div className="flex items-center gap-1.5">
        {pageLabel && (
          <span className={`${SUB_LABEL_CLASS} shrink-0 max-w-[9rem] truncate`} title={pageLabel}>
            {pageLabel}
          </span>
        )}
        <span className="text-meta text-ink-muted">
          {(() => {
            const replies = thread.messages.length - 1;
            if (replies <= 0) return t("comments.noReplies");
            return t("comments.replies", { n: replies });
          })()}
        </span>
      </div>
    </div>
  );
}

export function visibleThreads(threads: CommentThread[], filter: CommentFilter): CommentThread[] {
  const matches = (thread: CommentThread) =>
    filter === "all"
      ? true
      : filter === "resolved"
      ? thread.status === "resolved"
      : thread.status !== "resolved";
  return threads
    .filter(matches)
    .slice()
    .sort((a, b) => {
      const aDone = a.status === "resolved" ? 1 : 0;
      const bDone = b.status === "resolved" ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

export function spansPages(threads: CommentThread[]): boolean {
  return new Set(threads.map((thread) => thread.pageId)).size > 1;
}

export function CommentsPanel({
  comments,
  pageId,
  pageNames,
  activeThreadId,
  onFocusThread,
  onResolve,
  onSolveWithAi,
  onReopen,
  onDelete
}: CommentsPanelProps) {
  const [filter, setFilter] = useState<CommentFilter>("all");

  const visible = useMemo(() => visibleThreads(comments.threads, filter), [comments.threads, filter]);
  const multiPage = useMemo(() => spansPages(comments.threads), [comments.threads]);

  return (
    <div data-ui-panel="comments" className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 pt-2 pb-1.5 shrink-0">
        <SegmentedControl<CommentFilter>
          value={filter}
          onChange={setFilter}
          className="w-full"
          rowProps={{ "data-comment-filter": "true" }}
          items={[
            { value: "all", label: t("comments.filterAll"), grow: true },
            { value: "open", label: t("comments.filterOpen"), grow: true },
            { value: "resolved", label: t("comments.filterResolved"), grow: true }
          ]}
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-1.5">
        {visible.length === 0 ? (
          <p className={EMPTY_HINT_CLASS}>
            {filter === "resolved" ? t("comments.emptyResolved") : t("comments.emptyHint")}
          </p>
        ) : (
          visible.map((thread) => (
            <ThreadRow
              key={thread.id}
              thread={thread}
              active={activeThreadId === thread.id}
              pageLabel={
                multiPage
                  ? pageNames[thread.pageId] ?? thread.pageId
                  : undefined
              }
              onFocus={() => onFocusThread(thread.id)}
              onResolve={() => onResolve(thread.id)}
              onSolveWithAi={onSolveWithAi ? () => onSolveWithAi(thread.id) : undefined}
              onReopen={() => onReopen(thread.id)}
              onDelete={() => onDelete(thread.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}
