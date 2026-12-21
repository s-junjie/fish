import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import type { AssetSearchResult } from "../../core/plugins/types";
import { useState, useRef } from "../_host";
import { useRefEffect } from "../_host/ref-effect";
import { ImageSearchPanel, selectOrFillRemoteImage } from "../_shared/ImageSearchPanel";
import { clearApiKey, readApiKey, saveApiKey } from "./api-key";
import { getStrings, type PixabayPluginStrings } from "./i18n";
import { PixabayError, searchPixabay } from "./provider";

export interface PixabayPluginViewProps {
  context: PluginHostContext;
}

const DEFAULT_QUERY = "landscape";
const API_KEY_URL = "https://pixabay.com/api/docs/";

function messageFor(err: unknown, strings: PixabayPluginStrings): string {
  if (err instanceof PixabayError) {
    if (err.code === "invalidKey") return strings.invalidKey;
    if (err.code === "throttled") return strings.throttled;
  }
  return strings.searchFailed;
}

export function PixabayPluginView({ context }: PixabayPluginViewProps) {
  const { ui, notify, locale } = context;
  const { Button } = ui;
  const strings = getStrings(locale);

  const [apiKey, setApiKey] = useState(() => readApiKey());
  const [draft, setDraft] = useState(() => readApiKey());
  const [showSettings, setShowSettings] = useState(() => !readApiKey());
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AssetSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const requestSeq = useRef(0);
  const startedRef = useRef(false);

  const runSearch = async (term: string, key: string = apiKey) => {
    const clean = term.trim();
    if (!clean || !key) return;

    setLoading(true);
    setError(null);
    const seq = ++requestSeq.current;
    try {
      const res = await searchPixabay(key, clean, 24);
      if (seq !== requestSeq.current) return;
      setResults(res);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setResults([]);
      setError(messageFor(err, strings));
      if (err instanceof PixabayError && err.code === "invalidKey") setShowSettings(true);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  const rootRef = useRefEffect<HTMLDivElement>(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (apiKey) void runSearch(DEFAULT_QUERY, apiKey);
  });

  const handleSearchSubmit = (e?: Event) => {
    e?.preventDefault();
    void runSearch(query.trim() || DEFAULT_QUERY);
  };

  const handleSaveKey = (e?: Event) => {
    e?.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    saveApiKey(clean);
    setApiKey(clean);
    setDraft(clean);
    setError(null);
    setShowSettings(false);
    notify(strings.keySaved);
    void runSearch(DEFAULT_QUERY, clean);
  };

  const handleClearKey = () => {
    clearApiKey();
    setApiKey("");
    setDraft("");
    setResults([]);
    setError(null);
    setShowSettings(true);
    notify(strings.keyCleared);
  };

  const handleSelectImage = async (item: AssetSearchResult) => {
    try {
      setPlacingId(item.id);
      await selectOrFillRemoteImage(context, item, strings);
    } catch (err) {
      console.error("Failed to insert Pixabay image:", err);
    } finally {
      setPlacingId(null);
    }
  };

  if (showSettings) {
    return (
      <div className="p-3 flex flex-col gap-3 font-sans h-full box-border overflow-y-auto">
        <div className="flex items-center justify-between gap-2 flex-none">
          <div className="text-displaySm text-ink">{strings.keyTitle}</div>
          {apiKey && (
            <Button variant="ghost" size="text" onClick={() => setShowSettings(false)}>
              {strings.keyBack}
            </Button>
          )}
        </div>

        <div className="text-ui text-ink-dim">{strings.keyIntro}</div>

        <form onSubmit={handleSaveKey} className="flex flex-col gap-2 flex-none">
          <input
            type="password"
            name="pixabay-api-key"
            value={draft}
            aria-label={strings.keyTitle}
            autocomplete="off"
            spellcheck={false}
            onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.isComposing || (e as any).keyCode === 229) return;
              if (e.key === "Enter") {
                e.preventDefault();
                handleSaveKey();
              }
            }}
            placeholder={strings.keyPlaceholder}
            className="w-full h-[25px] px-2 bg-inset text-ink placeholder:text-ink-muted text-ui rounded-ctl border border-rule focus:outline-none focus:border-rule-strong font-sans"
          />
          <div className="flex items-center gap-1.5">
            <Button variant="primary" size="field" type="submit" disabled={!draft.trim()}>
              {strings.keySave}
            </Button>
            <Button variant="ghost" size="field" onClick={handleClearKey} disabled={!apiKey && !draft}>
              {strings.keyClear}
            </Button>
          </div>
        </form>

        {error && <div className="text-ui text-measure-coral">{error}</div>}

        <div className="text-ui text-ink-muted">{strings.keyRisk}</div>

        <a
          href={API_KEY_URL}
          target="_blank"
          rel="noreferrer"
          className="text-ui text-brand-strong hover:underline w-fit"
        >
          {strings.keyLink}
        </a>
      </div>
    );
  }

  return (
    <ImageSearchPanel
      rootRef={rootRef}
      Button={Button}
      inputName="pixabay-search"
      inputClassName="bg-inset"
      query={query}
      onQueryChange={setQuery}
      onSubmit={handleSearchSubmit}
      results={results}
      loading={loading}
      error={error}
      placingId={placingId}
      onSelectImage={(item) => void handleSelectImage(item)}
      strings={strings}
      footerSlot={
        <div className="flex items-center justify-between flex-none">
          <span className="text-micro text-ink-muted">PIXABAY</span>
          <Button variant="ghost" size="text" onClick={() => setShowSettings(true)}>
            {strings.keySettings}
          </Button>
        </div>
      }
    />
  );
}
