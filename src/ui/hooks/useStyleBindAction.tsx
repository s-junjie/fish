import { useCallback, useRef, useState } from "preact/hooks";
import type { VNode } from "preact";
import { DesignDocument, DesignElement, DesignStyle, InstanceElement, StyleType } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { mapElements } from "../../core/geometry/tree-ops";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { addStyleToDoc, updateStyleInDoc } from "../../core/interactions/style-ops";
import { writeElementStatePatch, type ElementEditState } from "../../core/prototype/element-states";
import { StylePickerPopover, type CurrentSelectionPreview } from "../inspector/StylePickerPopover";
import { t } from "../../i18n";
import { Library } from "lucide-react";

interface StyleBindParams<S extends DesignStyle> {
  styleType: StyleType;
  boundStyle: S | undefined;
  docRef: { current: DesignDocument };
  currentSelection: CurrentSelectionPreview & { elementId?: string };
  bind: (el: DesignElement, style: S) => DesignElement;
  unbind: (el: DesignElement, bound: S | undefined) => DesignElement;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  editingState?: ElementEditState;
  triggerProps?: Record<string, string>;
  closeOnSelect?: boolean;
}

const TRIGGER_TITLE: Record<string, string> = {
  paint: "styles.colorStyles",
  stroke: "styles.strokeStyles",
  text: "styles.textStyles",
  effect: "styles.effectStyles",
  layoutGuide: "styles.layoutGuideStyles"
};

export function useStyleBindAction<S extends DesignStyle>({
  styleType,
  boundStyle,
  docRef,
  currentSelection,
  bind,
  unbind,
  onMutate,
  onCommitSnapshot,
  editingState = "default",
  triggerProps,
  closeOnSelect = false
}: StyleBindParams<S>) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLElement | null>(null);

  const bound = !!boundStyle;

  const toggleFrom = (el: HTMLElement) => {
    anchorRef.current = el;
    setOpen((v) => !v);
  };

  const close = useCallback(() => setOpen(false), []);

  const commitStyle = (style: DesignStyle) => {
    const existing = (docRef.current.styles || []).find((s) => s.id === style.id);
    let nextDoc = existing
      ? updateStyleInDoc(docRef.current, style)
      : addStyleToDoc(docRef.current, style);
    const elId = currentSelection.elementId;
    if (elId) {
      const updated = mapElements(getActivePage(nextDoc).children, (el) => {
        if (el.id !== elId) return el;
        if (editingState !== "default") {
          const master =
            el.type === "instance"
              ? findMasterComponent(nextDoc, (el as InstanceElement).componentId)
              : null;
          return writeElementStatePatch(el, editingState, (cur) => bind(cur, style as S), master);
        }
        return bind(el, style as S);
      });
      nextDoc = updateActivePageElements(nextDoc, updated);
    }
    onCommitSnapshot(nextDoc);
  };

  const trigger = (
    <button
      ref={(node: HTMLElement | null) => {
        if (node && !anchorRef.current) anchorRef.current = node;
      }}
      type="button"
      data-style-library-trigger={styleType}
      {...triggerProps}
      onClick={(e) => toggleFrom(e.currentTarget)}
      className={`p-0.5 rounded-ctl transition-colors cursor-default ${
        bound ? "text-brand-strong" : "text-ink-dim hover:text-ink"
      }`}
      title={t(TRIGGER_TITLE[styleType] ?? "styles.createStyle")}
      aria-label={t(TRIGGER_TITLE[styleType] ?? "styles.createStyle")}
      aria-expanded={open}
    >
      <Library size={13} />
    </button>
  );

  const picker: VNode | null = open ? (
    <StylePickerPopover
      styleType={styleType}
      doc={docRef.current}
      docRef={docRef}
      boundStyleId={boundStyle?.id}
      availableStyles={docRef.current.styles || []}
      anchorRef={anchorRef}
      currentSelection={currentSelection}
      onSelectStyle={(s) => {
        onMutate((el) => bind(el, s as S), true);
        if (closeOnSelect) setOpen(false);
      }}
      onDetachStyle={() => onMutate((el) => unbind(el, boundStyle), true)}
      onSaveStyle={commitStyle}
      onCommitSnapshot={onCommitSnapshot}
      onClose={() => setOpen(false)}
    />
  ) : null;

  return {
    bound,
    trigger,
    picker,
    openFrom: toggleFrom,
    close
  };
}
