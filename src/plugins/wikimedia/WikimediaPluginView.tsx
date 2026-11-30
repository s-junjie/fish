import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import type { AssetSearchResult } from "../../core/plugins/types";
import { useState, useRef, insertRemoteImage } from "../_host";
import { useRefEffect } from "../_host/ref-effect";
import { ImageSearchPanel, selectOrFillRemoteImage } from "../_shared/ImageSearchPanel";
import { getStrings } from "./i18n";
import { createWikimediaProvider } from "./provider";

const wikimediaProvider = createWikimediaProvider(insertRemoteImage);

export interface WikimediaPluginViewProps {
  context: PluginHostContext;
}

const DEFAULT_QUERY = "landscape";

export function WikimediaPluginView({ context }: WikimediaPluginViewProps) {
  const { ui, locale } = context;
  const { Button } = ui;
  const strings = getStrings(locale);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AssetSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const requestSeq = useRef(0);

  const runSearch = async (term: string) => {
    const clean = term.trim();
    if (!clean) return;

    setLoading(true);
    setError(null);
    const seq = ++requestSeq.current;
    try {
      const res = await wikimediaProvider.search(clean, 24);
      if (seq !== requestSeq.current) return;
      setResults(res);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      const key = err instanceof Error ? err.message : "";
      setResults([]);
      setError(key === "assets.throttled" ? strings.throttled : strings.searchFailed);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  const rootRef = useRefEffect<HTMLDivElement>(() => {
    void runSearch(DEFAULT_QUERY);
  });

  const handleSearchSubmit = (e?: Event) => {
    e?.preventDefault();
    void runSearch(query.trim() || DEFAULT_QUERY);
  };

  const handleSelectImage = async (item: AssetSearchResult) => {
    try {
      setPlacingId(item.id);
      await selectOrFillRemoteImage(context, item, strings, wikimediaProvider.insert);
    } catch (err) {
      console.error("Failed to insert Wikimedia image:", err);
    } finally {
      setPlacingId(null);
    }
  };

  return (
    <ImageSearchPanel
      rootRef={rootRef}
      Button={Button}
      inputName="wikimedia-search"
      query={query}
      onQueryChange={setQuery}
      onSubmit={handleSearchSubmit}
      results={results}
      loading={loading}
      error={error}
      placingId={placingId}
      onSelectImage={(item) => void handleSelectImage(item)}
      strings={strings}
      highlightRestrictedLicence={true}
    />
  );
}
