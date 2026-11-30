import type { FrameElement } from "../../core/dsl/types";
import type { TrackSize } from "../../core/dsl/types";
import { trackFr, trackPx } from "../../core/layout/grid-layout";
import { ScrubInput } from "../ScrubInput";
import { t } from "../../i18n";
import { PadMode, PadModeSegmented, PadTuple, PaddingFields } from "./pad-fields";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_DENSE_CLASS, ROW_SPREAD_CLASS } from "../row-style";

export type LayoutMode = "free" | "vertical" | "horizontal" | "grid";

const STEPPER_BTN = "w-5 h-5 flex items-center justify-center rounded-ctl bg-raised border border-rule-strong text-ink-dim hover:text-ink text-ui leading-none transition-colors duration-micro ease-snap";

export const round2 = (v: number) => Math.round(v * 100) / 100;

export function refitTracks(sizes: TrackSize[], count: number, content: number, gap: number): TrackSize[] {
  const next: TrackSize[] =
    count <= sizes.length
      ? sizes.slice(0, count)
      : [...sizes, ...new Array(count - sizes.length).fill(trackFr(sizes[sizes.length - 1]) > 0 ? { fr: 1 } : mean(sizes))];
  if (next.some((t) => typeof t !== "number")) return next;
  const px = next as number[];
  const target = Math.max(0, content - Math.max(0, count - 1) * gap);
  const total = px.reduce((a, b) => a + b, 0);
  if (total <= 0 || target <= 0) return px.map(round2);
  return px.map((s) => round2((s * target) / total));
}

export const pairs = (list: TrackSize[]): { track: TrackSize; index: number }[][] => {
  const rows: { track: TrackSize; index: number }[][] = [];
  list.forEach((track, index) => {
    if (index % 2 === 0) rows.push([{ track, index }]);
    else rows[rows.length - 1].push({ track, index });
  });
  return rows;
};

const mean = (sizes: TrackSize[]): number =>
  sizes.reduce<number>((sum, s) => sum + (trackPx(s) ?? 0), 0) / Math.max(1, sizes.length);

export function StepperRow(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  axis: string;
  onDragStart: () => void;
  onDragEnd: () => void;
  onChange: (v: number, discrete?: boolean) => void;
}) {
  const step = (d: number) =>
    props.onChange(Math.min(props.max, Math.max(props.min, Math.round(props.value) + d)), true);
  return (
    <div className={ROW_SPREAD_CLASS} data-stack-count={props.axis}>
      <span className={SUB_LABEL_CLASS}>{props.label}</span>
      <div className={ROW_DENSE_CLASS}>
        <div className="w-14">
          <ScrubInput
            label=""
            value={props.value}
            min={props.min}
            max={props.max}
            step={1}
            onDragStart={props.onDragStart}
            onDragEnd={props.onDragEnd}
            onChange={props.onChange}
          />
        </div>
        <button type="button" className={STEPPER_BTN} onClick={() => step(-1)} aria-label="-1">−</button>
        <button type="button" className={STEPPER_BTN} onClick={() => step(1)} aria-label="+1">+</button>
      </div>
    </div>
  );
}

export function LayoutPaddingBlock({
  frame,
  pad,
  padMode,
  setPaddingMode,
  onDragStart,
  onDragEnd,
  onLayout,
  token,
  onOpenTokenPicker,
  onDetachToken
}: {
  frame: FrameElement;
  pad: PadTuple;
  padMode: PadMode;
  setPaddingMode: (m: PadMode) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onLayout: (patch: { padding: PadTuple }, commit?: boolean, tokenBindingsPatch?: Record<string, string | undefined>) => void;
  token?: { boundId?: string; name?: string; onDetach: () => void };
  onOpenTokenPicker?: (anchor: HTMLElement) => void;
  onDetachToken?: () => void;
}) {
  return (
    <div className="space-y-1.5" data-stack-spacing="padding">
      <div className={ROW_SPREAD_CLASS}>
        <span className={`${SUB_LABEL_CLASS} block`}>{t("stack.padding")}</span>
        <PadModeSegmented value={padMode} onChange={setPaddingMode} />
      </div>
      <PaddingFields
        pad={pad}
        mode={padMode}
        elementId={frame.id}
        kind="padding"
        tokenName={token && padMode === "1" ? token.name : undefined}
        onOpenTokenPicker={onOpenTokenPicker}
        onDetachToken={token?.boundId && onDetachToken ? onDetachToken : undefined}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onChange={(next) => onLayout({ padding: next }, false, { padding: undefined })}
      />
    </div>
  );
}
