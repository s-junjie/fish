import { useMemo, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { ComponentChildren } from "preact";
import { Link2Off, Plus } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../Button";
import { PanelHeader } from "../PanelHeader";
import { TEXT_FIELD_CLASS } from "../ScrubInput";
import { POPOVER_SURFACE_CLASS } from "../menu-style";
import { useAnchoredPosition, placementStyle, sidePanelCompute } from "../hooks/useAnchoredPosition";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import { focusOnMount } from "../hooks/lifecycle";
import { POPOVER_WIDTH } from "./StylePickerPopover";
import { StyleCard } from "./StyleCard";

export interface TokenPickerRow {
  id: string;
  name: string;
  subtitle: string;
  preview: ComponentChildren;
  trailing?: ComponentChildren;
}

interface TokenPickerPopoverProps<T> {
  tokens: T[];
  matches: (token: T, query: string) => boolean;
  row: (token: T) => TokenPickerRow;

  anchor: HTMLElement;
  ariaLabel: string;
  title: string;
  createTitle?: string;
  searchPlaceholder: string;
  emptyLabel: string;
  rootAttr: Record<string, string>;
  searchAttr: Record<string, string>;
  createAttr?: Record<string, string>;
  detachAttr?: Record<string, string>;
  optionAttr: string;
  fieldScope: string;
  hostSelector?: string;

  boundTokenId?: string;
  onDetach?: () => void;
  onCreate?: () => void;
  extraControls?: ComponentChildren;
  extraDeps?: unknown[];

  onSelect: (token: T) => void;
  onClose: () => void;
  keepOpenFor?: string[];
  nestedOpen?: () => boolean;
  editor?: (panelRef: { current: HTMLElement | null }) => ComponentChildren;
}

export function TokenPickerPopover<T>({
  tokens,
  matches,
  row,
  anchor,
  ariaLabel,
  title,
  createTitle,
  searchPlaceholder,
  emptyLabel,
  rootAttr,
  searchAttr,
  createAttr,
  detachAttr,
  optionAttr,
  fieldScope,
  hostSelector,
  boundTokenId,
  onDetach,
  onCreate,
  extraControls,
  extraDeps = [],
  onSelect,
  onClose,
  keepOpenFor,
  nestedOpen,
  editor
}: TokenPickerPopoverProps<T>) {
  const [filter, setFilter] = useState("");
  const pickerHost = usePickerFocus();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return tokens;
    return tokens.filter((token) => matches(token, q));
  }, [tokens, filter, matches]);

  const rows = filtered.map((token) => ({ token, view: row(token) }));

  const pos = useAnchoredPosition({
    anchorRef,
    panelRef,
    deps: [filter, tokens.length, ...extraDeps],
    compute: sidePanelCompute(POPOVER_WIDTH, 280, hostSelector)
  });

  const panelHost = useDismiss(onClose, panelRef, anchorRef, keepOpenFor, nestedOpen);

  return createPortal(
    <div
      ref={mergeRefs(panelHost, pickerHost)}
      role="dialog"
      aria-label={ariaLabel}
      {...rootAttr}
      data-host-popover="true"
      data-field-tab-scope={fieldScope}
      style={placementStyle(pos, POPOVER_WIDTH)}
      className={`fixed z-[70] px-2.5 py-3 flex flex-col text-ui select-none max-h-[85vh] overflow-y-auto ${POPOVER_SURFACE_CLASS}`}
    >
      <PanelHeader
        title={title}
        onClose={onClose}
        actions={
          <div className="flex items-center gap-1">
            {onCreate && (
              <Button
                size="icon"
                type="button"
                {...createAttr}
                title={createTitle}
                aria-label={createTitle}
                onClick={onCreate}
              >
                <Plus size={12} />
              </Button>
            )}
            {boundTokenId && onDetach && (
              <Button
                size="icon"
                type="button"
                {...detachAttr}
                title={t("tokens.detach")}
                aria-label={t("tokens.detach")}
                onClick={onDetach}
              >
                <Link2Off size={12} />
              </Button>
            )}
          </div>
        }
      />

      <div className="mt-2">
        <input
          ref={focusOnMount}
          {...searchAttr}
          value={filter}
          onInput={(e) => setFilter((e.currentTarget as HTMLInputElement).value)}
          placeholder={searchPlaceholder}
          className={TEXT_FIELD_CLASS}
          spellcheck={false}
        />
      </div>

      {extraControls ? <div className="mt-1.5">{extraControls}</div> : null}

      <div className="mt-2 space-y-1">
        {rows.length === 0 ? (
          <p className="px-1 py-3 text-center text-meta text-ink-muted">{emptyLabel}</p>
        ) : (
          rows.map(({ token, view }) => (
            <StyleCard
              key={view.id}
              rowProps={{ [optionAttr]: view.id }}
              preview={view.preview}
              name={view.name}
              subtitle={view.subtitle}
              onClick={() => onSelect(token)}
              className="group"
              trailing={view.trailing}
            />
          ))
        )}
      </div>

      {editor?.(panelRef)}
    </div>,
    document.body
  );
}
