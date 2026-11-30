import type { ElementStateName, ElementStateTransition, SlideEasing } from "../../core/dsl/types";
import { t } from "../../i18n";
import { CheckRow } from "../CheckRow";
import { SegmentedControl } from "../SegmentedControl";
import { Select } from "../Select";
import { ScrubInput } from "../ScrubInput";
import { MODIFIED_DOT_BASE_CLASS } from "../modified-dot";
import { ROW_TIGHT_CLASS } from "../row-style";
import { RotateCcw, Timer } from "lucide-react";

interface ElementStateBarProps {
  state: ElementStateName;
  durationMs: number;
  easing: SlideEasing;
  hasOverrides: boolean;
  hoverOverridden: boolean;
  pressedOverridden: boolean;
  canFollowParent?: boolean;
  followParent?: boolean;
  onChangeState: (state: ElementStateName) => void;
  onToggleFollowParent?: () => void;
  onUpdateTransition: (patch: ElementStateTransition, discrete: boolean) => void;
  onReset: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

export function ElementStateBar({
  state,
  durationMs,
  easing,
  hasOverrides,
  hoverOverridden,
  pressedOverridden,
  canFollowParent = false,
  followParent = false,
  onChangeState,
  onToggleFollowParent,
  onUpdateTransition,
  onReset,
  onDragStart,
  onDragEnd
}: ElementStateBarProps) {
  return (
    <div data-element-state-bar={state} className="px-3 py-2 border-b border-rule shrink-0 space-y-2">
      <div className="flex items-center gap-1.5">
        <SegmentedControl
          className="flex-1"
          value={state}
          onChange={onChangeState}
          items={[
            {
              value: "hover",
              label: t("elementState.hover"),
              badge: hoverOverridden ? (
                <span
                  aria-hidden="true"
                  data-element-state-styled="hover"
                  className={MODIFIED_DOT_BASE_CLASS}
                />
              ) : undefined,
              grow: true,
              attrs: { "data-element-state-choice": "hover" }
            },
            {
              value: "pressed",
              label: t("elementState.pressed"),
              badge: pressedOverridden ? (
                <span
                  aria-hidden="true"
                  data-element-state-styled="pressed"
                  className={MODIFIED_DOT_BASE_CLASS}
                />
              ) : undefined,
              grow: true,
              attrs: { "data-element-state-choice": "pressed" }
            }
          ]}
        />
        <button
          type="button"
          data-element-state-reset="true"
          disabled={!hasOverrides}
          onClick={onReset}
          title={t("elementState.resetTitle")}
          aria-label={t("elementState.resetTitle")}
          className="h-[25px] w-[25px] flex-none rounded-full flex items-center justify-center bg-field ring-1 ring-inset ring-rule text-ink-dim hover:text-ink hover:bg-field-active disabled:opacity-40 disabled:pointer-events-none transition-colors"
        >
          <RotateCcw size={12} />
        </button>
      </div>

      <div className={ROW_TIGHT_CLASS}>
        <div className="w-20 shrink-0">
          <ScrubInput
            label={<Timer size={12} />}
            title={t("slide.duration")}
            value={durationMs}
            min={0}
            max={5000}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(ms, discrete) => onUpdateTransition({ durationMs: ms }, discrete ?? false)}
          />
        </div>
        <div className="flex-1 min-w-0">
          <Select
            className="w-full"
            data-element-state-easing="true"
            value={easing}
            title={t("slide.easing")}
            onChange={(val) => onUpdateTransition({ easing: val as SlideEasing }, true)}
          >
            <option value="linear">{t("slide.linear")}</option>
            <option value="ease-in">{t("slide.easeIn")}</option>
            <option value="ease-out">{t("slide.easeOut")}</option>
            <option value="ease-in-out">{t("slide.easeInOut")}</option>
          </Select>
        </div>
      </div>

      {canFollowParent && onToggleFollowParent && (
        <div data-element-state-follow-parent="true">
          <CheckRow
            checked={followParent}
            onChange={onToggleFollowParent}
            label={t("elementState.followParent")}
            title={t("elementState.followParentTitle")}
          />
        </div>
      )}
    </div>
  );
}
