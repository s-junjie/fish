import { useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { Check, Sparkles, Trash2, RotateCcw, AlertCircle } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../Button";
import { PanelHeader } from "../PanelHeader";
import { POPOVER_SURFACE_CLASS } from "../menu-style";
import { CommentInput } from "../comments/CommentInput";
import type { CommentThread } from "../../core/comments/types";

export interface CommentPopoverProps {
  thread: CommentThread;
  isOrphan?: boolean;
  onReply: (threadId: string, content: string) => void;
  onResolve: (threadId: string) => void;
  onSolveWithAi?: (threadId: string) => void;
  onReopen: (threadId: string) => void;
  onDelete: (threadId: string) => void;
  onClose: () => void;
}

const STATUS_DOT_CLASS: Record<CommentThread["status"], string> = {
  open: "bg-brand",
  suggested: "bg-brand",
  resolved: "bg-ink-muted",
  archived: "bg-ink-muted"
};

export function CommentPopover({
  thread,
  isOrphan,
  onReply,
  onResolve,
  onSolveWithAi,
  onReopen,
  onDelete,
  onClose
}: CommentPopoverProps) {
  const [replyText, setReplyText] = useState("");
  const replyHost = useRefEffect<HTMLTextAreaElement>((el) => el.focus(), [thread.id]);

  const isResolved = thread.status === "resolved";

  const handleSend = () => {
    const trimmed = replyText.trim();
    if (!trimmed) return;
    onReply(thread.id, trimmed);
    if (isResolved) onReopen(thread.id);
    setReplyText("");
    onClose();
  };

  const targetName =
    thread.target.elementSnapshot?.name ?? thread.target.elementId ?? t("comments.canvasTarget");

  return (
    <div
      data-ui-panel="comment-popover"
      data-thread-id={thread.id}
      className={`${POPOVER_SURFACE_CLASS} p-2.5 flex flex-col gap-2 font-sans text-ui text-ink`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.isComposing || (e as any).keyCode === 229) return;
        if (e.key === "Escape") onClose();
      }}
    >
      <div data-comment-drag-handle="true" className="min-w-0 cursor-grab active:cursor-grabbing">
        <PanelHeader
          title={
            <span className="flex items-center gap-1.5 min-w-0">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT_CLASS[thread.status]}`} />
              <span className="truncate">{targetName}</span>
              {isOrphan && (
                <span className="text-measure-coral shrink-0" title={t("comments.orphanNotice")}>
                  <AlertCircle size={11} />
                </span>
              )}
            </span>
          }
          titleClassName="min-w-0 truncate"
          onClose={onClose}
          actions={
            <>
              {isResolved ? (
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => onReopen(thread.id)}
                  title={t("comments.reopen")}
                  aria-label={t("comments.reopen")}
                >
                  <RotateCcw size={13} />
                </Button>
              ) : (
                <>
                  {onSolveWithAi && (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => {
                        onSolveWithAi(thread.id);
                        onClose();
                      }}
                      title={t("comments.solveWithAi")}
                      aria-label={t("comments.solveWithAi")}
                    >
                      <Sparkles size={13} />
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => {
                      onResolve(thread.id);
                      onClose();
                    }}
                    title={t("comments.resolve")}
                    aria-label={t("comments.resolve")}
                  >
                    <Check size={13} />
                  </Button>
                </>
              )}
              <Button
                size="icon"
                variant="danger"
                onClick={() => onDelete(thread.id)}
                title={t("comments.delete")}
                aria-label={t("comments.delete")}
              >
                <Trash2 size={13} />
              </Button>
            </>
          }
          className="pb-1.5 border-b border-rule"
        />
      </div>

      <div className="flex flex-col gap-3 max-h-56 overflow-y-auto pr-1">
        {thread.messages.map((msg) => {
          const isAi = msg.author.role === "ai";
          const initial = msg.author.name ? msg.author.name.charAt(0).toUpperCase() : (isAi ? "A" : "U");
          return (
            <div key={msg.id} className="flex items-start gap-2">
              <div
                className={`w-6 h-6 rounded-full flex items-center justify-center text-row font-sans shrink-0 border select-none ${
                  isAi
                    ? "bg-brand-wash text-brand-strong border-brand/30"
                    : "bg-raised text-ink border-rule"
                }`}
              >
                {initial}
              </div>
              <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className={`text-row ${isAi ? "text-brand-strong" : "text-ink"}`}>{msg.author.name}</span>
                <p className="text-ink text-ui whitespace-pre-wrap break-words leading-snug">
                  {msg.content}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      <div className="pt-2 border-t border-rule flex items-end gap-2">
        <div className="w-6 h-6 rounded-full bg-raised border border-rule flex items-center justify-center text-row text-ink font-sans shrink-0 mb-0.5">
          U
        </div>
        <CommentInput
          value={replyText}
          onInput={setReplyText}
          onSubmit={handleSend}
          placeholder={t("comments.replyPlaceholder")}
          inputRef={replyHost}
        />
      </div>
    </div>
  );
}
