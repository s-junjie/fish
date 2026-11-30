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
      <div className="flex items-center gap-1.5 rounded-full bg-panel/90 px-2 py-1 shadow-modal backdrop-blur border border-rule/40">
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

        <span data-present-counter="true" className="px-2 text-row tabular-nums font-medium text-ink">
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
