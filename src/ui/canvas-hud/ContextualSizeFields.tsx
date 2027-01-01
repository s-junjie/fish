import { useState, useCallback, useRef } from "preact/hooks";
import { ChevronDown, Lock, Unlock } from "lucide-react";
import type { ContainerElement, DesignDocument, DesignElement } from "../../core/dsl/types";
import { findNumberToken, unbindNumberTokenFromElement } from "../../core/interactions/number-token-ops";
import { resolveAxis, withAxisMode, type SizingAxis } from "../../core/geometry/resolve-axis";
import { isAspectLocked as elementIsAspectLocked, withAspectLock } from "../../core/geometry/aspect-lock";
import { t } from "../../i18n";
import { FIELD_BUTTON_CLASS, ScrubInput } from "../ScrubInput";
import { useDismiss } from "../hooks/useDismiss";
import { usePickerFocus } from "../hooks/picker-focus";
import { mergeRefs } from "../hooks/lifecycle";
import { sizeModeLabel, sizeModeOptionsForElements, sizeModeShortLabel } from "../size-modes";
import { SizeModeMenu } from "../inspector/size-mode-menu";
import { resizeSelectedMember } from "../inspector/SizeFields";

interface ContextualSizeFieldsProps {
  element: DesignElement;
  parent: ContainerElement | null;
  docRef: { current: DesignDocument };
  onOpenTokenPicker: (prop: "width" | "height", value: number) => (anchor: HTMLElement) => void;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

export function ContextualSizeFields({
  element,
  parent,
  docRef,
  onOpenTokenPicker,
  onMutate,
  onDragStart,
  onDragEnd
}: ContextualSizeFieldsProps) {
  const [openAxis, setOpenAxis] = useState<SizingAxis | null>(null);
  const pickerHost = usePickerFocus();
  const menuHost = useRef<HTMLDivElement | null>(null);
  const menuDismiss = useDismiss(useCallback(() => setOpenAxis(null), []), menuHost);
  const widthMenuRef = useRef<HTMLButtonElement | null>(null);
  const heightMenuRef = useRef<HTMLButtonElement | null>(null);
  const isAspectLocked = elementIsAspectLocked(element);

  const renderField = (axis: SizingAxis) => {
    const mode = resolveAxis(element, parent, axis);
    const readOnly = mode !== "fixed";
    const boundId = element.tokenBindings?.[axis];
    const boundToken = boundId ? findNumberToken(docRef.current.tokens ?? [], boundId) : undefined;
    return (
      <ScrubInput
        label={axis === "width" ? "W" : "H"}
        compact
        value={Math.round(axis === "width" ? element.width : element.height)}
        min={1}
        disabled={readOnly}
        tokenName={boundToken?.name}
        onDetachToken={
          boundId ? () => onMutate((el) => unbindNumberTokenFromElement(el, axis), true) : undefined
        }
        onOpenTokenPicker={!readOnly ? onOpenTokenPicker(axis, axis === "width" ? element.width : element.height) : undefined}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onChange={(val) => onMutate((el) => resizeSelectedMember(el, axis, val))}
        title={readOnly ? t("stack.sizingControlled") : undefined}
        trailing={
          <button
            type="button"
            ref={axis === "width" ? widthMenuRef : heightMenuRef}
            data-contextual-size-mode={axis}
            aria-expanded={openAxis === axis}
            onClick={() => setOpenAxis(openAxis === axis ? null : axis)}
            className={`flex-none h-full pl-1 pr-[7px] flex items-center gap-0.5 text-row leading-none transition-colors ${
              readOnly ? "text-brand-strong hover:text-brand-strong" : "text-ink-muted hover:text-ink"
            } ${openAxis === axis ? "bg-raised" : ""}`}
            title={sizeModeLabel(mode)}
          >
            {readOnly ? sizeModeShortLabel(mode) : <ChevronDown size={10} />}
          </button>
        }
      />
    );
  };

  return (
    <div className="relative flex items-center gap-1.5">
      <div className="grid grid-cols-2 gap-1.5 flex-1 min-w-0">
        {renderField("width")}
        {renderField("height")}
      </div>
      <button
        type="button"
        data-contextual-aspect-lock={isAspectLocked ? "locked" : "unlocked"}
        aria-pressed={isAspectLocked}
        onClick={() => onMutate((el) => withAspectLock(el, !isAspectLocked), true)}
        className={`${FIELD_BUTTON_CLASS} bg-raised border-rule-strong ${
          isAspectLocked ? "text-brand-strong" : "text-ink-dim hover:text-ink"
        }`}
        title={isAspectLocked ? t("properties.aspectLocked") : t("properties.aspectUnlocked")}
      >
        {isAspectLocked ? <Lock size={13} /> : <Unlock size={13} />}
      </button>
      {openAxis && (
        <SizeModeMenu
          anchorRef={openAxis === "width" ? widthMenuRef : heightMenuRef}
          options={sizeModeOptionsForElements([{ el: element, parent }], openAxis)}
          value={resolveAxis(element, parent, openAxis)}
          mixed={false}
          portal
          hostRef={mergeRefs(menuDismiss, pickerHost)}
          onSelect={(mode) => {
            const axis = openAxis;
            onMutate((el) => withAxisMode(el, axis, mode), true);
            setOpenAxis(null);
          }}
        />
      )}
    </div>
  );
}
