import { useRef } from "preact/hooks";
import { t } from "../i18n";
import { SLIDER_KNOB_CLASS } from "./slider-style";
import { MIXED_LABEL } from "./inspector/mixed";

interface SliderRowProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onReset?: () => void;
  neutralAt?: number;
  mixed?: boolean;
  title?: string;
  dataSlider?: string;
}

const MIN = -100;
const MAX = 100;
export const SNAP_TO_NEUTRAL = 6;

export function snapToNeutral(raw: number, neutral: number): number {
  return Math.abs(raw - neutral) <= SNAP_TO_NEUTRAL ? neutral : raw;
}

export function SliderRow({
  label,
  value,
  onChange,
  onDragStart,
  onDragEnd,
  onReset,
  neutralAt = 0,
  mixed = false,
  title,
  dataSlider
}: SliderRowProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  const valueAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return value;
    const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return snapToNeutral(Math.round(MIN + pct * (MAX - MIN)), neutralAt);
  };

  const pct = ((Math.min(MAX, Math.max(MIN, value)) - MIN) / (MAX - MIN)) * 100;
  const neutralPct = ((Math.min(MAX, Math.max(MIN, neutralAt)) - MIN) / (MAX - MIN)) * 100;
  const fillLeft = Math.min(neutralPct, pct);
  const fillWidth = Math.abs(pct - neutralPct);

  return (
    <div className={`space-y-1${mixed ? " opacity-50" : ""}`} data-slider={dataSlider} data-mixed={mixed ? "true" : undefined}>
      <span
        className="block truncate text-unit text-ink-dim select-none hover:text-ink transition-colors duration-micro ease-snap"
        title={onReset ? `${title ?? label} — ${t("adjust.resetHint")}` : title ?? label}
        onDblClick={onReset}
      >
        {label}
      </span>

      <div className="px-[7px]">
        <div
          ref={trackRef}
          data-slider-track={dataSlider}
          className="relative w-full h-2 cursor-ew-resize touch-none"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            dragging.current = true;
            onDragStart?.();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            onChange(valueAt(e.clientX));
          }}
          onPointerMove={(e) => {
            if (!dragging.current) return;
            onChange(valueAt(e.clientX));
          }}
          onPointerUp={(e) => {
            if (!dragging.current) return;
            dragging.current = false;
            try {
              (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
            } catch {}
            onDragEnd?.();
          }}
        >
          {}
          <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-[1px] bg-inset">
            {}
            {neutralPct > 0 && neutralPct < 100 && (
              <div
                data-slider-neutral={dataSlider}
                className="absolute inset-y-0 w-px bg-rule-strong"
                style={{ left: `${neutralPct}%` }}
              />
            )}
            <div
              data-slider-fill={dataSlider}
              className="absolute inset-y-0 rounded-[1px] bg-brand"
              style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
            />
          </div>
          <div
            data-slider-knob={dataSlider}
            className={SLIDER_KNOB_CLASS}
            style={{ left: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
