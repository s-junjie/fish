import type { ComponentChildren, JSX } from "preact";

const CARD =
  "relative flex items-center gap-2 h-[30px] rounded-ctl px-2 transition-colors duration-micro ease-snap";

export const STYLE_CARD_TRAILING_BG = "bg-field group-hover:bg-field-active";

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
      className={`${CARD} ${selected ? "bg-brand-wash" : "bg-field hover:bg-field-active"} ${
        onClick ? "cursor-pointer" : ""
      } ${className}`.trim()}
    >
      {leading}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <div className="shrink-0">{preview}</div>
        <div className="min-w-0 flex-1 flex items-center gap-1.5 overflow-hidden">
          <span className="min-w-0 truncate text-row text-ink leading-none">{name}</span>
          {subtitle ? (
            <span className="min-w-0 truncate font-mono text-meta text-ink-muted leading-none">
              {subtitle}
            </span>
          ) : null}
        </div>
      </div>
      {trailing ? (
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
