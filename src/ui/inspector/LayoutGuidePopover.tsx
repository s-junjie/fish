import { useRef } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { DesignDocument, LayoutGuide } from "../../core/dsl/types";
import type { GuideBox } from "../../core/layout/layout-guides";
import { PanelHeader } from "../PanelHeader";
import { POPOVER_SURFACE_CLASS } from "../menu-style";
import { LayoutGuideFields } from "./layout-guide-fields";
import { useAnchoredPosition, placementStyle, sidePanelCompute } from "../hooks/useAnchoredPosition";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import { t } from "../../i18n";

export const GUIDE_POPOVER_WIDTH = 240;

export function LayoutGuidePopover({
  anchor,
  guide,
  box,
  doc,
  onChange,
  onDragStart,
  onDragEnd,
  onClose
}: {
  anchor: HTMLElement;
  guide: LayoutGuide;
  box: GuideBox;
  doc?: DesignDocument;
  onChange: (next: LayoutGuide, commit?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;

  const pos = useAnchoredPosition({
    anchorRef,
    panelRef,
    deps: [guide],
    compute: sidePanelCompute(GUIDE_POPOVER_WIDTH, 320)
  });
  const panelHost = useDismiss(onClose, panelRef, anchorRef);
  const pickerHost = usePickerFocus();

  return createPortal(
    <div
      ref={mergeRefs(panelHost, pickerHost)}
      role="dialog"
      aria-label={t("layoutGuide.title")}
      data-layout-guide-popover={guide.kind}
      data-host-popover="true"
      style={placementStyle(pos, GUIDE_POPOVER_WIDTH)}
      className={`fixed z-[70] px-2.5 py-2 flex flex-col gap-1.5 text-ui select-none ${POPOVER_SURFACE_CLASS}`}
    >
      <PanelHeader title={t("layoutGuide.title")} onClose={onClose} />
      <LayoutGuideFields
        guide={guide}
        box={box}
        doc={doc}
        onChange={onChange}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      />
    </div>,
    document.body
  );
}
