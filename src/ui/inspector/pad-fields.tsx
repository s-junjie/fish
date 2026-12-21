import { ScrubInput } from "../ScrubInput";
import { SegmentedControl } from "../SegmentedControl";
import { t } from "../../i18n";
import { spacingScrubHooks } from "../hooks/spacing-scrub";
import { SpacingKind } from "../../core/geometry/spacing-bands";
import { PanelLeftDashed, PanelRightDashed } from "lucide-react";

export type PadMode = "1" | "2" | "4";
export type PadTuple = [number, number, number, number];

function AxisPaddingIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 12h18M12 3v18" />
    </svg>
  );
}

function UniformPaddingIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <rect x="8.5" y="8.5" width="7" height="7" rx="1" />
    </svg>
  );
}

function SidesPaddingIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21" />
    </svg>
  );
}
export function PadModeSegmented({
  value,
  onChange
}: {
  value: PadMode;
  onChange: (next: PadMode) => void;
}) {
  return (
    <SegmentedControl<PadMode>
      items={[
        { value: "1", icon: <UniformPaddingIcon />, title: t("stack.paddingModeAll") },
        { value: "2", icon: <AxisPaddingIcon />, title: t("stack.paddingModeAxis") },
        { value: "4", icon: <SidesPaddingIcon />, title: t("stack.paddingModeSides") }
      ]}
      value={value}
      onChange={onChange}
    />
  );
}

export function PaddingFields({
  pad,
  mode,
  elementId,
  kind,
  min = 0,
  tokenName,
  onDetachToken,
  onOpenTokenPicker,
  onDragStart,
  onDragEnd,
  onChange
}: {
  pad: PadTuple;
  mode: PadMode;
  elementId: string;
  kind: Extract<SpacingKind, "padding" | "margin">;
  min?: number;
  tokenName?: string;
  onDetachToken?: () => void;
  onOpenTokenPicker?: (anchor: HTMLElement) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onChange: (next: PadTuple) => void;
}) {
  const [pt, pr, pb, pl] = pad;

  const sidesOf = (side: number): number[] =>
    mode === "1" ? [0, 1, 2, 3] : mode === "2" ? (side === 0 ? [0, 2] : [1, 3]) : [side];
  const scrub = (side: number) =>
    spacingScrubHooks({ elementId, kind, sides: sidesOf(side) }, onDragStart, onDragEnd);

  if (mode === "1") {
    return (
      <ScrubInput
        label={<UniformPaddingIcon />}
        value={pt}
        min={min}
        tokenName={tokenName}
        onDetachToken={onDetachToken}
        onOpenTokenPicker={onOpenTokenPicker}
        {...scrub(0)}
        onChange={(v) => onChange([v, v, v, v])}
      />
    );
  }
  if (mode === "2") {
    return (
      <div className="grid grid-cols-2 gap-1.5">
        <ScrubInput
          label={t("stack.paddingShortVertical")}
          value={pt}
          min={min}
          {...scrub(0)}
          onChange={(v) => onChange([v, pr, v, pr])}
        />
        <ScrubInput
          label={t("stack.paddingShortHorizontal")}
          value={pr}
          min={min}
          {...scrub(1)}
          onChange={(v) => onChange([pt, v, pt, v])}
        />
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-1">
      <ScrubInput
        label={<PanelLeftDashed size={12} className="rotate-90 shrink-0" />}
        title={t("stack.paddingShortTop")}
        value={pt}
        min={min}
        {...scrub(0)}
        onChange={(v) => onChange([v, pr, pb, pl])}
      />
      <ScrubInput
        label={<PanelRightDashed size={12} className="shrink-0" />}
        title={t("stack.paddingShortRight")}
        value={pr}
        min={min}
        {...scrub(1)}
        onChange={(v) => onChange([pt, v, pb, pl])}
      />
      <ScrubInput
        label={<PanelLeftDashed size={12} className="shrink-0" />}
        title={t("stack.paddingShortLeft")}
        value={pl}
        min={min}
        {...scrub(3)}
        onChange={(v) => onChange([pt, pr, pb, v])}
      />
      <ScrubInput
        label={<PanelRightDashed size={12} className="rotate-90 shrink-0" />}
        title={t("stack.paddingShortBottom")}
        value={pb}
        min={min}
        {...scrub(2)}
        onChange={(v) => onChange([pt, pr, v, pl])}
      />
    </div>
  );
}
