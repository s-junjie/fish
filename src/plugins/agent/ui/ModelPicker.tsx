import { useRef, useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import { CheckGlyph, ChevronDownGlyph, ChevronRightGlyph, SearchGlyph } from "../../_shared/glyphs";
import type { AgentStrings } from "../i18n";
import type { FetchedModel } from "../storage";

export interface ModelPickerGroup {
  profileId?: string;
  label: string;
  models: FetchedModel[];
}

interface ModelPickerProps {
  models?: FetchedModel[];
  groups?: ModelPickerGroup[];
  activeProfileId?: string;
  value: string;
  label?: string;
  strings: AgentStrings;
  disabled?: boolean;
  variant?: "field" | "inline";
  onChange: (modelId: string, profileId?: string) => void;
}

interface FlatModelItem {
  groupKey: string;
  groupLabel?: string;
  profileId?: string;
  model: FetchedModel;
}

const MAX_LIST_HEIGHT = 240;
const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 4;
const PROVIDER_MENU_WIDTH = 196;
const SUBMENU_WIDTH = 264;
const SINGLE_COL_WIDTH = 300;
const HEADER_ESTIMATE = 36;
const ROW_HEIGHT = 30;

export function ModelPicker({
  models,
  groups,
  activeProfileId,
  value,
  label,
  strings,
  disabled,
  variant = "field",
  onChange
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [openSubKey, setOpenSubKey] = useState<string | null>(null);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number }>({
    left: VIEWPORT_MARGIN,
    top: VIEWPORT_MARGIN,
    width: PROVIDER_MENU_WIDTH
  });
  const [subPos, setSubPos] = useState<{ left: number; width: number; top?: number; bottom?: number }>({
    left: VIEWPORT_MARGIN,
    top: VIEWPORT_MARGIN,
    width: SUBMENU_WIDTH
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const subPanelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<() => void>(() => {});
  closeRef.current = () => {
    setOpen(false);
    setOpenSubKey(null);
    setQuery("");
  };

  const normalizedGroups: ModelPickerGroup[] = groups
    ? groups.filter((g) => g.models.length > 0)
    : models && models.length > 0
      ? [{ label: "", models }]
      : [];

  const flat: FlatModelItem[] = normalizedGroups.flatMap((g) =>
    g.models.map((model) => ({
      groupKey: g.profileId ?? g.label,
      groupLabel: g.label,
      profileId: g.profileId,
      model
    }))
  );

  const isCascading = normalizedGroups.length > 1;
  const hasModels = flat.length > 0 && !disabled;

  const isItemSelected = (item: FlatModelItem) =>
    item.model.id === value && (!item.profileId || !activeProfileId || item.profileId === activeProfileId);

  const selectedItem = flat.find(isItemSelected);
  const activeSubGroup =
    isCascading && openSubKey
      ? normalizedGroups.find((g) => (g.profileId ?? g.label) === openSubKey) ?? null
      : null;

  const q = query.trim().toLowerCase();
  const baseSubItems: FlatModelItem[] = isCascading
    ? (activeSubGroup?.models ?? []).map((model) => ({
        groupKey: activeSubGroup!.profileId ?? activeSubGroup!.label,
        groupLabel: activeSubGroup!.label,
        profileId: activeSubGroup!.profileId,
        model
      }))
    : flat;

  const visibleItems: FlatModelItem[] = q
    ? baseSubItems.filter((item) => `${item.model.id} ${item.model.label}`.toLowerCase().includes(q))
    : baseSubItems;

  const active = Math.min(highlight, Math.max(0, visibleItems.length - 1));

  const defaultTriggerLabel = hasModels
    ? `${selectedItem?.model.label || value}${
        selectedItem && !selectedItem.model.vision ? ` · ${strings.textOnlyTag}` : ""
      }`
    : strings.modelUnconfigured;
  const triggerLabel = label ?? defaultTriggerLabel;

  const openPicker = () => {
    if (!hasModels) return;
    setOpenSubKey(null);
    setQuery("");
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect && typeof window !== "undefined") {
      const desiredW = isCascading ? PROVIDER_MENU_WIDTH : SINGLE_COL_WIDTH;
      const maxWidth = Math.max(180, window.innerWidth - VIEWPORT_MARGIN * 2);
      const width = Math.min(maxWidth, Math.max(desiredW, isCascading ? desiredW : rect.width));
      const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, window.innerWidth - width - VIEWPORT_MARGIN));
      const estHeight = isCascading
        ? Math.min(MAX_LIST_HEIGHT, normalizedGroups.length * ROW_HEIGHT + 16)
        : Math.min(MAX_LIST_HEIGHT, Math.max(2, flat.length) * ROW_HEIGHT + 12) + HEADER_ESTIMATE;
      const fitsBelow = rect.bottom + ANCHOR_GAP + estHeight <= window.innerHeight - VIEWPORT_MARGIN;
      const fitsAbove = rect.top - ANCHOR_GAP - estHeight >= VIEWPORT_MARGIN;
      if ((variant === "inline" && fitsAbove) || (!fitsBelow && fitsAbove)) {
        setPos({ left, width, bottom: Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.top + ANCHOR_GAP) });
      } else {
        const top = fitsBelow
          ? rect.bottom + ANCHOR_GAP
          : Math.max(VIEWPORT_MARGIN, window.innerHeight - estHeight - VIEWPORT_MARGIN);
        setPos({ left, width, top });
      }
    }
    setHighlight(0);
    setOpen(true);
  };

  const openSubmenuFor = (key: string, rowEl: HTMLElement | null) => {
    const group = normalizedGroups.find((g) => (g.profileId ?? g.label) === key);
    if (!group) return;
    setOpenSubKey(key);
    setQuery("");
    setHighlight(0);
    if (typeof window === "undefined") return;
    const panelRect = panelRef.current?.getBoundingClientRect();
    const rowRect = rowEl?.getBoundingClientRect() ?? panelRect;
    if (!panelRect || !rowRect) return;
    const width = Math.min(SUBMENU_WIDTH, Math.max(200, window.innerWidth - VIEWPORT_MARGIN * 2));
    const rightSpace = window.innerWidth - panelRect.right - ANCHOR_GAP - VIEWPORT_MARGIN;
    const left =
      rightSpace >= width
        ? panelRect.right + ANCHOR_GAP
        : Math.max(VIEWPORT_MARGIN, panelRect.left - ANCHOR_GAP - width);
    const estHeight = Math.min(MAX_LIST_HEIGHT, Math.max(1, group.models.length) * ROW_HEIGHT + 16) + HEADER_ESTIMATE;
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - estHeight - VIEWPORT_MARGIN);
    const top = Math.max(VIEWPORT_MARGIN, Math.min(rowRect.top - 6, maxTop));
    setSubPos({ left, width, top });
  };

  const dismissHost = useRefEffect<HTMLDivElement>(() => {
    if (!open || typeof window === "undefined") return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        panelRef.current?.contains(target) ||
        subPanelRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      closeRef.current();
    };
    const onWindowKey = (e: KeyboardEvent) => {
      if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        if (isCascading && openSubKey) {
          setOpenSubKey(null);
          setQuery("");
          return;
        }
        closeRef.current();
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onWindowKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onWindowKey, true);
    };
  }, [open, isCascading, openSubKey]);

  const searchHost = useRefEffect<HTMLInputElement>(
    (el) => {
      if (!open) return;
      if (isCascading && !openSubKey) return;
      el.focus();
    },
    [open, isCascading, openSubKey]
  );

  const moveHighlight = (next: number) => {
    setHighlight(next);
    const row = listRef.current?.querySelectorAll("[data-model-row]")[next] as HTMLElement | undefined;
    row?.scrollIntoView({ block: "nearest" });
  };

  const commit = (item: FlatModelItem) => {
    onChange(item.model.id, item.profileId);
    closeRef.current();
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
    const count = visibleItems.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveHighlight(count === 0 ? 0 : (active + 1) % count);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveHighlight(count === 0 ? 0 : (active - 1 + count) % count);
    } else if (e.key === "ArrowLeft" && isCascading && !query) {
      e.preventDefault();
      setOpenSubKey(null);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const opt = visibleItems[active];
      if (opt) commit(opt);
    }
  };

  const triggerClass =
    variant === "inline"
      ? "inline-flex items-center gap-1 h-6 px-1.5 rounded-ctl hover:bg-surface text-code font-mono text-ink-dim hover:text-ink disabled:opacity-40 transition-colors max-w-[144px] min-w-0 cursor-default"
      : "h-7 w-full px-2 rounded-ctl bg-field border border-rule text-code font-mono text-ink disabled:opacity-50 flex items-center justify-between gap-2 focus:outline-none focus:border-rule-strong cursor-default";

  const renderModelListPanel = (
    refCb: typeof panelRef,
    box: { left: number; width: number; top?: number; bottom?: number },
    testAttr: Record<string, string>
  ) => (
    <div
      ref={refCb}
      role="dialog"
      {...testAttr}
      style={{
        left: `${box.left}px`,
        width: `${box.width}px`,
        ...(box.top !== undefined ? { top: `${box.top}px` } : {}),
        ...(box.bottom !== undefined ? { bottom: `${box.bottom}px` } : {})
      }}
      className="fixed z-50 rounded-popover bg-panel shadow-popover overflow-hidden flex flex-col animate-pop-in"
    >
      <div className="flex items-center gap-1.5 px-2.5 py-2 border-b border-rule bg-panel">
        <SearchGlyph size={12} className="text-ink-dim shrink-0" />
        <input
          ref={searchHost}
          type="search"
          role="searchbox"
          name="model-search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellcheck={false}
          data-1p-ignore="true"
          data-lpignore="true"
          value={query}
          placeholder={strings.modelSearchPlaceholder}
          onInput={(e) => {
            setQuery((e.target as HTMLInputElement).value);
            setHighlight(0);
          }}
          onCompositionEnd={(e) => {
            setQuery((e.target as HTMLInputElement).value);
            setHighlight(0);
          }}
          onKeyDown={handleKeyDown}
          onPointerDown={(e) => e.stopPropagation()}
          className="w-full appearance-none bg-transparent outline-none text-ui text-ink placeholder:text-ink-muted [&::-webkit-search-cancel-button]:hidden"
        />
      </div>

      <div
        ref={listRef}
        className="overflow-y-auto p-1.5 flex flex-col gap-0.5"
        style={{ maxHeight: `${MAX_LIST_HEIGHT}px` }}
      >
        {visibleItems.map((item, idx) => {
          const selected = isItemSelected(item);
          const isActive = idx === active;
          return (
            <button
              key={`${item.groupKey}:${item.model.id}`}
              type="button"
              data-model-row={item.model.id}
              onClick={() => commit(item)}
              onMouseMove={() => setHighlight(idx)}
              className={`w-full min-h-[30px] px-2 rounded-ctl flex items-center justify-between gap-2 text-code font-mono text-left ${
                selected
                  ? "bg-field-active text-ink font-medium"
                  : isActive
                    ? "bg-raised text-ink"
                    : "text-ink-dim hover:bg-raised hover:text-ink"
              }`}
            >
              <span className="truncate">{item.model.label}</span>
              <span className="flex items-center gap-1 shrink-0">
                {!item.model.vision && <span className="text-meta text-ink-muted">{strings.textOnlyTag}</span>}
                {selected && <CheckGlyph size={12} className="text-ink" />}
              </span>
            </button>
          );
        })}
        {visibleItems.length === 0 && (
          <div className="px-2.5 py-2 text-ui text-ink-muted">{strings.modelNoMatches}</div>
        )}
      </div>
    </div>
  );

  return (
    <div ref={dismissHost} className={variant === "inline" ? "relative min-w-0 flex" : "relative"}>
      <button
        ref={triggerRef}
        type="button"
        data-model-picker-trigger="true"
        disabled={!hasModels}
        onClick={() => (open ? closeRef.current() : openPicker())}
        className={triggerClass}
      >
        <span className="truncate">{triggerLabel}</span>
        <ChevronDownGlyph
          size={variant === "inline" ? 11 : 12}
          className={`shrink-0 ${open ? "text-ink" : variant === "inline" ? "text-ink-muted" : "text-ink-dim"}`}
        />
      </button>

      <select
        tabIndex={-1}
        aria-hidden="true"
        disabled={!hasModels}
        value={value}
        onChange={(e) => onChange((e.target as HTMLSelectElement).value)}
        className="hidden"
      >
        {flat.map((item) => (
          <option key={`${item.groupKey}:${item.model.id}`} value={item.model.id}>
            {item.model.label}
          </option>
        ))}
      </select>

      {open && hasModels && !isCascading && renderModelListPanel(panelRef, pos, { "data-model-picker-panel": "true" })}

      {open && hasModels && isCascading && (
        <>
          <div
            ref={panelRef}
            role="menu"
            data-model-picker-panel="true"
            data-model-picker-providers="true"
            style={{
              left: `${pos.left}px`,
              width: `${pos.width}px`,
              ...(pos.top !== undefined ? { top: `${pos.top}px` } : {}),
              ...(pos.bottom !== undefined ? { bottom: `${pos.bottom}px` } : {}),
              maxHeight: `${MAX_LIST_HEIGHT}px`
            }}
            className="fixed z-50 rounded-popover bg-panel p-1.5 shadow-popover overflow-y-auto flex flex-col gap-0.5 animate-pop-in"
          >
            {normalizedGroups.map((group) => {
              const key = group.profileId ?? group.label;
              const isOpenSub = key === openSubKey;
              const isSelectedGroup =
                Boolean(activeProfileId && group.profileId === activeProfileId) ||
                selectedItem?.groupKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={isOpenSub}
                  data-provider-row={key}
                  onMouseEnter={(e) => openSubmenuFor(key, e.currentTarget as HTMLElement)}
                  onClick={(e) => openSubmenuFor(key, e.currentTarget as HTMLElement)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "Enter") {
                      e.preventDefault();
                      openSubmenuFor(key, e.currentTarget as HTMLElement);
                    }
                  }}
                  className={`h-[30px] px-2 rounded-ctl text-row text-left flex items-center justify-between gap-1.5 w-full ${
                    isOpenSub ? "bg-raised text-ink font-medium" : "text-ink-dim hover:text-ink hover:bg-raised"
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${isSelectedGroup ? "bg-ink" : "bg-transparent"}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{group.label}</span>
                  </span>
                  <ChevronRightGlyph size={11} className="shrink-0 text-ink-muted" />
                </button>
              );
            })}
          </div>

          {activeSubGroup &&
            renderModelListPanel(subPanelRef, subPos, { "data-model-picker-submenu": activeSubGroup.profileId ?? activeSubGroup.label })}
        </>
      )}
    </div>
  );
}
