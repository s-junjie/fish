import { getActivePage, updateActivePage } from "../../core/dsl/document-ops";
import type { DesignDocument } from "../../core/dsl/types";
import { PAGE_FRAME_ID, presentationFrames } from "../../core/presentation/frames";
import { t } from "../../i18n";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_CLASS } from "../row-style";
import { Select } from "../Select";
import { Section } from "./SectionHeader";

interface FlowSectionProps {
  doc: DesignDocument;
  setDoc: (updater: (d: DesignDocument) => DesignDocument) => void;
  onCommitSnapshot?: (newDoc: DesignDocument) => void;
}

export function FlowSection({ doc, setDoc, onCommitSnapshot }: FlowSectionProps) {
  const activePage = getActivePage(doc);
  const slides = presentationFrames(doc, activePage).filter((f) => f.id !== PAGE_FRAME_ID);
  const current = activePage.startFrameId ?? "";

  if (slides.length === 0) return null;

  return (
    <Section id="flow" title={t("prototype.section")} data-inspector-section="flow" className="space-y-2">
      <div className={ROW_CLASS}>
        <span className={SUB_LABEL_CLASS}>{t("prototype.startFrame")}</span>
        <Select
          className="flex-1 min-w-0"
          data-prototype-start-frame="true"
          value={slides.some((s) => s.id === current) ? current : ""}
          aria-label={t("prototype.startFrame")}
          onChange={(value) => {
            const next = updateActivePage(doc, () => ({
              startFrameId: value ? value : undefined
            }));
            if (onCommitSnapshot) onCommitSnapshot(next);
            else setDoc(() => next);
          }}
        >
          <option value="">{t("prototype.autoStart")}</option>
          {slides.map((f) => (
            <option key={f.id} value={f.id}>
              {f.elements[0]?.name || f.id}
            </option>
          ))}
        </Select>
      </div>
    </Section>
  );
}
