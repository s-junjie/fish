import type { ComponentChildren } from "preact";
import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import type { AssetInsertPayload, AssetInsertResult, AssetInsertTarget, AssetSearchResult } from "../../core/plugins/types";
import {
  dragPayload,
  getActivePage,
  insertRemoteImage,
  mapElements,
  updateActivePageElements
} from "../_host";
import { ImageGlyph, SearchGlyph, SpinnerGlyph } from "./glyphs";

export interface ImageSearchStrings {
  searchPlaceholder: string;
  searchAction: string;
  searching: string;
  noResults: string;
  filled: string;
  inserted: string;
}

export async function selectOrFillRemoteImage(
  context: PluginHostContext,
  item: AssetSearchResult,
  strings: Pick<ImageSearchStrings, "filled" | "inserted">,
  insertFn: (
    result: AssetSearchResult,
    target: AssetInsertTarget
  ) => AssetInsertResult | Promise<AssetInsertResult> = insertRemoteImage
): Promise<void> {
  const { docRef, primarySelected, commitSnapshot, notify, dropTopLeft } = context;
  const target = primarySelected
    ? { x: primarySelected.x + primarySelected.width + 16, y: primarySelected.y }
    : { x: 0, y: 0 };

  const { element, asset } = await insertFn(item, target);
  if (!asset) return;

  const nextAssets = [...(docRef.current.assets || []), asset];
  const curPage = getActivePage(docRef.current);

  if (primarySelected) {
    let filled = false;
    const nextElements = mapElements(curPage.children, (el) => {
      if (el.id !== primarySelected.id) return el;
      filled = true;
      return {
        ...el,
        fills: [{ type: "image" as const, assetId: asset.id, fit: "cover" as const }]
      };
    });

    if (filled) {
      commitSnapshot({
        ...updateActivePageElements(docRef.current, nextElements),
        assets: nextAssets
      });
      notify(strings.filled);
      return;
    }
  }

  const placed = { ...element, ...dropTopLeft({ width: element.width, height: element.height }) };
  commitSnapshot({
    ...updateActivePageElements(docRef.current, [...curPage.children, placed]),
    assets: nextAssets
  });
  notify(strings.inserted);
}

const restrictedLicence = (license: string) => /\b(nc|nd)\b/i.test(license);

export interface ImageSearchPanelProps {
  rootRef: (el: HTMLDivElement | null) => void;
  Button: PluginHostContext["ui"]["Button"];
  inputName: string;
  inputClassName?: string;
  query: string;
  onQueryChange: (value: string) => void;
  onSubmit: (e?: Event) => void;
  results: AssetSearchResult[];
  loading: boolean;
  error?: string | null;
  placingId: string | null;
  onSelectImage: (item: AssetSearchResult) => void;
  strings: ImageSearchStrings;
  highlightRestrictedLicence?: boolean;
  topSlot?: ComponentChildren;
  footerSlot?: ComponentChildren;
}

export function ImageSearchPanel({
  rootRef,
  Button,
  inputName,
  inputClassName = "bg-field",
  query,
  onQueryChange,
  onSubmit,
  results,
  loading,
  error,
  placingId,
  onSelectImage,
  strings,
  highlightRestrictedLicence = false,
  topSlot,
  footerSlot
}: ImageSearchPanelProps) {
  return (
    <div ref={rootRef} className="p-3 flex flex-col gap-2.5 font-sans h-full box-border">
      <form onSubmit={onSubmit} className="flex items-center gap-1.5 flex-none">
        <div className="relative flex-1 flex items-center">
          <SearchGlyph size={13} className="absolute left-2.5 text-ink-muted pointer-events-none" />
          <input
            type="text"
            name={inputName}
            value={query}
            onInput={(e) => onQueryChange((e.target as HTMLInputElement).value)}
            onCompositionEnd={(e) => onQueryChange((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.isComposing || (e as any).keyCode === 229) return;
              if (e.key === "Enter") {
                e.preventDefault();
                onSubmit();
              }
            }}
            placeholder={strings.searchPlaceholder}
            className={`w-full h-[25px] pl-7 pr-2.5 ${inputClassName} text-ink placeholder:text-ink-muted text-ui rounded-ctl border border-rule focus:outline-none focus:border-rule-strong font-sans`}
          />
        </div>
        <Button variant="primary" size="field" type="submit" disabled={loading}>
          {loading ? <SpinnerGlyph size={13} className="animate-spin" /> : strings.searchAction}
        </Button>
      </form>

      {topSlot}

      <div className="relative flex-1 min-h-[240px] overflow-y-auto border border-rule rounded-ctl p-1.5 bg-inset">
        {loading && results.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-ink-muted text-ui">
            <SpinnerGlyph size={18} className="animate-spin text-brand-strong" />
            <span>{strings.searching}</span>
          </div>
        ) : error ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-ink-muted text-ui text-center">
            <ImageGlyph size={24} className="opacity-40" />
            <span>{error}</span>
          </div>
        ) : results.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-ink-muted text-ui text-center">
            <ImageGlyph size={24} className="opacity-40" />
            <span>{strings.noResults}</span>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {results.map((img) => {
              const payload: AssetInsertPayload = {
                insert: "remote-image",
                result: img
              };
              const licenceTone =
                highlightRestrictedLicence && img.credit?.license && restrictedLicence(img.credit.license)
                  ? "text-ink"
                  : "text-ink-muted";

              return (
                <button
                  key={img.id}
                  type="button"
                  draggable={placingId !== img.id}
                  onDragStart={(e) => dragPayload(e, payload)}
                  disabled={placingId === img.id}
                  onClick={() => onSelectImage(img)}
                  className="group relative rounded-ctl overflow-hidden border border-rule bg-surface hover:border-brand transition-colors text-left flex flex-col aspect-video cursor-grab active:cursor-grabbing disabled:opacity-50"
                >
                  <img
                    src={img.preview || img.src}
                    alt={img.name}
                    loading="lazy"
                    draggable={false}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-base pointer-events-none select-none"
                  />
                  {img.credit?.license && (
                    <span
                      title={highlightRestrictedLicence ? undefined : img.credit.license}
                      className={`absolute top-1 right-1 px-1 py-px rounded-swatch border border-rule-strong bg-panel text-tag pointer-events-none select-none ${licenceTone}`}
                    >
                      {img.credit.license}
                    </span>
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-1 bg-gradient-to-t from-paper/90 via-paper/50 to-transparent pointer-events-none select-none">
                    <div className="text-micro text-ink truncate">{img.name}</div>
                    {img.credit?.name && (
                      <div className="text-micro text-ink-muted truncate">{img.credit.name}</div>
                    )}
                  </div>
                  {placingId === img.id && (
                    <div className="absolute inset-0 bg-surface/80 flex items-center justify-center">
                      <SpinnerGlyph size={16} className="animate-spin text-brand-strong" />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {footerSlot}
    </div>
  );
}
