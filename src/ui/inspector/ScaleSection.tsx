import { useRef, useState } from "preact/hooks";
import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { ScrubInput } from "../ScrubInput";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import { t } from "../../i18n";
import {
  scaleSelectionToSizeInDocument,
  scaleReadout,
  selectionScalableAxes,
  selectionWorldBounds,
  settleScaledDocument,
  SCALE_ANCHORS,
  SCALE_REFUSALS,
  ScaleAnchor,
  ScaleResult
} from "../../core/interactions/scale-ops";
import { Scaling, ChevronDown, Check, X } from "lucide-react";
import { floorScaleFactor } from "../../core/geometry/scale-geometry";
import { Section } from "./SectionHeader";
import { FieldDropdown } from "./FieldDropdown";
import { Button } from "../Button";
import { SUB_LABEL_CLASS } from "../label-tier";

interface ScaleSectionProps {
  selectedElements: DesignElement[];
  docRef: { current: DesignDocument };
  anchor: ScaleAnchor;
  onAnchorChange: (anchor: ScaleAnchor) => void;
  onClose: () => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  setDoc: (updater: (d: DesignDocument) => DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  reference: { width: number; height: number } | null;
  onHint?: (message: string) => void;
}

const PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

export function ScaleSection({
  selectedElements,
  docRef,
  anchor,
  onAnchorChange,
  onClose,
  onCommitSnapshot,
  setDoc,
  onDragStart,
  onDragEnd,
  reference,
  onHint
}: ScaleSectionProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuHost = useRef<HTMLDivElement | null>(null);
  const menuHostRef = useDismiss(() => setMenuOpen(false), menuHost);
  const pickerHost = usePickerFocus();

  const ids = new Set(selectedElements.map((el) => el.id));
  const page = getActivePage(docRef.current);
  const bounds = ids.size ? selectionWorldBounds(page.children, ids) : null;
  const axes = ids.size ? selectionScalableAxes(page.children, ids) : null;
  const { factor, uniform } = scaleReadout(axes, reference, bounds);

  const commitResult = (result: ScaleResult, discrete = true) => {
    if (result.changed) {
      const settled = settleScaledDocument(result.doc);
      if (discrete) onCommitSnapshot(settled);
      else setDoc(() => settled);
      return;
    }
    if (result.refusal && onHint) onHint(t(SCALE_REFUSALS[result.refusal]));
  };

  const commitSize = (width: number, height: number, discrete?: boolean) => {
    commitResult(scaleSelectionToSizeInDocument(docRef.current, ids, { width, height }, anchor), discrete);
  };

  const closeButton = (
    <Button
      size="icon"
      type="button"
      data-scale-close="true"
      onClick={onClose}
      title={t("scale.leave")}
      aria-label={t("scale.leave")}
    >
      <X size={13} />
    </Button>
  );

  if (selectedElements.length === 0) {
    return (
      <Section id="scale" title={t("scale.title")} trailing={closeButton} data-scale-section="true">
        <div className="text-ui text-ink-muted" data-scale-empty="true">
          {t("scale.nothingSelected")}
        </div>
      </Section>
    );
  }

  if (!selectedElements.some((el) => !el.__instanceId)) {
    return (
      <Section id="scale" title={t("scale.title")} trailing={closeButton} data-scale-section="true">
        <div className="text-ui text-ink-muted" data-scale-derived="true">
          {t("scale.derivedChild")}
        </div>
      </Section>
    );
  }

  const commitFactor = (next: number, discrete?: boolean) => {
    if (!reference) return;
    const floored = floorScaleFactor(reference, next);
    commitSize(reference.width * floored, reference.height * floored, discrete);
  };

  return (
    <Section id="scale" title={t("scale.title")} trailing={closeButton} data-scale-section="true">

      <div className="grid grid-cols-2 gap-2">
        <ScrubInput
          label="W"
          value={Math.max(1, Math.round(bounds?.width ?? 1))}
          min={1}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => {
            if (!reference || reference.width <= 0) return;
            commitFactor(Math.max(0.01, v) / reference.width, false);
          }}
          title={t("scale.width")}
        />
        <ScrubInput
          label="H"
          value={Math.max(1, Math.round(bounds?.height ?? 1))}
          min={1}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => {
            if (!reference || reference.height <= 0) return;
            commitFactor(Math.max(0.01, v) / reference.height, false);
          }}
          title={t("scale.height")}
        />
      </div>

      <div className="grid grid-cols-2 gap-2 items-start">
        <div className="space-y-1">
          <span className={SUB_LABEL_CLASS}>{t("scale.factor")}</span>
          <div className="relative" data-scale-factor="true">
            <ScrubInput
              label={<Scaling size={11} />}
              value={Math.round(factor * 1000) / 1000}
              min={0.01}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) => commitFactor(Math.max(0.01, v), false)}
              trailing={
                <button
                  type="button"
                  data-scale-factor-menu="true"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className="flex-none h-full pl-1 pr-1.5 flex items-center border-l border-rule text-ink-muted hover:text-ink transition-colors"
                  title={t("scale.presets")}
                >
                  <ChevronDown size={10} />
                </button>
              }
              title={t("scale.factor")}
            />
            {menuOpen && (
              <FieldDropdown hostRef={mergeRefs(menuHostRef, pickerHost)} data-scale-factor-presets="true">
                {PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    data-scale-preset-option={preset}
                    onClick={() => {
                      setMenuOpen(false);
                      commitFactor(preset);
                    }}
                    className="w-full flex items-center justify-between rounded-ctl px-2 py-1 text-left text-ui text-ink-dim hover:bg-raised hover:text-ink transition-colors duration-micro ease-snap"
                  >
                    <span className="">{preset}x</span>
                    {uniform && Math.abs(factor - preset) < 0.005 && <Check size={11} />}
                  </button>
                ))}
              </FieldDropdown>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <span className={SUB_LABEL_CLASS}>{t("scale.anchor")}</span>
          <div
            role="radiogroup"
            aria-label={t("scale.anchor")}
            data-scale-anchor="true"
            className="grid grid-cols-3 gap-1 rounded-ctl border border-rule bg-panel p-1"
          >
            {SCALE_ANCHORS.map((point, index) => {
              const active = point.x === anchor.x && point.y === anchor.y;
              return (
                <button
                  key={index}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-scale-anchor-option={`${point.x},${point.y}`}
                  onClick={() => onAnchorChange(point)}
                  className="flex h-5 items-center justify-center rounded-ctl transition-colors duration-micro ease-snap hover:bg-raised"
                  title={t("scale.anchor")}
                >
                  <span
                    className={`block rounded-full transition-colors ${
                      active ? "bg-brand w-2.5 h-2.5" : "bg-ink-muted w-1.5 h-1.5"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Section>
  );
}
