import { DesignElement, MaskMode } from "../../core/dsl/types";
import { MASK_MODES } from "../../core/dsl/schema-enums";
import { maskChannelVaries } from "../../core/dsl/paint-stack";
import { t } from "../../i18n";
import { CheckRow } from "../CheckRow";
import { SegmentedControl } from "../SegmentedControl";
import { Section } from "./SectionHeader";

interface MaskSectionProps {
  elements: DesignElement[];
  primarySelected: DesignElement | null;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
}

export function MaskSection({ elements, primarySelected, onMutate }: MaskSectionProps) {
  if (!primarySelected?.isMask) return null;
  if (!maskChannelVaries(primarySelected.fills)) return null;

  const modesMixed =
    elements.length > 1 &&
    elements.some((el) => (el.maskMode ?? "alpha") !== (primarySelected.maskMode ?? "alpha"));
  const mode: MaskMode = primarySelected.maskMode ?? "alpha";
  const inverted = primarySelected.maskInvert === true;
  const invertMixed =
    elements.length > 1 && elements.some((el) => (el.maskInvert === true) !== inverted);

  return (
    <Section id="mask" title={t("mask.mode")}>
      {}
      <SegmentedControl<MaskMode>
        value={modesMixed ? ("" as MaskMode) : mode}
        onChange={(next) => onMutate((el) => ({ ...el, maskMode: next }), true)}
        items={MASK_MODES.map((m) => ({
          value: m,
          label: t(`mask.${m}`),
          title: t(`mask.${m}Hint`),
          grow: true
        }))}
      />
      {}
      {!modesMixed && mode === "luminance" && (
        <CheckRow
          checked={!invertMixed && inverted}
          onChange={(next) => onMutate((el) => ({ ...el, maskInvert: next ? true : undefined }), true)}
          label={t("mask.invert")}
          title={t("mask.invertHint")}
          testId="mask-invert"
        />
      )}
    </Section>
  );
}
