import type { Ref } from "preact";
import { Check, ChevronDown } from "lucide-react";
import { t } from "../../i18n";
import { ScaleModeIcon } from "../scale-icons";
import { MENU_ITEM_CLASS, MENU_ITEM_ON_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS } from "../menu-style";
import { LEADER_RULE_CLASS } from "../inspector/SectionHeader";
import { chromePillClass } from "./presentChrome";
import type { PresentScaleMode } from "./presentScale";

export function scaleLabel(mode: PresentScaleMode): string {
  switch (mode) {
    case "actual":
      return t("present.actualSize");
    case "responsive":
      return t("present.responsive");
    case "fit-width":
      return t("present.fitWidth");
    case "fit":
      return t("present.fitWidthAndHeight");
    case "fill":
      return t("present.fillScreen");
  }
}

function ScaleRow({
  mode,
  active,
  onSelect
}: {
  mode: PresentScaleMode;
  active: PresentScaleMode;
  onSelect: (mode: PresentScaleMode) => void;
}) {
  const on = mode === active;
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      className={`${MENU_ITEM_CLASS} ${on ? MENU_ITEM_ON_CLASS : ""}`.trim()}
      onClick={() => onSelect(mode)}
    >
      <span className="flex w-3.5 shrink-0 justify-center">
        {on && <Check size={13} className="text-brand group-hover:text-brand-ink" />}
      </span>
      <ScaleModeIcon mode={mode} />
      <span className="min-w-0 flex-1">{scaleLabel(mode)}</span>
    </button>
  );
}

export interface ScaleMenuProps {
  mode: PresentScaleMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (mode: PresentScaleMode) => void;
  buttonRef: { current: HTMLButtonElement | null };
  menuRef: Ref<HTMLDivElement>;
  touch: boolean;
}

export function ScaleMenu({
  mode,
  open,
  onOpenChange,
  onSelect,
  buttonRef,
  menuRef,
  touch
}: ScaleMenuProps) {
  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        data-testid="present-scale-trigger"
        aria-label={scaleLabel(mode)}
        aria-expanded={open}
        className={chromePillClass(touch)}
        onClick={() => onOpenChange(!open)}
      >
        <ScaleModeIcon mode={mode} />
        <span className="max-w-[120px] truncate">{scaleLabel(mode)}</span>
        <ChevronDown size={12} className="text-ink-dim shrink-0" />
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t("present.viewOptions")}
          className={`${MENU_SURFACE_CLASS} absolute right-0 top-full mt-2`}
        >
          <ScaleRow mode="actual" active={mode} onSelect={onSelect} />
          <ScaleRow mode="responsive" active={mode} onSelect={onSelect} />

          <div className={MENU_SEPARATOR_CLASS} />
          <div className="flex items-center gap-2 px-2.5 pb-1 pt-0.5">
            <span className="text-micro uppercase text-ink-muted">{t("present.otherScalingOptions")}</span>
            <span aria-hidden="true" className={LEADER_RULE_CLASS} />
          </div>

          <ScaleRow mode="fit-width" active={mode} onSelect={onSelect} />
          <ScaleRow mode="fit" active={mode} onSelect={onSelect} />
          <ScaleRow mode="fill" active={mode} onSelect={onSelect} />
        </div>
      )}
    </div>
  );
}
