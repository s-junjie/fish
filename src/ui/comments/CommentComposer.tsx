import { useRefEffect } from "../hooks/lifecycle";
import { t } from "../../i18n";
import { PanelHeader } from "../PanelHeader";
import { POPOVER_SURFACE_CLASS } from "../menu-style";
import { CommentInput } from "./CommentInput";

export interface CommentComposerProps {
  targetLabel: string;
  value: string;
  onInput: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export function CommentComposer({ targetLabel, value, onInput, onSubmit, onCancel }: CommentComposerProps) {
  const inputHost = useRefEffect<HTMLTextAreaElement>((el) => {
    const id = setTimeout(() => el.focus(), 60);
    return () => clearTimeout(id);
  });

  return (
    <div
      data-ui-panel="comment-composer"
      className={`${POPOVER_SURFACE_CLASS} px-2.5 pt-2 pb-2.5 flex flex-col gap-2 font-sans text-ui text-ink`}
      onClick={(e) => e.stopPropagation()}
    >
      <div data-comment-drag-handle="true" className="min-w-0 cursor-grab active:cursor-grabbing">
        <PanelHeader
          title={<span className="truncate">{targetLabel}</span>}
          titleClassName="min-w-0 truncate"
          onClose={onCancel}
          className="pb-1.5 border-b border-rule"
        />
      </div>
      <div className="flex items-end gap-2 pt-0.5">
        <div className="w-6 h-6 rounded-full bg-raised border border-rule flex items-center justify-center text-row text-ink font-sans shrink-0 mb-0.5">
          U
        </div>
        <CommentInput
          value={value}
          onInput={onInput}
          onSubmit={onSubmit}
          onCancel={onCancel}
          placeholder={t("comments.placeholder")}
          inputRef={inputHost}
        />
      </div>
    </div>
  );
}
