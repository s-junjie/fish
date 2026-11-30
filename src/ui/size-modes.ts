import { ContainerElement, DesignElement, SizeMode } from "../core/dsl/types";
import {
  AxisDowngrade,
  SizingAxis,
  withAxisMode,
  resolveAxisDetail,
  AXIS_DOWNGRADE_MESSAGES
} from "../core/geometry/resolve-axis";
import { t } from "../i18n";

const LABEL_KEYS: Record<SizeMode, string> = {
  fixed: "stack.fixed",
  "fit-content": "stack.hug",
  "max-content": "stack.maxContent",
  fill: "stack.fill"
};

export interface SizeModeOption {
  mode: SizeMode;
  label: string;
  note: string;
  effective: boolean;
  reason?: string;
}

const ALL_MODES: SizeMode[] = ["fixed", "fit-content", "max-content", "fill"];

function noteKey(mode: SizeMode, axis: SizingAxis, allText: boolean): string {
  if (mode === "fixed") return "stack.noteFixed";
  if (mode === "max-content") return axis === "width" ? "stack.noteMaxWidth" : "stack.noteMaxHeight";
  if (mode === "fill") return axis === "width" ? "stack.noteFillWidth" : "stack.noteFillHeight";
  if (axis === "width") return allText ? "stack.noteFitTextWidth" : "stack.noteFitWidth";
  return allText ? "stack.noteFitTextHeight" : "stack.noteFitHeight";
}

export function sizeModeLabel(mode: SizeMode): string {
  return t(LABEL_KEYS[mode]);
}

const SHORT_LABEL: Record<SizeMode, string> = {
  fixed: "fixed",
  "fit-content": "fit",
  "max-content": "max",
  fill: "fill"
};

export function sizeModeShortLabel(mode: SizeMode): string {
  return SHORT_LABEL[mode];
}

export function isAxisModeEffective(
  el: DesignElement,
  parent: ContainerElement | null,
  axis: SizingAxis,
  mode: SizeMode
): { effective: boolean; downgrade?: AxisDowngrade } {
  const probe = withAxisMode(el, axis, mode);
  const stored = (axis === "width" ? probe.sizing?.width : probe.sizing?.height) ?? "fixed";
  const detail = resolveAxisDetail(probe, parent, axis);
  return {
    effective: stored === mode && detail.mode === mode,
    downgrade: detail.downgrade
  };
}

export interface SizeModeTarget {
  el: DesignElement;
  parent: ContainerElement | null;
}

export function sizeModeOptionsForElements(
  targets: readonly SizeModeTarget[],
  axis: SizingAxis
): SizeModeOption[] {
  if (targets.length === 0) return [];
  const allText = targets.every((target) => target.el.type === "text");
  return ALL_MODES.map((mode) => {
    const label = sizeModeLabel(mode);
    const note = t(noteKey(mode, axis, allText));
    const results = targets.map((target) => isAxisModeEffective(target.el, target.parent, axis, mode));
    const effective = results.some((r) => r.effective);
    const firstDowngrade = results.find((r) => r.downgrade)?.downgrade;
    const reason = effective
      ? undefined
      : firstDowngrade
        ? `${label} ${AXIS_DOWNGRADE_MESSAGES[firstDowngrade]}`
        : note;
    return { mode, label, note, effective, reason };
  });
}

export function sizeModeOptions(
  el: DesignElement | null,
  parent: ContainerElement | null,
  axis: SizingAxis
): SizeModeOption[] {
  if (!el) return [];
  return sizeModeOptionsForElements([{ el, parent }], axis);
}
