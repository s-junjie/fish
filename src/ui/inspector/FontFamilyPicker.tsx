import { useState, useRef, useMemo } from "preact/hooks";
import { Fragment } from "preact";
import { createPortal } from "preact/compat";
import { ChevronDown, Check, Search, Loader2, AlertCircle, Globe } from "lucide-react";
import { t } from "../../i18n";
import { useAnchoredPosition, placementStyle } from "../hooks/useAnchoredPosition";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import { focusOnMount } from "../hooks/lifecycle";
import { POPOVER_SURFACE_CLASS } from "../menu-style";
import { readLocalFonts, supportsLocalFonts } from "../../core/fonts/local-font-access";
import { WEB_FAMILIES, canonicalWebFamily } from "../../core/fonts/google-catalog";
import { isWebFontReady, prepareWebFamily } from "../../core/fonts/font-status";
import { ensurePreviewFamily, previewFamilySync } from "../../core/fonts/preview";
import { FontOption, buildFontOptions, currentLabel, firstFamily, isCurrentFontOption } from "./fonts";
import { TEXT_FIELD_CLASS } from "../ScrubInput";
import { MIXED_LABEL } from "./mixed";

interface FontFamilyPickerProps {
  value: string;
  onChange: (fontFamily: string) => void;
  mixed?: boolean;
label?: string;
}

const PANEL_WIDTH = 252;
const LIST_MAX_HEIGHT = 280;
const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;
const ROW_LIMIT = 80;
const PREVIEW_LIMIT = 18;

function fontPreview(label: string, preview?: string | null): string {
  const head = preview ? `"${preview}"` : /^[\w\- ]+$/.test(label) ? `"${label}"` : label;
  return `${head}, system-ui, sans-serif`;
}

export function listFontOptions(options: FontOption[], query: string): FontOption[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return options;
  return options.filter((option) => option.label.toLowerCase().includes(needle)).slice(0, ROW_LIMIT);
}

export function FontFamilyPicker({ value, onChange, mixed = false, label }: FontFamilyPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [localFamilies, setLocalFamilies] = useState<string[] | null>(null);
  const [noList, setNoList] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [applying, setApplying] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const knocked = useRef("");
  const listTouched = useRef(false);
  const closeRef = useRef<() => void>(() => {});
  closeRef.current = () => {
    setOpen(false);
    setQuery("");
    triggerRef.current?.focus();
  };

  const supported = supportsLocalFonts();
  const loading = supported && localFamilies === null && !noList;

  const revealCurrent = (list: FontOption[]) => {
    const index = Math.max(0, list.findIndex((opt) => isCurrentFontOption(opt, value)));
    setHighlight(index);
    requestAnimationFrame(() => {
      const row = listRef.current?.querySelectorAll<HTMLElement>("[data-font-row]")[index];
      row?.scrollIntoView({ block: "center" });
    });
  };

  const loadLocalFamilies = () => {
    void readLocalFonts().then((res) => {
      const families = res.ok ? res.families : [];
      setLocalFamilies(families);
      setNoList(!res.ok || families.length === 0);
      if (listRef.current && !listTouched.current) {
        revealCurrent(buildFontOptions(value, families, WEB_FAMILIES));
      }
    });
  };

  const openList = () => {
    setQuery("");
    listTouched.current = false;
    setOpen(true);
    revealCurrent(options);
    knock(options);
    if (localFamilies === null && !noList) loadLocalFamilies();
  };

  const pos = useAnchoredPosition({
    anchorRef: triggerRef,
    panelRef,
    deps: [open],
    compute: (el, panel) => {
      const a = el.getBoundingClientRect();
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(a.left, window.innerWidth - PANEL_WIDTH - VIEWPORT_MARGIN)
      );
      const height = panel.offsetHeight;
      const fitsBelow = a.bottom + ANCHOR_GAP + height <= window.innerHeight - VIEWPORT_MARGIN;
      const fitsAbove = a.top - ANCHOR_GAP - height >= VIEWPORT_MARGIN;
      const top = fitsBelow
        ? a.bottom + ANCHOR_GAP
        : fitsAbove
        ? a.top - ANCHOR_GAP - height
        : Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
      return { left, top };
    }
  });

const panelHost = useDismiss(() => closeRef.current(), panelRef, triggerRef);
  const pickerHost = usePickerFocus();

  const options = useMemo(
    () => buildFontOptions(value, localFamilies, WEB_FAMILIES),
    [value, localFamilies]
  );
  const triggerLabel = label ?? currentLabel(options, value);

  const filtered = useMemo(() => listFontOptions(options, query), [options, query]);
  const fromWeb = !mixed && canonicalWebFamily(firstFamily(value)) !== null;

  const previewLabels = (labels: string[]) => {
    for (const label of labels) {
      if (!canonicalWebFamily(label)) continue;
      const ready = previewFamilySync(label);
      if (ready) {
        setPreviews((prev) => (prev[label] === ready ? prev : { ...prev, [label]: ready }));
        continue;
      }
      void ensurePreviewFamily(label).then((name) => {
        if (name) setPreviews((prev) => (prev[label] ? prev : { ...prev, [label]: name }));
      });
    }
  };

  const knock = (list: FontOption[]) => {
    previewLabels(list.slice(0, PREVIEW_LIMIT).filter((option) => option.group === "web").map((option) => option.label));
  };

  const knockVisible = () => {
    const host = listRef.current;
    if (!host) return;
    const box = host.getBoundingClientRect();
    const labels: string[] = [];
    for (const row of host.querySelectorAll<HTMLElement>("[data-font-family]")) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom < box.top || rect.top > box.bottom) continue;
      labels.push(row.dataset.fontFamily ?? "");
      if (labels.length >= PREVIEW_LIMIT) break;
    }
    const key = labels.join("|");
    if (key === knocked.current) return;
    knocked.current = key;
    previewLabels(labels);
  };

  const active = Math.min(highlight, Math.max(0, filtered.length - 1));

  const moveHighlight = (next: number) => {
    listTouched.current = true;
    setHighlight(next);
    const row = listRef.current?.querySelectorAll("[data-font-row]")[next] as HTMLElement | undefined;
    row?.scrollIntoView({ block: "nearest" });
  };

  const commit = async (id: string) => {
    const named = firstFamily(id);
    const web = canonicalWebFamily(named);
    if (web && !isWebFontReady(named)) {
      setApplying(id);
      await prepareWebFamily(named);
      setApplying(null);
    }
    onChange(id);
    closeRef.current();
  };

  const isCurrentOption = (opt: FontOption) => isCurrentFontOption(opt, value);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || (e as any).keyCode === 229) return;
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
      if (opt) void commit(opt.id);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-font-trigger="1"
        title={fromWeb ? t("typography.googleFontHint") : undefined}
        onClick={() => (open ? closeRef.current() : openList())}
        onDblClick={(e) => e.stopPropagation()}
        style={label ? undefined : { fontFamily: fontPreview(triggerLabel, previews[triggerLabel]) }}
        className={`${TEXT_FIELD_CLASS} flex items-center justify-between gap-2 cursor-default`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <span className={`truncate${mixed ? " text-ink-muted" : ""}`}>{mixed ? MIXED_LABEL : triggerLabel}</span>
          {fromWeb && <Globe size={11} className="shrink-0 text-ink-dim" />}
        </span>
        <ChevronDown size={12} className={`shrink-0 ${open ? "text-ink" : "text-ink-dim"}`} />
      </button>

      {open &&
        createPortal(
          <div
            ref={mergeRefs(panelHost, pickerHost)}
            data-font-panel="1"
            role="dialog"
            style={placementStyle(pos, PANEL_WIDTH)}
            className={`fixed overflow-hidden p-1.5 ${POPOVER_SURFACE_CLASS}`}
          >
            <div className="flex items-center gap-1.5 px-2 py-1.5 border-b border-rule-strong">
              <Search size={12} className="text-ink-dim shrink-0" />
              <input
                ref={focusOnMount}
                name="font-search"
                value={query}
                placeholder={t("typography.searchFonts")}
                onChange={(e) => {
                  const next = (e.target as HTMLInputElement).value;
                  setQuery(next);
                  setHighlight(0);
                  listTouched.current = true;
                  knock(listFontOptions(options, next));
                }}
                onKeyDown={handleKeyDown}
                onPointerDown={(e) => e.stopPropagation()}
                className="w-full bg-transparent outline-none text-ui text-ink placeholder:text-ink-muted"
              />
            </div>
            <div
              ref={listRef}
              onScroll={knockVisible}
              className="overflow-y-auto pb-1"
              style={{ maxHeight: LIST_MAX_HEIGHT }}
            >
              {filtered.map((opt, i) => {
                const sectionStart = i === 0 || filtered[i - 1].group !== opt.group;
                const catalogued = opt.group === "local" && canonicalWebFamily(opt.label) !== null;
                return (
                  <Fragment key={opt.id}>
                    {sectionStart && (
                      <div className="sticky top-0 bg-panel px-3 py-1.5 text-micro uppercase text-ink-dim border-b border-rule">
                        {opt.group === "web" ? t("typography.webFonts") : t("typography.localFonts")}
                      </div>
                    )}
                    <button
                      type="button"
                      data-font-row={opt.id}
                      data-font-family={opt.label}
                      onClick={() => void commit(opt.id)}
                      onMouseMove={() => {
                        listTouched.current = true;
                        setHighlight(i);
                      }}
                      title={catalogued ? t("typography.googleFontHint") : undefined}
                      style={{ fontFamily: fontPreview(opt.label, previews[opt.label]) }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-1 text-row text-left truncate ${
                        i === active
                          ? "bg-raised text-ink"
                          : "text-ink-dim hover:bg-raised hover:text-ink"
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      <span className="flex items-center gap-1 shrink-0">
                        {catalogued && <Globe size={11} className="text-ink-dim" />}
                        {applying === opt.id ? (
                          <Loader2 size={12} className="animate-spin text-ink-dim" />
                        ) : (
                          isCurrentOption(opt) && <Check size={12} className="text-brand-strong" />
                        )}
                      </span>
                    </button>
                  </Fragment>
                );
              })}
              {filtered.length === 0 && (
                <div className="px-3 py-2 text-ui text-ink-muted">{t("typography.noMatch")}</div>
              )}
              {loading && (
                <div className="flex items-center gap-1.5 px-3 py-1.5 text-ui text-ink-muted">
                  <Loader2 size={11} className="animate-spin" />
                  {t("typography.loadingFonts")}
                </div>
              )}
            </div>
            {(!supported || noList) && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 border-t border-rule-strong text-ui text-ink-muted">
                <AlertCircle size={10} className="shrink-0" />
                {t("typography.presetsOnly")}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
