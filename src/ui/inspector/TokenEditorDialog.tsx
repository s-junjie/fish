import { mergeRefs } from "../hooks/lifecycle";
import { useRef } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { ComponentChildren } from "preact";

import { t } from "../../i18n";
import { Button } from "../Button";
import { TEXT_FIELD_CLASS } from "../ScrubInput";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_CLASS } from "../row-style";
import { POPOVER_SURFACE_CLASS } from "../menu-style";
import { useAnchoredPosition, placementStyle, sidePanelCompute } from "../hooks/useAnchoredPosition";
import { useDismiss } from "../hooks/useDismiss";
import { usePickerFocus } from "../hooks/picker-focus";
import { focusAndSelectOnMount, useRefEffect } from "../hooks/lifecycle";
import { POPOVER_WIDTH } from "./StylePickerPopover";

export interface TokenEditorRow {
  key: string;
  label: string;
  title?: string;
  control: ComponentChildren;
}

interface TokenEditorDialogProps {
  ariaLabel: string;
  panelAttr: Record<string, string>;
  fieldScope: string;
  anchorRef: { current: HTMLElement | null };
  deps?: unknown[];
  fallbackHeight: number;
  hostSelector?: string;

  name: { value: string; placeholder: string; onInput: (next: string) => void };
  description: { value: string; placeholder: string; onInput: (next: string) => void };
  leadingRows?: ComponentChildren;
  rows: TokenEditorRow[];

  submitLabel: string;
  canSubmit: boolean;
  onSubmit: () => void;
  onClose: () => void;
  keepOpenFor?: string[];
  nestedOpen?: () => boolean;
  undoHost?: (el: Element | null) => void;
  children?: ComponentChildren;
}

export function TokenEditorDialog({
  ariaLabel,
  panelAttr,
  fieldScope,
  anchorRef,
  deps = [],
  fallbackHeight,
  hostSelector,
  name,
  description,
  leadingRows,
  rows,
  submitLabel,
  canSubmit,
  onSubmit,
  onClose,
  keepOpenFor,
  nestedOpen,
  undoHost,
  children
}: TokenEditorDialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const pickerHost = usePickerFocus();
  const nameRef = useRef<HTMLInputElement | null>(null);
  const nameHost = useRefEffect<HTMLInputElement>((el) => {
    nameRef.current = el;
    focusAndSelectOnMount(el);
  });

  const pos = useAnchoredPosition({
    anchorRef,
    panelRef,
    deps,
    compute: sidePanelCompute(POPOVER_WIDTH, fallbackHeight, hostSelector)
  });

  const panelHost = useDismiss(onClose, panelRef, anchorRef, keepOpenFor, nestedOpen);
  const dialogHost = undoHost ? mergeRefs(panelHost, undoHost, pickerHost) : mergeRefs(panelHost, pickerHost);

  const submit = (event?: Event) => {
    event?.preventDefault();
    if (!canSubmit) {
      nameRef.current?.focus();
      return;
    }
    onSubmit();
  };

  return createPortal(
    <div
      ref={dialogHost}
      role="dialog"
      aria-label={ariaLabel}
      {...panelAttr}
      data-host-popover="true"
      data-field-tab-scope={fieldScope}
      data-inspector-activity="true"
      style={placementStyle(pos, POPOVER_WIDTH)}
      className={`fixed z-[80] px-2.5 py-3 flex flex-col text-ui select-none max-h-[85vh] overflow-y-auto ${POPOVER_SURFACE_CLASS}`}
    >
      <form onSubmit={submit} className="flex flex-col space-y-3">
        {leadingRows}

        <div className={ROW_CLASS}>
          <span className={`${SUB_LABEL_CLASS} w-16 shrink-0`}>{t("tokens.name")}</span>
          <input
            ref={nameHost}
            data-token-name="1"
            name="token-name"
            value={name.value}
            onInput={(e) => name.onInput((e.currentTarget as HTMLInputElement).value)}
            placeholder={name.placeholder}
            className={`flex-1 ${TEXT_FIELD_CLASS}`}
            spellcheck={false}
          />
        </div>

        <div className={ROW_CLASS}>
          <span className={`${SUB_LABEL_CLASS} w-16 shrink-0`}>{t("tokens.description")}</span>
          <input
            data-token-description="1"
            name="token-description"
            value={description.value}
            onInput={(e) => description.onInput((e.currentTarget as HTMLInputElement).value)}
            placeholder={description.placeholder}
            className={`flex-1 ${TEXT_FIELD_CLASS}`}
            spellcheck={false}
          />
        </div>

        {rows.map((row) => (
          <div key={row.key} className={ROW_CLASS}>
            <span
              className={`${SUB_LABEL_CLASS} w-16 shrink-0 truncate`}
              title={row.title ?? row.label}
            >
              {row.label}
            </span>
            {row.control}
          </div>
        ))}

        <div className="pt-2 border-t border-rule-strong flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="text" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" size="text" data-token-save="1" disabled={!canSubmit}>
            {submitLabel}
          </Button>
        </div>
      </form>

      {children}
    </div>,
    document.body
  );
}
