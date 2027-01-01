import { AutoLayout, DesignElement, DesignDocument, FrameElement, PolygonElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { findParentById, isContainer, isSectionElement } from "../../core/geometry/tree-ops";
import { ScrubInput } from "../ScrubInput";
import { Minimize } from "lucide-react";
import { t } from "../../i18n";
import { useState } from "preact/hooks";
import { Section } from "./SectionHeader";
import { AutoLayoutControls, LayoutMode } from "./AutoLayoutControls";
import { PadMode, PadTuple } from "./pad-fields";
import { SizeFields } from "./SizeFields";
import { ScrollOverflowControl } from "./ScrollOverflowControl";
import { fitFrameInDocument, frameFitRefusal, FRAME_FIT_REFUSALS } from "../../core/interactions/frame-fit";
import { SUB_LABEL_CLASS } from "../label-tier";
import { layoutOf } from "../../core/dsl/layout-flat";
import { switchFrameLayoutMode } from "./layout-mode-switch";
import {
  effectiveMarginMode,
  effectivePadMode,
  marginTupleOf,
  padTupleOf,
  patchFrameLayout,
  setFramePaddingMode
} from "./layout-ops";
import { StackChildControls } from "./child-layout-controls";

interface AutoLayoutSectionProps {
  primarySelected: DesignElement | null;
  selectedElements: DesignElement[];
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  showSize: boolean;
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onOpenTransformMore?: (anchor: HTMLElement) => void;
}

export function AutoLayoutSection({
  primarySelected,
  selectedElements,
  doc,
  docRef,
  showSize,
  multiBounds,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd,
  onOpenTransformMore
}: AutoLayoutSectionProps) {
  const [padIntent, setPadIntent] = useState<{ id: string | undefined; mode: PadMode } | null>(null);
  const [marginIntent, setMarginIntent] = useState<{ id: string | undefined; mode: PadMode } | null>(null);
  const selectedKey = primarySelected?.id;
  const padMode = padIntent && padIntent.id === selectedKey ? padIntent.mode : null;
  const marginMode = marginIntent && marginIntent.id === selectedKey ? marginIntent.mode : null;
  const setPadMode = (mode: PadMode) => setPadIntent({ id: selectedKey, mode });
  const setMarginMode = (mode: PadMode) => setMarginIntent({ id: selectedKey, mode });

  if (!primarySelected) return null;

  const sectionSelected = isSectionElement(primarySelected);
  const clipsChildren =
    !sectionSelected &&
    (primarySelected.type === "frame" ||
      primarySelected.type === "component" ||
      primarySelected.type === "instance");
  const clipControl = clipsChildren && (
    <ScrollOverflowControl
      element={primarySelected}
      docRef={docRef}
      onMutate={onMutate}
    />
  );

  if (primarySelected.__instanceId) {
    if (!clipsChildren && !showSize) return null;
    return (
      <Section id="layout" title={t("properties.layout")}>
        {showSize && (
          <SizeFields
            primarySelected={primarySelected}
            selectedElements={selectedElements}
            docRef={docRef}
            multiBounds={multiBounds}
            onMutate={onMutate}
            onCommitSnapshot={onCommitSnapshot}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onOpenTransformMore={onOpenTransformMore}
            locked
          />
        )}
        {clipControl}
      </Section>
    );
  }

  const isContainerEl = isContainer(primarySelected);
  const parent = findParentById(getActivePage(doc).children, primarySelected.id);
  const isPolygon = primarySelected.type === "polygon";

  const parentLayout = parent ? layoutOf(parent) : undefined;

  const booleanSelected = primarySelected.type === "boolean";
  const frame = isContainerEl && !sectionSelected && !booleanSelected ? (primarySelected as FrameElement) : undefined;
  const frameLayout = frame ? layoutOf(frame) : undefined;
  const pad: PadTuple = padTupleOf(frameLayout?.padding);

  const setPaddingMode = (next: PadMode) => {
    setPadMode(next);
    if (!frameLayout) return;
    onMutate((el) => setFramePaddingMode(el, next, pad), true);
  };

  const patchLayout = (
    patch: Partial<AutoLayout>,
    commit = false,
    tokenBindingsPatch?: Record<string, string | undefined>
  ) => {
    onMutate((el) => patchFrameLayout(el, patch, tokenBindingsPatch), commit);
  };

  const layoutMode: LayoutMode = !frameLayout
    ? "free"
    : frameLayout.mode === "grid"
      ? "grid"
      : frameLayout.direction === "column"
        ? "vertical"
        : "horizontal";

  const switchLayoutMode = (m: LayoutMode) => {
    if (m === layoutMode) return;
    onMutate((el) => switchFrameLayoutMode(el as FrameElement, m), true);
  };

  if (!isContainerEl && !parent && !isPolygon && !showSize) return null;

  const childPlacement = Boolean(parentLayout);
  const fitTarget =
    showSize && !multiBounds && primarySelected && !booleanSelected && isContainer(primarySelected)
      ? primarySelected
      : null;
  const fitRefusal = frameFitRefusal(fitTarget);

  return (
    <Section
      id="layout"
      title={t("properties.layout")}
      header={Boolean(frame || childPlacement || showSize)}
      trailing={
        fitTarget ? (
          <button
            type="button"
            data-resize-to-fit="true"
            disabled={fitRefusal !== null}
            title={fitRefusal ? t(FRAME_FIT_REFUSALS[fitRefusal]) : t("frame.resizeToFit")}
            aria-label={t("frame.resizeToFit")}
            onClick={() => {
              const result = fitFrameInDocument(docRef.current, fitTarget.id);
              if (result.changed) onCommitSnapshot(result.doc);
            }}
            className={`p-1 rounded-ctl transition-colors ${fitRefusal !== null ? "text-ink-muted cursor-default" : "text-ink-dim hover:text-ink hover:bg-raised"
              }`}
          >
            <Minimize size={13} />
          </button>
        ) : undefined
      }
    >

      {showSize && (
        <SizeFields
          primarySelected={primarySelected}
          selectedElements={selectedElements}
          docRef={docRef}
          multiBounds={multiBounds}
          onMutate={onMutate}
          onCommitSnapshot={onCommitSnapshot}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onOpenTransformMore={onOpenTransformMore}
        />
      )}

      {childPlacement && parentLayout && (
        <StackChildControls
          element={primarySelected}
          parentLayout={parentLayout}
          marginMode={marginMode}
          setMarginMode={setMarginMode}
          onMutate={onMutate}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        />
      )}

      {frame && (
        <AutoLayoutControls
          frame={frame}
          doc={doc}
          docRef={docRef}
          layoutMode={layoutMode}
          switchLayoutMode={switchLayoutMode}
          pad={pad}
          padMode={effectivePadMode(pad, padMode)}
          setPaddingMode={setPaddingMode}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onLayout={patchLayout}
          onCommitSnapshot={onCommitSnapshot}
        />
      )}

      {isPolygon && (
        <div className="flex items-center justify-between pt-1">
          <span className={SUB_LABEL_CLASS}>{t("shape.sides")}</span>
          <div className="w-24">
            <ScrubInput
              label={t("stack.sides")}
              value={(primarySelected as PolygonElement).sides || 5}
              min={3}
              max={60}
              step={1}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(val) => {
                const sides = Math.max(3, Math.min(60, Math.round(val)));
                onMutate((el) => ({ ...el, sides }));
              }}
            />
          </div>
        </div>
      )}
      {clipControl}
    </Section>
  );
}
