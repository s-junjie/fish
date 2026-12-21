import type { ComponentChildren, JSX } from "preact";
import { X } from "lucide-react";
import { t } from "../i18n";

export interface TokenTagProps {
  name: string;
  compact?: boolean;
  value?: ComponentChildren;
  missing?: boolean;
  title?: string;
  onClick?: JSX.MouseEventHandler<HTMLDivElement>;
  onDblClick?: JSX.MouseEventHandler<HTMLDivElement>;
  onPointerDown?: JSX.PointerEventHandler<HTMLDivElement>;
  onDetach?: () => void;
  detachTitle?: string;
  className?: string;
  tagProps?: Record<string, string | undefined>;
  detachProps?: Record<string, string | undefined>;
}

export function TokenTag({
  name,
  compact = false,
  value,
  missing = false,
  title,
  onClick,
  onDblClick,
  onPointerDown,
  onDetach,
  detachTitle,
  className = "",
  tagProps,
  detachProps
}: TokenTagProps) {
  const isClickable = Boolean(onClick);

  return (
    <div
      {...tagProps}
      title={title ?? name}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onDblClick={onDblClick}
      className={`group/tag inline-flex items-center ${compact ? "gap-0.5 px-1" : "gap-1 px-1.5"} max-w-full min-w-0 h-[19px] rounded-swatch bg-raised border border-rule text-meta transition-colors ${
        isClickable ? "cursor-pointer hover:border-rule-strong" : "cursor-default"
      } ${className}`}
    >
      <span
        className={`truncate font-medium select-none ${
          missing ? "text-ink-muted italic" : "text-ink"
        }`}
      >
        {name}
      </span>
      {value !== undefined && (
        <span className="text-ink-muted font-normal shrink-0 select-none">
          {value}
        </span>
      )}
      {onDetach ? (
        <button
          type="button"
          {...detachProps}
          title={detachTitle ?? t("tokens.detach")}
          aria-label={detachTitle ?? t("tokens.detach")}
          onClick={(e) => {
            e.stopPropagation();
            onDetach();
          }}
          className="shrink-0 -mr-0.5 p-0.5 rounded-swatch text-ink-muted hover:text-ink hover:bg-raised transition-colors"
        >
          <X size={10} />
        </button>
      ) : null}
    </div>
  );
}
