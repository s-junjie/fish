import { useRef } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { DesignDocument, LayoutGuide } from "../../core/dsl/types";
import type { GuideBox } from "../../core/layout/layout-guides";
import { PanelHeader } from "../PanelHeader";
import { POPOVER_SURFACE_CLASS } from "../menu-style";
import { LayoutGuideFields } from "./layout-guide-fields";
import { usePopover } from "../hooks/usePopover";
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
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;

  const { host: panelHost, style } = usePopover({
    anchorRef,
    onClose,
    width: GUIDE_POPOVER_WIDTH,
    fallbackHeight: 320,
    deps: [guide]
  });
  const pickerHost = usePickerFocus();

  return createPortal(
    <div
      ref={mergeRefs(panelHost, pickerHost)}
      role="dialog"
      aria-label={t("layoutGuide.title")}
      data-layout-guide-popover={guide.kind}
      data-host-popover="true"
      style={style}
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
