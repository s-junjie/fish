import { ArrowUp } from "lucide-react";
import { t } from "../../i18n";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";

const MAX_COMMENT_INPUT_HEIGHT = 120;

export function resizeCommentTextarea(el: HTMLTextAreaElement): void {
  el.style.height = "auto";
  const nextHeight = Math.min(el.scrollHeight, MAX_COMMENT_INPUT_HEIGHT);
  if (nextHeight > 0) el.style.height = `${nextHeight}px`;
  el.style.overflowY = el.scrollHeight > MAX_COMMENT_INPUT_HEIGHT ? "auto" : "hidden";
}

export interface CommentInputProps {
  value: string;
  onInput: (value: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  placeholder: string;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
}

export function CommentInput({
  value,
  onInput,
  onSubmit,
  onCancel,
  placeholder,
  inputRef
}: CommentInputProps) {
  const resizeRef = useRefEffect<HTMLTextAreaElement>((el) => {
    resizeCommentTextarea(el);
  }, [value]);

  const mergedRef = inputRef ? mergeRefs(resizeRef, inputRef) : resizeRef;
  const canSubmit = value.trim().length > 0;

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || (e as any).keyCode === 229) return;
    if (e.key === "Escape" && onCancel) {
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (canSubmit) onSubmit();
    }
  };

  return (
    <div className="flex-1 min-w-0 relative flex items-end gap-1.5 bg-field rounded-dock border border-rule focus-within:border-rule-strong transition-colors pl-3 pr-1 py-1">
      <textarea
        ref={mergedRef}
        rows={1}
        value={value}
        onInput={(e) => {
          const target = e.currentTarget as HTMLTextAreaElement;
          resizeCommentTextarea(target);
          onInput(target.value);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full min-h-[20px] bg-transparent text-ui text-ink border-0 p-0 resize-none focus:outline-none placeholder:text-ink-muted"
      />
      <button
        type="button"
        disabled={!canSubmit}
        onClick={onSubmit}
        aria-label={t("comments.send")}
        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-[background-color,color,opacity] ${
          canSubmit
            ? "bg-ink text-panel hover:opacity-90 cursor-pointer"
            : "bg-raised text-ink-muted opacity-40 cursor-default"
        }`}
      >
        <ArrowUp size={11} strokeWidth={1.75} />
      </button>
    </div>
  );
}
