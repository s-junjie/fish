import { SlideSpec, SlideTransition } from "../../core/dsl/types";
import { SLIDE_TRANSITIONS } from "../../core/dsl/schema-enums";
import { ResolvedSlide } from "../../core/presentation/slide";
import { SUB_LABEL_CLASS } from "../label-tier";
import { iconCell } from "./icon-cell-style";
import { SegmentedControl } from "../SegmentedControl";
import { ScrubInput } from "../ScrubInput";
import { Select } from "../Select";
import { Timer } from "lucide-react";
import { t } from "../../i18n";
import { ROW_TIGHT_CLASS } from "../row-style";

function TransitionIcon({ kind }: { kind: SlideTransition }) {
  const stroke = { stroke: "currentColor", strokeWidth: 1.17, fill: "none" } as const;
  const round = { strokeLinecap: "round", strokeLinejoin: "round" } as const;
  switch (kind) {
    case "none":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16">
          <rect x="2.5" y="3" width="11" height="10" rx="1.5" {...stroke} />
          <path d="M6 11L10 5" {...stroke} {...round} />
        </svg>
      );
    case "dissolve":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16">
          <rect x="2.5" y="3" width="11" height="10" rx="1.5" {...stroke} />
          <path d="M2.5 8h11" {...stroke} strokeDasharray="2 2" />
        </svg>
      );
    case "push":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16">
          <rect x="2.5" y="3" width="11" height="10" rx="1.5" {...stroke} />
          <path d="M6 8h5M9.5 6l2 2-2 2" {...stroke} {...round} />
        </svg>
      );
    case "slide":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16">
          <rect x="1.5" y="3" width="9" height="10" rx="1.5" {...stroke} />
          <path d="M9 8h5M12.5 5.5l2 2.5-2 2.5" {...stroke} {...round} />
        </svg>
      );
    case "morph":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16">
          <circle cx="4" cy="11" r="2" {...stroke} />
          <circle cx="12" cy="5" r="2.4" {...stroke} />
          <path d="M5.6 9.6C7 8.5 8.5 7 10.2 6.2" {...stroke} strokeDasharray="2 2" />
        </svg>
      );
  }
}

const DIRECTIONS = [
  { value: "left" as const, key: "slide.fromLeft", d: "M2.5 4.5v7M5.5 8h6.5M9.5 5.5L12 8l-2.5 2.5" },
  { value: "right" as const, key: "slide.fromRight", d: "M13.5 4.5v7M4 8h6.5M6.5 5.5L4 8l2.5 2.5" },
  { value: "up" as const, key: "slide.fromAbove", d: "M4.5 2.5h7M8 5.5v6.5M5.5 9.5L8 12l2.5-2.5" },
  { value: "down" as const, key: "slide.fromBelow", d: "M4.5 13.5h7M8 4v6.5M5.5 6.5L8 4l2.5 2.5" }
];

const arrow = (d: string) => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
    <path d={d} stroke="currentColor" strokeWidth="1.17" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

interface TransitionControlsProps {
  spec: ResolvedSlide;
  scope: "slide" | "link";
  transitions?: readonly SlideTransition[];
  onPatch: (patch: SlideSpec, discrete?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

export function TransitionControls({
  spec,
  scope,
  transitions = SLIDE_TRANSITIONS,
  onPatch,
  onDragStart,
  onDragEnd
}: TransitionControlsProps) {
  const kindAttr = scope === "slide" ? "data-slide-transition" : "data-link-transition";
  const directionAttr = scope === "slide" ? "data-slide-direction" : "data-link-direction";
  const colsClass = transitions.length <= 3 ? "grid-cols-3" : "grid-cols-5";
  return (
    <>
      <div className={`grid ${colsClass} gap-1`}>
        {transitions.map((kind) => {
          const armed = spec.transition === kind;
          return (
            <button
              key={kind}
              type="button"
              {...{ [kindAttr]: kind }}
              aria-pressed={armed}
              title={t(`slide.${kind === "slide" ? "slideOver" : kind}`)}
              aria-label={t(`slide.${kind === "slide" ? "slideOver" : kind}`)}
              className={iconCell(armed)}
              onClick={() => onPatch({ transition: kind })}
            >
              <TransitionIcon kind={kind} />
            </button>
          );
        })}
      </div>

      {}
      {spec.transition !== "none" && (
        <>
          {(spec.transition === "push" || spec.transition === "slide") && (
            <div>
              <span className={SUB_LABEL_CLASS}>{t("slide.direction")}</span>
              <div className="mt-1">
                <SegmentedControl
                  value={spec.direction}
                  onChange={(dir) => onPatch({ direction: dir as SlideSpec["direction"] })}
                  items={DIRECTIONS.map(({ value, key, d }) => ({
                    value,
                    icon: arrow(d),
                    title: t(key),
                    grow: true,
                    attrs: { [directionAttr]: value }
                  }))}
                />
              </div>
            </div>
          )}

          <div className={ROW_TIGHT_CLASS}>
            <div className="w-24 shrink-0">
              <ScrubInput
                label={<Timer size={12} />}
                title={t("slide.duration")}
                value={spec.durationMs}
                min={0}
                max={10000}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                onChange={(ms) => onPatch({ durationMs: ms }, false)}
              />
            </div>
            <Select
              className="flex-1 min-w-0"
              value={spec.easing}
              onChange={(easing) => onPatch({ easing: easing as SlideSpec["easing"] })}
              title={t("slide.easing")}
            >
              <option value="linear">{t("slide.linear")}</option>
              <option value="ease-in">{t("slide.easeIn")}</option>
              <option value="ease-out">{t("slide.easeOut")}</option>
              <option value="ease-in-out">{t("slide.easeInOut")}</option>
            </Select>
          </div>
        </>
      )}
    </>
  );
}
