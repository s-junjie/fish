import { Plus, Minus } from "lucide-react";
import { t } from "../../i18n";
import { formatZoomPercent } from "../../core/geometry/viewport";
import { Button } from "../Button";
import { ScaleModeIcon } from "../scale-icons";

interface ZoomControlProps {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  onZoomActualSize: () => void;
}

export function ZoomControl({ zoom, onZoomIn, onZoomOut, onZoomFit, onZoomActualSize }: ZoomControlProps) {
  return (
    <div data-zoom-control="true" className="shrink-0 flex items-center">
      <div className="flex items-center gap-0.5">
        <Button
          size="iconLg"
          onClick={onZoomOut}
          data-zoom-out="true"
          title={t("zoom.out")}
          aria-label={t("zoom.out")}
        >
          <Minus size={13} />
        </Button>
        {}
        <button
          type="button"
          data-zoom-value="true"
          onClick={onZoomActualSize}
          title={t("zoom.actual")}
          aria-label={t("zoom.actual")}
          className="px-1 text-center text-row text-brand-strong tabular-nums select-none rounded-swatch py-0.5 hover:bg-raised transition-colors duration-micro ease-snap cursor-default"
        >
          {formatZoomPercent(zoom)}
        </button>
        <Button
          size="iconLg"
          onClick={onZoomIn}
          data-zoom-in="true"
          title={t("zoom.in")}
          aria-label={t("zoom.in")}
        >
          <Plus size={13} />
        </Button>
        {}
        <div className="w-px h-4 bg-rule-strong mx-1.5" aria-hidden="true" />
        {}
        {}
        <Button
          size="iconLg"
          onClick={onZoomFit}
          data-zoom-fit="true"
          title={t("zoom.fit")}
          aria-label={t("zoom.fit")}
        >
          <ScaleModeIcon mode="fill" size={13} />
        </Button>
      </div>
    </div>
  );
}
