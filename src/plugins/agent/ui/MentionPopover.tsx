import type { AgentStrings } from "../i18n";
import type { LayerOption } from "./mention-utils";

interface MentionPopoverProps {
  options: LayerOption[];
  activeIndex: number;
  strings: AgentStrings;
  onSelect: (option: LayerOption) => void;
  onHoverIndex: (index: number) => void;
}

export function MentionPopover({
  options,
  activeIndex,
  strings,
  onSelect,
  onHoverIndex
}: MentionPopoverProps) {
  return (
    <div
      role="listbox"
      data-agent-mention-popover="true"
      className="absolute left-0 right-0 bottom-full mb-1.5 z-30 rounded-panel bg-panel shadow-popover overflow-hidden select-none"
    >
      {options.length === 0 ? (
        <div className="px-3 py-2 text-row text-ink-muted">{strings.mentionNoMatches}</div>
      ) : (
        <div className="max-h-48 overflow-y-auto py-1 flex flex-col">
          {options.map((opt, idx) => {
            const active = idx === activeIndex;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(opt);
                }}
                onMouseEnter={() => onHoverIndex(idx)}
                className={`w-full px-2.5 py-1.5 flex items-center gap-2 text-left transition-colors ${
                  active ? "bg-brand-wash text-ink" : "text-ink-dim hover:bg-raised hover:text-ink"
                }`}
              >
                <span
                  className="px-1 py-0.5 rounded-swatch bg-surface border border-rule text-tag font-mono text-ink-muted shrink-0"
                  style={{ marginLeft: `${Math.min(opt.depth, 4) * 8}px` }}
                >
                  {opt.type}
                </span>
                <span className="text-ui truncate min-w-0 flex-1">{opt.label}</span>
                <span className="text-meta font-mono text-ink-muted shrink-0 truncate max-w-[110px]">
                  @{opt.id}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
