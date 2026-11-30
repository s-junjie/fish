import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { BLEND_MODES } from "../../core/dsl/schema-enums";
import { ScrubInput } from "../ScrubInput";
import { Select } from "../Select";
import { t } from "../../i18n";
import { Section } from "./SectionHeader";
import { ROW_TIGHT_CLASS } from "../row-style";
import { CornerControls, IndependentCornersToggle } from "./CornerControls";
import { MIXED_LABEL, resolveAcross } from "./mixed";

interface AppearanceSectionProps {
  elements: DesignElement[];
  primarySelected: DesignElement | null;
  doc?: DesignDocument;
  docRef?: { current: DesignDocument };
  showCorners: boolean;
  is4Corners: boolean;
  onToggle4Corners: (val: boolean) => void;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot?: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  stateModified?: boolean;
}

export function AppearanceSection({
  elements,
  primarySelected,
  doc,
  docRef,
  showCorners,
  is4Corners,
  onToggle4Corners,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd,
  stateModified = false
}: AppearanceSectionProps) {
  if (!primarySelected) return null;

  const blend = resolveAcross(elements, (el) => el.blendMode || "normal");
  const opacity = resolveAcross(elements, (el) => Math.round((el.opacity ?? 1) * 100));

  return (
    <Section
      id="appearance"
      title={t("properties.appearance")}
      modified={stateModified}
      trailing={
        showCorners ? (
          <IndependentCornersToggle
            elements={elements}
            is4Corners={is4Corners}
            onToggle4Corners={onToggle4Corners}
            onMutate={onMutate}
          />
        ) : undefined
      }
    >

      {}
      {showCorners && (
        <CornerControls
          elements={elements}
          doc={doc}
          docRef={docRef}
          is4Corners={is4Corners}
          onToggle4Corners={onToggle4Corners}
          onMutate={onMutate}
          onCommitSnapshot={onCommitSnapshot}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        />
      )}

      {}
      <div className={ROW_TIGHT_CLASS}>
        <div className="flex-1 min-w-0">
          <ScrubInput
            label="%"
            value={opacity.mixed ? undefined : opacity.value}
            mixed={opacity.mixed}
            min={0}
            max={100}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(pct) => onMutate((el) => ({ ...el, opacity: pct / 100 }))}
          />
        </div>

        <Select
          className="flex-1 min-w-0"
          value={blend.mixed ? "" : blend.value}
          onChange={(mode) => onMutate((el) => ({ ...el, blendMode: mode as any }), true)}
          title={t("blend.label")}
        >
          {}
          {blend.mixed && (
            <option value="" disabled>
              {MIXED_LABEL}
            </option>
          )}
          {BLEND_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(`blend.${mode}`)}
            </option>
          ))}
        </Select>
      </div>
    </Section>
  );
}
