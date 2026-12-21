import type { CanvasSpec, DesignDocument } from "../../core/dsl/types";
import { getActivePage, updatePageCanvas } from "../../core/dsl/document-ops";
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
  const canvas = page.canvas ?? doc.canvas;
  const bound = canvas.presentBackground === true;
  const canvasColor = canvas.background?.type === "solid" ? canvas.background.color : DEFAULT_CANVAS_BACKGROUND;
  const backdrop = canvas.presentBackdrop;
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
