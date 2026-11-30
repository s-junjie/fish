import { useRef } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { DesignElement } from "../../core/dsl/types";
import { t } from "../../i18n";
import { PanelHeader } from "../PanelHeader";
import { POPOVER_SURFACE_CLASS } from "../menu-style";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ScrubInput } from "../ScrubInput";
import { placementStyle, sidePanelCompute, useAnchoredPosition } from "../hooks/useAnchoredPosition";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import { POPOVER_WIDTH } from "./StylePickerPopover";
import { OffsetScaleFields } from "./OffsetScaleFields";
import type { Resolved } from "./mixed";

interface TransformMorePopoverProps {
  anchor: HTMLElement;
  onClose: () => void;
  elementId?: string;
  offsetX: Resolved<number>;
  offsetY: Resolved<number>;
  scaleX: Resolved<number>;
  scaleY: Resolved<number>;
  scaleLocked: boolean;
  onToggleScaleLock: () => void;
  tiltX: Resolved<number>;
  tiltY: Resolved<number>;
  perspective: Resolved<number>;
  skewX: Resolved<number>;
  skewY: Resolved<number>;
  locked: boolean;
  lockedHint?: string;
  showOffsetScale?: boolean;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

export function TransformMorePopover({
  anchor,
  onClose,
  elementId,
  offsetX,
  offsetY,
  scaleX,
  scaleY,
  scaleLocked,
  onToggleScaleLock,
  tiltX,
  tiltY,
  perspective,
  skewX,
  skewY,
  locked,
  lockedHint,
  showOffsetScale = true,
  onMutate,
  onDragStart,
  onDragEnd
}: TransformMorePopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelHost = usePickerFocus(panelRef);
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;
  const dismissHost = useDismiss(onClose, panelRef, anchorRef);

  const pos = useAnchoredPosition({
    anchorRef,
    panelRef,
    compute: sidePanelCompute(POPOVER_WIDTH, 240),
    deps: [anchor]
  });
  
  const fieldKey = (name: string) => (elementId ? `${elementId}_${name}` : `multi_${name}`);

  return createPortal(
    <div
      ref={mergeRefs(panelHost, dismissHost)}
      role="dialog"
      aria-label={t("properties.transformSettings")}
      data-transform-more-popover="true"
      data-host-popover="true"
      style={placementStyle(pos, POPOVER_WIDTH)}
      className={`fixed z-[70] px-2.5 py-2 flex flex-col gap-2 text-ui select-none ${POPOVER_SURFACE_CLASS}`}
    >
      <PanelHeader title={t("properties.transformSettings")} onClose={onClose} />

      <div className={SUB_LABEL_CLASS}>{t("properties.tilt")}</div>
      <div className="grid grid-cols-3 gap-1">
        <ScrubInput
          key={fieldKey("tiltX")}
          label="X°"
          value={tiltX.mixed ? undefined : tiltX.value}
          mixed={tiltX.mixed}
          min={-89}
          max={89}
          disabled={locked}
          title={locked ? lockedHint : t("properties.tiltX")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => onMutate((el) => ({ ...el, rotateX: v }))}
        />
        <ScrubInput
          key={fieldKey("tiltY")}
          label="Y°"
          value={tiltY.mixed ? undefined : tiltY.value}
          mixed={tiltY.mixed}
          min={-89}
          max={89}
          disabled={locked}
          title={locked ? lockedHint : t("properties.tiltY")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => onMutate((el) => ({ ...el, rotateY: v }))}
        />
        <ScrubInput
          key={fieldKey("persp")}
          label="d"
          value={perspective.mixed ? undefined : perspective.value}
          mixed={perspective.mixed}
          min={50}
          max={100000}
          disabled={locked}
          title={locked ? lockedHint : t("properties.perspectiveDistance")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => onMutate((el) => ({ ...el, perspective: v }))}
        />
      </div>

      <div className={SUB_LABEL_CLASS}>{t("properties.skew")}</div>
      <div className="grid grid-cols-2 gap-1">
        <ScrubInput
          key={fieldKey("skewX")}
          label="X°"
          value={skewX.mixed ? undefined : skewX.value}
          mixed={skewX.mixed}
          min={-89}
          max={89}
          disabled={locked}
          title={locked ? lockedHint : t("properties.skewX")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => onMutate((el) => ({ ...el, skewX: v }))}
        />
        <ScrubInput
          key={fieldKey("skewY")}
          label="Y°"
          value={skewY.mixed ? undefined : skewY.value}
          mixed={skewY.mixed}
          min={-89}
          max={89}
          disabled={locked}
          title={locked ? lockedHint : t("properties.skewY")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => onMutate((el) => ({ ...el, skewY: v }))}
        />
      </div>

      {showOffsetScale && (
        <OffsetScaleFields
          elementId={elementId}
          offsetX={offsetX}
          offsetY={offsetY}
          scaleX={scaleX}
          scaleY={scaleY}
          scaleLocked={scaleLocked}
          onToggleScaleLock={onToggleScaleLock}
          locked={locked}
          lockedHint={lockedHint}
          onMutate={onMutate}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        />
      )}
    </div>,
    document.body
  );
}
