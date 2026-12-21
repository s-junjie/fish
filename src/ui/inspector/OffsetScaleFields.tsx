import { Lock, MoveHorizontal, MoveVertical, Unlock } from "lucide-react";
import type { DesignElement } from "../../core/dsl/types";
import { t } from "../../i18n";
import { FIELD_BUTTON_CLASS, ScrubInput } from "../ScrubInput";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_TIGHT_CLASS } from "../row-style";
import type { Resolved } from "./mixed";

interface OffsetScaleFieldsProps {
  elementId?: string;
  offsetX: Resolved<number>;
  offsetY: Resolved<number>;
  scaleX: Resolved<number>;
  scaleY: Resolved<number>;
  scaleLocked: boolean;
  onToggleScaleLock: () => void;
  locked: boolean;
  lockedHint?: string;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  stateHooks?: boolean;
}

export function OffsetScaleFields({
  elementId,
  offsetX,
  offsetY,
  scaleX,
  scaleY,
  scaleLocked,
  onToggleScaleLock,
  locked,
  lockedHint,
  onMutate,
  onDragStart,
  onDragEnd,
  stateHooks = false
}: OffsetScaleFieldsProps) {
  const fieldKey = (name: string) => (elementId ? `${elementId}_${name}` : `multi_${name}`);
  const updateScale = (axis: "x" | "y", val: number) => {
    const s = Math.round(Math.max(0, val) * 1000) / 1000;
    onMutate((el) => {
      if (scaleLocked) return { ...el, scaleX: s, scaleY: s };
      return axis === "x" ? { ...el, scaleX: s } : { ...el, scaleY: s };
    });
  };

  return (
    <>
      <div className={SUB_LABEL_CLASS}>{t("properties.offset")}</div>
      <div className="grid grid-cols-2 gap-1">
        <ScrubInput
          key={fieldKey("offsetX")}
          label="ΔX"
          value={offsetX.mixed ? undefined : offsetX.value}
          mixed={offsetX.mixed}
          disabled={locked}
          title={locked ? lockedHint : t("properties.offsetX")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => onMutate((el) => ({ ...el, offsetX: v }))}
        />
        <ScrubInput
          key={fieldKey("offsetY")}
          label="ΔY"
          value={offsetY.mixed ? undefined : offsetY.value}
          mixed={offsetY.mixed}
          disabled={locked}
          title={locked ? lockedHint : t("properties.offsetY")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => onMutate((el) => ({ ...el, offsetY: v }))}
        />
      </div>

      <div className={SUB_LABEL_CLASS}>{t("properties.scale")}</div>
      <div className={ROW_TIGHT_CLASS}>
        <div className="flex-1 grid grid-cols-2 gap-1">
          <ScrubInput
            key={fieldKey("scaleX")}
            label={<MoveHorizontal size={11} />}
            value={scaleX.mixed ? undefined : Math.round(scaleX.value * 1000) / 1000}
            mixed={scaleX.mixed}
            min={0}
            max={10}
            step={0.05}
            disabled={locked}
            title={locked ? lockedHint : t("properties.scaleX")}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(v) => updateScale("x", v)}
          />
          <ScrubInput
            key={fieldKey("scaleY")}
            label={<MoveVertical size={11} />}
            value={scaleY.mixed ? undefined : Math.round(scaleY.value * 1000) / 1000}
            mixed={scaleY.mixed}
            min={0}
            max={10}
            step={0.05}
            disabled={locked}
            title={locked ? lockedHint : t("properties.scaleY")}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(v) => updateScale("y", v)}
          />
        </div>
        <button
          type="button"
          {...(stateHooks ? { "data-state-scale-lock": scaleLocked ? "locked" : "unlocked" } : {})}
          aria-pressed={scaleLocked}
          disabled={locked}
          onClick={onToggleScaleLock}
          className={`${FIELD_BUTTON_CLASS} bg-surface border-rule-strong ${
            locked
              ? "opacity-50 cursor-not-allowed"
              : scaleLocked
                ? "text-brand-strong"
                : "text-ink-dim hover:text-ink"
          }`}
          title={locked ? lockedHint : scaleLocked ? t("properties.scaleUnlock") : t("properties.scaleLock")}
          aria-label={scaleLocked ? t("properties.scaleUnlock") : t("properties.scaleLock")}
        >
          {scaleLocked ? <Lock size={12} /> : <Unlock size={12} />}
        </button>
      </div>
    </>
  );
}
