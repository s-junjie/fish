import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import type { AssetSearchResult } from "../../core/plugins/types";
import { useState, useRef } from "../_host";
import { useRefEffect } from "../_host/ref-effect";
import { ImageSearchPanel, selectOrFillRemoteImage } from "../_shared/ImageSearchPanel";
import { openverseProvider, type OpenverseLicenseFilter } from "./provider";
import { openverseStrings as i18n } from "./i18n";

export interface OpenversePluginViewProps {
  context: PluginHostContext;
}

const DEFAULT_QUERY = "wallpaper";

export function OpenversePluginView({ context }: OpenversePluginViewProps) {
  const { ui } = context;
  const { Button, SegmentedControl } = ui;

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AssetSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [license, setLicense] = useState<OpenverseLicenseFilter>("all");

  const termRef = useRef(DEFAULT_QUERY);
  const requestSeq = useRef(0);
  const startedRef = useRef(false);

  const runSearch = async (term: string, filter: OpenverseLicenseFilter) => {
    const clean = term.trim();
    if (!clean) return;

    setLoading(true);
    const seq = ++requestSeq.current;
    try {
      const res = await openverseProvider.search(clean, 24, 0, { license: filter });
      if (seq !== requestSeq.current) return;
      setResults(res);
    } catch (err) {
      console.error("Openverse search failed:", err);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  const rootRef = useRefEffect<HTMLDivElement>(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void runSearch(DEFAULT_QUERY, license);
  });

  const handleLicenseChange = (next: OpenverseLicenseFilter) => {
    if (next === license) return;
    setLicense(next);
    void runSearch(termRef.current, next);
  };

  const licenceItems = [
    { value: "all" as const, label: i18n.licenceAny, title: i18n.licenceAnyTitle, grow: true },
    { value: "unrestricted" as const, label: i18n.licenceUnrestricted, title: i18n.licenceUnrestrictedTitle, grow: true },
    { value: "commercial" as const, label: i18n.licenceCommercial, title: i18n.licenceCommercialTitle, grow: true },
    { value: "remixable" as const, label: i18n.licenceRemixable, title: i18n.licenceRemixableTitle, grow: true }
  ];

  const handleSearchSubmit = (e?: Event) => {
    e?.preventDefault();
    const term = query.trim() || DEFAULT_QUERY;
    termRef.current = term;
    void runSearch(term, license);
  };

  const handleSelectImage = async (item: AssetSearchResult) => {
    try {
      setPlacingId(item.id);
      await selectOrFillRemoteImage(context, item, i18n);
    } catch (err) {
      console.error("Failed to insert openverse image:", err);
    } finally {
      setPlacingId(null);
    }
  };

  return (
    <ImageSearchPanel
      rootRef={rootRef}
      Button={Button}
      inputName="openverse-search"
      query={query}
      onQueryChange={setQuery}
      onSubmit={handleSearchSubmit}
      results={results}
      loading={loading}
      placingId={placingId}
      onSelectImage={(item) => void handleSelectImage(item)}
      strings={i18n}
      highlightRestrictedLicence={true}
      topSlot={
        <SegmentedControl
          items={licenceItems}
          value={license}
          onChange={handleLicenseChange}
          className="w-full flex-none"
        />
      }
    />
  );
}
