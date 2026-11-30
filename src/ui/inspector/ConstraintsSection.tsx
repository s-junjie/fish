import type { DesignDocument, DesignElement, ElementScrollBehavior } from "../../core/dsl/types";
import { ConstraintsWidget } from "../ConstraintsWidget";
import { Section } from "./SectionHeader";
import { Select } from "../Select";
import { SUB_LABEL_CLASS } from "../label-tier";
import { t } from "../../i18n";
import {
  canConstrainChild,
  parentPlacesChildren,
  parentScrollOf,
  selectionParent
} from "./selection-parent";

interface ConstraintsSectionProps {
  primarySelected: DesignElement;
  doc: DesignDocument;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
}

export function ConstraintsSection({ primarySelected, doc, onMutate }: ConstraintsSectionProps) {
  const parent = selectionParent(doc, primarySelected);
  if (!parent) return null;

  const canConstrain = canConstrainChild(primarySelected, parentPlacesChildren(doc, parent));
  const scroll = parentScrollOf(doc, parent);
  const parentHasScroll = scroll.scrolls;

  if (!canConstrain && !parentHasScroll) return null;

  const scrollBehavior = primarySelected.scrollBehavior ?? "scroll";

  return (
    <Section id="constraints" title={t("stack.constraints")}>
      {canConstrain && (
        <div data-constraints-widget="true">
          <ConstraintsWidget
            constraints={primarySelected.constraints}
            onChange={(next) => {
              onMutate((el) => ({
                ...el,
                constraints: next
              }), true);
            }}
          />
        </div>
      )}

      {parentHasScroll && (
        <div className={`flex items-center justify-between gap-2${canConstrain ? " mt-2" : ""}`}>
          <span className={SUB_LABEL_CLASS}>{t("stack.scrollBehavior")}</span>
          <Select
            className="w-36"
            value={scrollBehavior}
            onChange={(val) => {
              onMutate((el) => ({
                ...el,
                scrollBehavior: val === "scroll" ? undefined : (val as ElementScrollBehavior)
              }), true);
            }}
          >
            <option value="scroll">{t("stack.scrollWithParent")}</option>
            <option value="fixed">{t("stack.scrollFixed")}</option>
            <option value="sticky">{t("stack.scrollSticky")}</option>
          </Select>
        </div>
      )}
    </Section>
  );
}
