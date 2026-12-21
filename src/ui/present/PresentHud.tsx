import { ChevronLeft, ChevronRight } from "lucide-react";
import { t } from "../../i18n";
import { chromeClusterClass, chromeStepClass } from "./presentChrome";

export interface PresentHudProps {
  index: number;
  total: number;
  visible: boolean;
  touch: boolean;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

export function PresentHud({ index, total, visible, touch, canPrev, canNext, onPrev, onNext }: PresentHudProps) {
  return (
    <div className={chromeClusterClass("bottom-right", visible)} onClick={(e: MouseEvent) => e.stopPropagation()}>
      <div className="flex items-center gap-0.5 rounded-dock bg-panel px-1.5 py-1 shadow-popover">
        <button
          type="button"
          aria-label={t("present.prev")}
          disabled={!canPrev}
          className={chromeStepClass(touch)}
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            onPrev();
          }}
        >
          <ChevronLeft size={14} />
        </button>

        <span data-present-counter="true" className="px-2 font-mono text-row tabular-nums text-ink">
          {index + 1} / {total}
        </span>

        <button
          type="button"
          aria-label={t("present.next")}
          disabled={!canNext}
          className={chromeStepClass(touch)}
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            onNext();
          }}
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
