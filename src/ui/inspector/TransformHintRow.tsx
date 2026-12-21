import { RotateCcw } from "lucide-react";
import { Button } from "../Button";
import { MODIFIED_DOT_BASE_CLASS } from "../modified-dot";
import { ROW_DENSE_CLASS } from "../row-style";

interface TransformHintRowProps {
  kind: "offset" | "scale";
  label: string;
  readout: string;
  title: string;
  resetTitle: string;
  locked?: boolean;
  onOpen?: (anchor: HTMLElement) => void;
  onReset: () => void;
}

export function TransformHintRow({
  kind,
  label,
  readout,
  title,
  resetTitle,
  locked = false,
  onOpen,
  onReset
}: TransformHintRowProps) {
  return (
    <div data-transform-hint={kind} className={ROW_DENSE_CLASS}>
      <button
        type="button"
        data-transform-hint-open={kind}
        onClick={(e) => onOpen?.(e.currentTarget)}
        title={title}
        className="flex-1 min-w-0 h-5 px-[7px] rounded-swatch bg-surface border border-rule hover:bg-raised hover:border-rule-strong flex items-center justify-between gap-2 text-meta transition-colors duration-micro ease-snap cursor-default"
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <span aria-hidden="true" className={`shrink-0 ${MODIFIED_DOT_BASE_CLASS}`} />
          <span className="truncate text-ink-dim">{label}</span>
        </span>
        <span className="shrink-0 tabular-nums text-brand-strong">{readout}</span>
      </button>
      {!locked && (
        <Button
          variant="ghost"
          size="icon"
          data-transform-hint-reset={kind}
          onClick={onReset}
          title={resetTitle}
          aria-label={resetTitle}
        >
          <RotateCcw size={11} />
        </Button>
      )}
    </div>
  );
}
