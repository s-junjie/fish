import { useState } from "preact/hooks";
import { DesignElement, DesignDocument } from "../../core/dsl/types";
import { updateActivePageElements } from "../../core/dsl/document-ops";
import { getActivePage } from "../../core/dsl/document-ops";
import { elementAABB, isLineElement } from "../../core/geometry/element-bounds";
import { mirrorElement } from "../../core/interactions/line-ops";
import { findParentById, mapElements } from "../../core/geometry/tree-ops";
import { layoutOf } from "../../core/dsl/layout-flat";
import { ScrubInput, FIELD_BUTTON_CLASS } from "../ScrubInput";
import { Button } from "../Button";
import { ConstraintsSection } from "./ConstraintsSection";
import { AlignmentToolbar } from "./AlignmentToolbar";
import { AlignMoreMenu } from "./AlignMoreMenu";
import {
  ACTION_BAR_OFF,
  ACTION_BAR_TOGGLE_CLASS,
  ACTION_BAR_TOGGLE_OFF,
  ACTION_BAR_TOGGLE_ON
} from "./action-bar-style";
import { AlignmentType } from "../../core/interactions/alignment";
import { t } from "../../i18n";
import { Section } from "./SectionHeader";
import { Angle, FlipHorizontal2, FlipVertical2, MoreHorizontal } from "lucide-react";
import { ROW_TIGHT_CLASS } from "../row-style";
import { resolveAcross } from "./mixed";
import { OffsetScaleFields } from "./OffsetScaleFields";
import { TransformMorePopover } from "./TransformMorePopover";
import { TransformHintRow } from "./TransformHintRow";
import {
  TRANSFORM_DEFAULTS,
  formatOffsetReadout,
  hasVisualOffset,
  resetVisualOffset,
  transformDiffersFromDefault
} from "./transform-defaults";
import { MODIFIED_DOT_CLASS } from "../modified-dot";
import { formatFieldNumber } from "../field-number";

interface TransformSectionProps {
  primarySelected: DesignElement | null;
  selectedElements: DesignElement[];
  selectedIds: Set<string>;
  docRef: { current: DesignDocument };
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
  onAlign: (type: AlignmentType) => void;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;

  locked?: boolean;

  layoutLocked?: boolean;
  stateModified?: boolean;
  moreAnchor?: HTMLElement | null;
  onToggleMore?: (anchor: HTMLElement | null) => void;
}


export function TransformSection({
  primarySelected,
  selectedElements,
  selectedIds,
  docRef,
  multiBounds,
  onAlign,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd,
  locked = false,
  layoutLocked = false,
  stateModified = false,
  moreAnchor,
  onToggleMore
}: TransformSectionProps) {
  if (!primarySelected && selectedElements.length === 0) return null;
  const lockedHint = locked ? t("component.geometryFromMain") : undefined;
  const positionLocked = locked || layoutLocked;
  const positionLockedHint = locked ? lockedHint : layoutLocked ? t("elementState.layoutLockedHint") : undefined;

  const singleSelected = !multiBounds && primarySelected ? primarySelected : null;
  const stackOwnsPosition = selectedElements.some(
    (el) => el.position !== "absolute" && Boolean(layoutOf(findParentById(getActivePage(docRef.current).children, el.id)))
  );
  const layoutChildren = selectedElements.filter(
    (el) => Boolean(layoutOf(findParentById(getActivePage(docRef.current).children, el.id)))
  );
  const canIgnoreAutoLayout = layoutChildren.length > 0 && layoutChildren.length === selectedElements.length;
  const ignoringAutoLayout = canIgnoreAutoLayout && layoutChildren.every((el) => el.position === "absolute");
  const rotation = resolveAcross(selectedElements, (el) => el.rotation || 0);

  const multi = multiBounds !== null;
  const perObjectHint = t("properties.perObjectOnly");
  const flipX = resolveAcross(selectedElements, (el) => !!el.flipX);
  const flipY = resolveAcross(selectedElements, (el) => !!el.flipY);
  const tiltX = resolveAcross(selectedElements, (el) => el.rotateX ?? TRANSFORM_DEFAULTS.rotateX);
  const tiltY = resolveAcross(selectedElements, (el) => el.rotateY ?? TRANSFORM_DEFAULTS.rotateY);
  const perspective = resolveAcross(selectedElements, (el) => el.perspective ?? TRANSFORM_DEFAULTS.perspective);
  const skewX = resolveAcross(selectedElements, (el) => el.skewX ?? TRANSFORM_DEFAULTS.skewX);
  const skewY = resolveAcross(selectedElements, (el) => el.skewY ?? TRANSFORM_DEFAULTS.skewY);
  const offsetX = resolveAcross(selectedElements, (el) => el.offsetX ?? TRANSFORM_DEFAULTS.offsetX);
  const offsetY = resolveAcross(selectedElements, (el) => el.offsetY ?? TRANSFORM_DEFAULTS.offsetY);
  const scaleX = resolveAcross(selectedElements, (el) => el.scaleX ?? TRANSFORM_DEFAULTS.scaleX);
  const scaleY = resolveAcross(selectedElements, (el) => el.scaleY ?? TRANSFORM_DEFAULTS.scaleY);
  const moreModified = selectedElements.some(transformDiffersFromDefault);
  const [scaleLocked, setScaleLocked] = useState(true);
  const [localMoreAnchor, setLocalMoreAnchor] = useState<HTMLElement | null>(null);
  const controlledMore = onToggleMore !== undefined;
  const activeMoreAnchor = controlledMore ? (moreAnchor ?? null) : localMoreAnchor;
  const toggleMore = (anchor: HTMLElement | null) => {
    if (controlledMore) onToggleMore(anchor);
    else setLocalMoreAnchor((prev) => (anchor && prev !== anchor ? anchor : null));
  };
  const hasOffset = !layoutLocked && selectedElements.some(hasVisualOffset);

  const flipDisabled = locked || (layoutLocked && selectedElements.every(isLineElement));
  const flipHint = (key: string) => (locked ? lockedHint : flipDisabled ? positionLockedHint : t(key));
  const handleFlip = (axis: "h" | "v") => {
    if (!layoutLocked && multiBounds) {
      const center =
        axis === "h" ? multiBounds.minX + multiBounds.width / 2 : multiBounds.minY + multiBounds.height / 2;
      onCommitSnapshot(
        updateActivePageElements(
          docRef.current,
          mapElements(getActivePage(docRef.current).children, (el) =>
            selectedIds.has(el.id) ? mirrorElement(el, axis, center) : el
          )
        )
      );
      return;
    }
    if (!layoutLocked && primarySelected && isLineElement(primarySelected)) {
      const box = elementAABB(primarySelected);
      const center = axis === "h" ? box.x + box.width / 2 : box.y + box.height / 2;
      onCommitSnapshot(
        updateActivePageElements(
          docRef.current,
          mapElements(getActivePage(docRef.current).children, (item) =>
            item.id === primarySelected.id ? mirrorElement(item, axis, center) : item
          )
        )
      );
      return;
    }
    onMutate(
      (el) => (isLineElement(el) ? el : axis === "h" ? { ...el, flipX: !el.flipX } : { ...el, flipY: !el.flipY }),
      true
    );
  };

  return (
    <>

      {(canIgnoreAutoLayout || !positionLocked) && (
        <Section id="transform-align" title={t("alignText.align")} data-inspector-section="transform">
          {canIgnoreAutoLayout && (
            <button
              type="button"
              data-ignore-auto-layout="true"
              disabled={positionLocked}
              onClick={() => {
                const next = ignoringAutoLayout ? undefined : "absolute" as const;
                onMutate((el) => {
                  const updated = { ...el };
                  if (next) updated.position = next;
                  else delete updated.position;
                  return updated;
                }, true);
              }}
              className={`${ACTION_BAR_TOGGLE_CLASS} disabled:opacity-40 disabled:cursor-not-allowed ${
                ignoringAutoLayout
                  ? ACTION_BAR_TOGGLE_ON
                  : positionLocked
                    ? `${ACTION_BAR_OFF} bg-field ring-rule`
                    : ACTION_BAR_TOGGLE_OFF
              }`}
              aria-pressed={ignoringAutoLayout}
              title={positionLocked ? positionLockedHint : t("stack.ignoreAutoLayoutHint")}
            >
              <span>{t("stack.ignoreAutoLayout")}</span>
            </button>
          )}

          {!positionLocked && (
            <div className="flex gap-1">
              <div className="min-w-0 flex-1">
                <AlignmentToolbar onAlign={onAlign} disabled={stackOwnsPosition} />
              </div>
              <AlignMoreMenu disabled={stackOwnsPosition} />
            </div>
          )}
        </Section>
      )}

      <Section id="transform-position" title={t("properties.position")} modified={stateModified}>

        <div className="grid grid-cols-2 gap-1">
          <ScrubInput
              key={singleSelected ? `${singleSelected.id}_x` : "multi_x"}
              label="X"
              value={multi ? undefined : elementAABB(primarySelected!).x}
              mixed={multi}
              disabled={positionLocked || stackOwnsPosition || multi}
              title={positionLocked ? positionLockedHint : multi ? perObjectHint : stackOwnsPosition ? t("stack.positionInFlow") : undefined}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(newX) => {
                if (multiBounds) {
                  onMutate((el) => {
                    const delta = newX - elementAABB(el).x;
                    return { ...el, x: el.x + delta };
                  });
                } else if (primarySelected) {
                  const targetId = primarySelected.id;
                  onMutate((el) => {
                    if (el.id !== targetId) return el;
                    const delta = newX - elementAABB(el).x;
                    return { ...el, x: el.x + delta };
                  });
                }
              }}
            />
            <ScrubInput
              key={singleSelected ? `${singleSelected.id}_y` : "multi_y"}
              label="Y"
              value={multi ? undefined : elementAABB(primarySelected!).y}
              mixed={multi}
              disabled={positionLocked || stackOwnsPosition || multi}
              title={positionLocked ? positionLockedHint : multi ? perObjectHint : stackOwnsPosition ? t("stack.positionInFlow") : undefined}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(newY) => {
                if (multiBounds) {
                  onMutate((el) => {
                    const delta = newY - elementAABB(el).y;
                    return { ...el, y: el.y + delta };
                  });
                } else if (primarySelected) {
                  const targetId = primarySelected.id;
                  onMutate((el) => {
                    if (el.id !== targetId) return el;
                    const delta = newY - elementAABB(el).y;
                    return { ...el, y: el.y + delta };
                  });
                }
              }}
            />
        </div>

        {hasOffset && (
          <TransformHintRow
            kind="offset"
            label={t("properties.offset")}
            readout={formatOffsetReadout(offsetX, offsetY)}
            title={
              singleSelected
                ? t("properties.offsetActiveDetail", {
                    x: formatFieldNumber(elementAABB(singleSelected).x + offsetX.value),
                    y: formatFieldNumber(elementAABB(singleSelected).y + offsetY.value)
                  })
                : t("properties.offsetActiveMulti")
            }
            resetTitle={t("properties.resetOffset")}
            locked={locked}
            onOpen={toggleMore}
            onReset={() => onMutate(resetVisualOffset, true)}
          />
        )}

        <div className={ROW_TIGHT_CLASS}>
          <div className="flex-1">
            <ScrubInput
              key={singleSelected ? `${singleSelected.id}_rot` : "multi_rot"}
              label={<Angle size={11} />}
              title={locked ? lockedHint : t("properties.rotation")}
              value={rotation.mixed ? undefined : rotation.value}
              mixed={rotation.mixed}
              min={-179}
              max={181}
              wrap
              disabled={locked}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(rot) => {
                const norm = ((rot % 360) + 360) % 360;
                onMutate((el) => ({ ...el, rotation: norm }));
              }}
            />
          </div>
            <button
              onClick={() => handleFlip("h")}
              disabled={flipDisabled}
              className={`${FIELD_BUTTON_CLASS} bg-surface border-rule-strong ${
                flipDisabled ? "opacity-50 cursor-not-allowed" : flipX.value ? "text-brand-strong" : "text-ink-dim hover:text-ink"
              }`}
              title={flipHint("properties.flipHorizontal")}
              aria-label={t("properties.flipHorizontal")}
            >
              <FlipVertical2 size={13} />
            </button>
            <button
              onClick={() => handleFlip("v")}
              disabled={flipDisabled}
              className={`${FIELD_BUTTON_CLASS} bg-surface border-rule-strong ${
                flipDisabled ? "opacity-50 cursor-not-allowed" : flipY.value ? "text-brand-strong" : "text-ink-dim hover:text-ink"
              }`}
              title={flipHint("properties.flipVertical")}
              aria-label={t("properties.flipVertical")}
            >
              <FlipHorizontal2 size={13} />
            </button>
        </div>

        {layoutLocked && (
          <OffsetScaleFields
            elementId={singleSelected?.id}
            offsetX={offsetX}
            offsetY={offsetY}
            scaleX={scaleX}
            scaleY={scaleY}
            scaleLocked={scaleLocked}
            onToggleScaleLock={() => setScaleLocked((v) => !v)}
            locked={locked}
            lockedHint={lockedHint}
            onMutate={onMutate}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            stateHooks
          />
        )}


        <Button
          variant="bar"
          className="relative"
          data-transform-more="true"
          data-transform-more-modified={moreModified ? "true" : undefined}
          title={t("properties.more")}
          aria-label={t("properties.more")}
          aria-expanded={Boolean(activeMoreAnchor)}
          onClick={(e) => toggleMore(e.currentTarget)}
        >
          <MoreHorizontal size={12} />
          {moreModified && <span aria-hidden="true" data-transform-more-dot="true" className={`${MODIFIED_DOT_CLASS} right-1 top-1`} />}
        </Button>
      </Section>

      {activeMoreAnchor && (
        <TransformMorePopover
          anchor={activeMoreAnchor}
          onClose={() => toggleMore(null)}
          elementId={singleSelected?.id}
          offsetX={offsetX}
          offsetY={offsetY}
          scaleX={scaleX}
          scaleY={scaleY}
          scaleLocked={scaleLocked}
          onToggleScaleLock={() => setScaleLocked((v) => !v)}
          tiltX={tiltX}
          tiltY={tiltY}
          perspective={perspective}
          skewX={skewX}
          skewY={skewY}
          locked={locked}
          lockedHint={lockedHint}
          showOffsetScale={!layoutLocked}
          onMutate={onMutate}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        />
      )}

      {!positionLocked && (
        <ConstraintsSection
          primarySelected={primarySelected!}
          doc={docRef.current}
          onMutate={onMutate}
        />
      )}
    </>
  );
}
