import type { ComponentChildren } from "preact";
import { ChevronRight } from "lucide-react";

export function RailSectionHeader({
  label,
  collapsed,
  onToggle,
  trailing,
}: {
  label: string;
  collapsed: boolean;
  onToggle: () => void;
  trailing?: ComponentChildren;
}) {
  return (
    <div className="relative flex items-center justify-between gap-2 pl-2.5 pr-2 pb-1 pt-2 shrink-0 select-none">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex items-center gap-1 font-sans text-micro uppercase text-ink-muted hover:text-ink-dim transition-colors duration-micro ease-snap cursor-default"
      >
        <ChevronRight
          size={11}
          className={`transition-transform duration-micro ease-snap ${collapsed ? "" : "rotate-90"}`}
        />
        <span>{label}</span>
      </button>
      {trailing}
    </div>
  );
}
