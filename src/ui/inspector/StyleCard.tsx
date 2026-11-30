import type { ComponentChildren } from "preact";
import type { JSX } from "preact";

const CARD =
  "relative flex items-center gap-2 min-h-[38px] py-1.5 rounded-swatch px-2.5 ring-1 ring-inset ring-rule transition-colors";

export const STYLE_CARD_TRAILING_BG = "bg-surface group-hover:bg-rule";

interface StyleCardProps {
  preview: ComponentChildren;
  name: string;
  subtitle?: string;
  trailing?: ComponentChildren;
  leading?: ComponentChildren;
  selected?: boolean;
  onClick?: JSX.MouseEventHandler<HTMLDivElement>;
  className?: string;
  rowProps?: Record<string, string | undefined>;
}

export function StyleCard({
  preview,
  name,
  subtitle,
  trailing,
  leading,
  selected = false,
  onClick,
  className = "",
  rowProps
}: StyleCardProps) {
  return (
    <div
      {...rowProps}
      onClick={onClick}
      className={`${CARD} bg-surface hover:bg-rule ${
        onClick ? "cursor-pointer" : ""
      } ${className}`.trim()}
    >
      {leading}
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <div className="shrink-0">{preview}</div>
        <div className="min-w-0 flex-1 flex flex-col justify-center">
          <span className="block truncate text-row text-ink leading-snug">{name}</span>
          {subtitle ? (
            <span className="block truncate text-meta text-ink-muted leading-snug">
              {subtitle}
            </span>
          ) : null}
        </div>
      </div>
      {}
      {trailing ? (
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
