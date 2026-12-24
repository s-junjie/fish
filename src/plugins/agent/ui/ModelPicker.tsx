import { useRef, useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import { CheckGlyph, ChevronDownGlyph, SearchGlyph } from "../../_shared/glyphs";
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

interface FilteredSection {
  groupKey: string;
  groupLabel?: string;
  items: Array<FlatModelItem & { flatIndex: number }>;
}

const MAX_LIST_HEIGHT = 240;
const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 4;
const ROW_ESTIMATE = 26;
const HEADER_ESTIMATE = 34;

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
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number }>({
    left: VIEWPORT_MARGIN,
    top: VIEWPORT_MARGIN,
    width: 260
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<() => void>(() => {});
  closeRef.current = () => {
    setOpen(false);
    setQuery("");
  };

  const flat: FlatModelItem[] = groups
    ? groups.flatMap((g) =>
        g.models.map((model) => ({
          groupKey: g.profileId ?? g.label,
          groupLabel: g.label,
          profileId: g.profileId,
          model
        }))
      )
    : (models ?? []).map((model) => ({ groupKey: "", model }));

  const showSections = Boolean(groups && groups.length > 1);
  const hasModels = flat.length > 0 && !disabled;
  const q = query.trim().toLowerCase();
  const filtered = q
    ? flat.filter((item) => `${item.groupLabel ?? ""} ${item.model.id} ${item.model.label}`.toLowerCase().includes(q))
    : flat;
  const sections: FilteredSection[] = [];
  for (let i = 0; i < filtered.length; i += 1) {
    const item = filtered[i];
    const last = sections[sections.length - 1];
    if (!last || last.groupKey !== item.groupKey) {
      sections.push({
        groupKey: item.groupKey,
        groupLabel: item.groupLabel,
        items: [{ ...item, flatIndex: i }]
      });
    } else {
      last.items.push({ ...item, flatIndex: i });
    }
  }
  const active = Math.min(highlight, Math.max(0, filtered.length - 1));
  const isItemSelected = (item: FlatModelItem) =>
    item.model.id === value && (!item.profileId || !activeProfileId || item.profileId === activeProfileId);

  const selectedItem = flat.find(isItemSelected);
  const defaultTriggerLabel = hasModels
    ? `${selectedItem?.model.label || value}${
        selectedItem && !selectedItem.model.vision ? ` · ${strings.textOnlyTag}` : ""
      }`
    : strings.modelUnconfigured;
  const triggerLabel = label ?? defaultTriggerLabel;

  const openPicker = () => {
    if (!hasModels) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect && typeof window !== "undefined") {
      const maxWidth = Math.max(240, window.innerWidth - VIEWPORT_MARGIN * 2);
      const width = Math.min(maxWidth, Math.max(variant === "inline" ? 360 : 320, rect.width));
      const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, window.innerWidth - width - VIEWPORT_MARGIN));
      const estRows = flat.length + (showSections ? (groups?.length ?? 0) : 0);
      const estHeight = Math.min(MAX_LIST_HEIGHT, Math.max(1, estRows) * ROW_ESTIMATE + 8) + HEADER_ESTIMATE;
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
    const curIndex = flat.findIndex(isItemSelected);
    setHighlight(curIndex >= 0 ? curIndex : 0);
    setOpen(true);
  };

  const dismissHost = useRefEffect<HTMLDivElement>(() => {
    if (!open || typeof window === "undefined") return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      closeRef.current();
    };
    const onWindowKey = (e: KeyboardEvent) => {
      if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
      if (e.key === "Escape") {
        e.stopPropagation();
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
  }, [open]);

  const searchHost = useRefEffect<HTMLInputElement>((el) => {
    if (!open) return;
    el.focus();
  }, [open]);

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
    const count = filtered.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveHighlight(count === 0 ? 0 : (active + 1) % count);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveHighlight(count === 0 ? 0 : (active - 1 + count) % count);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const opt = filtered[active];
      if (opt) commit(opt);
    }
  };

  const triggerClass =
    variant === "inline"
      ? "inline-flex items-center gap-1 h-6 px-1.5 rounded-ctl hover:bg-surface text-code font-mono text-ink-dim hover:text-ink disabled:opacity-40 transition-colors max-w-[180px] min-w-0 cursor-default"
      : "h-7 w-full px-2 rounded-ctl bg-field border border-rule text-code font-mono text-ink disabled:opacity-50 flex items-center justify-between gap-2 focus:outline-none focus:border-rule-strong cursor-default";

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

      {open && hasModels && (
        <div
          ref={panelRef}
          role="dialog"
          data-model-picker-panel="true"
          style={{
            left: `${pos.left}px`,
            width: `${pos.width}px`,
            ...(pos.top !== undefined ? { top: `${pos.top}px` } : {}),
            ...(pos.bottom !== undefined ? { bottom: `${pos.bottom}px` } : {})
          }}
          className="fixed z-50 rounded-popover bg-panel shadow-popover overflow-hidden"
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
          <div ref={listRef} className="overflow-y-auto pb-1" style={{ maxHeight: `${MAX_LIST_HEIGHT}px` }}>
            {sections.map((sec) => (
              <div key={sec.groupKey}>
                {showSections && sec.groupLabel && (
                  <div className="sticky top-0 z-10 bg-panel px-3 py-1.5 text-micro uppercase text-ink-dim border-b border-rule">
                    {sec.groupLabel}
                  </div>
                )}
                {sec.items.map((item) => (
                  <button
                    key={`${item.groupKey}:${item.model.id}`}
                    type="button"
                    data-model-row={item.model.id}
                    onClick={() => commit(item)}
                    onMouseMove={() => setHighlight(item.flatIndex)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-1 text-code font-mono text-left ${
                      item.flatIndex === active
                        ? "bg-raised text-ink"
                        : "text-ink-dim hover:bg-raised hover:text-ink"
                    }`}
                  >
                    <span className="truncate">{item.model.label}</span>
                    <span className="flex items-center gap-1 shrink-0">
                      {!item.model.vision && <span className="text-tag text-ink-muted">{strings.textOnlyTag}</span>}
                      {isItemSelected(item) && <CheckGlyph size={12} className="text-brand-strong" />}
                    </span>
                  </button>
                ))}
              </div>
            ))}
            {filtered.length === 0 && (
              <div className="px-3 py-2 text-ui text-ink-muted">{strings.modelNoMatches}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
