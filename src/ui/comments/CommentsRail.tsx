import { X, MessageSquare } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../Button";
import { TITLE_BAR_HEIGHT } from "../toolbar/titlebar-layout";
import { CommentsPanel, type CommentsPanelProps } from "./CommentsPanel";

export interface CommentsRailProps extends CommentsPanelProps {
  hidden?: boolean;
  onExit: () => void;
}

export function CommentsRail({ hidden = false, onExit, ...panel }: CommentsRailProps) {
  return (
    <div
      data-ui-panel="right"
      data-comment-rail="true"
      style={{ top: 0, paddingTop: TITLE_BAR_HEIGHT + 12 }}
      className={`fixed right-0 bottom-0 w-72 bg-surface border-l border-rule flex flex-col z-20 shrink-0 text-ui overflow-hidden transition-[transform,opacity] duration-slide ease-slide ${
        hidden ? "translate-x-full opacity-0 pointer-events-none" : "translate-x-0 opacity-100"
      }`}
    >
      <div className="h-10 px-3 border-b border-rule flex items-center justify-between gap-2 shrink-0">
        <span className="font-sans text-displaySm text-ink flex items-center gap-1.5 min-w-0">
          <MessageSquare size={12} className="text-brand-strong shrink-0" />
          <span className="truncate">{t("comments.tab")}</span>
        </span>
        <Button
          size="icon"
          type="button"
          onClick={onExit}
          title={t("comments.exit")}
          aria-label={t("comments.exit")}
        >
          <X size={12} />
        </Button>
      </div>

      <CommentsPanel {...panel} />
    </div>
  );
}
