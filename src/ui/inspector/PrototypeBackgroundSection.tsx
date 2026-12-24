import type { CanvasSpec, DesignDocument } from "../../core/dsl/types";
import {
  getActivePage,
  pageBackgroundOf,
  pagePresentBackdropOf,
  pagePresentBackgroundOf,
  updatePageCanvas
} from "../../core/dsl/document-ops";
import { DEFAULT_CANVAS_BACKGROUND } from "../../core/dsl/defaults";
import { t } from "../../i18n";
import { CheckRow } from "../CheckRow";
import { ColorField } from "../ColorField";
import { Section } from "./SectionHeader";

interface PrototypeBackgroundSectionProps {
  doc: DesignDocument;
  setDoc: (updater: (d: DesignDocument) => DesignDocument) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

export function PrototypeBackgroundSection({
  doc,
  setDoc,
  onDragStart,
  onDragEnd
}: PrototypeBackgroundSectionProps) {
  const page = getActivePage(doc);
  const bound = pagePresentBackgroundOf(page, doc) === true;
  const bg = pageBackgroundOf(page, doc);
  const canvasColor = bg?.type === "solid" ? bg.color : DEFAULT_CANVAS_BACKGROUND;
  const backdrop = pagePresentBackdropOf(page, doc);
  const value = bound
    ? canvasColor
    : backdrop?.type === "solid"
      ? backdrop.color
      : DEFAULT_CANVAS_BACKGROUND;

  const write = (patch: Partial<CanvasSpec>) => {
    const pageId = page.id;
    setDoc((prev) => updatePageCanvas(prev, pageId, patch));
  };

  return (
    <Section
      id="prototype-background"
      title={t("prototype.background")}
      data-inspector-section="prototype-background"
      className="space-y-3"
    >
      <ColorField
        panelTitle={t("prototype.background")}
        value={value}
        doc={doc}
        onGestureStart={onDragStart}
        onGestureEnd={onDragEnd}
        onChange={(color) => {
          onDragStart?.();
          write({ presentBackdrop: { type: "solid", color }, presentBackground: false });
        }}
        onCommit={() => {
          onDragEnd?.();
        }}
      />
      <CheckRow
        checked={bound}
        label={t("prototype.useCanvasBackground")}
        title={t("prototype.useCanvasBackgroundHint")}
        testId="prototype-canvas-background"
        onChange={(next) => {
          onDragStart?.();
          write({ presentBackground: next });
          onDragEnd?.();
        }}
      />
    </Section>
  );
}
