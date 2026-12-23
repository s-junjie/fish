import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import { useRef, useState } from "../_host";
import { focusOnMount } from "../_host/ref-effect";
import { getStrings } from "./i18n";

const FIGMA_PLUGIN_URL = "https://www.figma.com/community/plugin/1698955350000048232/fish-export";

interface ImportDropZoneProps {
  ui: PluginHostContext["ui"];
  locale: string;
  disabled: boolean;
  onFile: (file: File) => void;
  onText: (text: string, html?: string) => void;
}

export function ImportDropZone({ ui, locale, disabled, onFile, onText }: ImportDropZoneProps) {
  const { Button } = ui;
  const s = getStrings(locale);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [fallbackPaste, setFallbackPaste] = useState(false);
  const [fallbackValue, setFallbackValue] = useState("");

  const handleClipboardClick = async () => {
    if (disabled) return;
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          onText(text);
          return;
        }
      }
    } catch {
    }
    setFallbackValue("");
    setFallbackPaste(true);
  };

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={fileInputRef}
        type="file"
        name="importer-file"
        accept=".zip,.json,.html,.htm,application/zip,application/json,text/html"
        className="hidden"
        onChange={(e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (file) onFile(file);
          (e.target as HTMLInputElement).value = "";
        }}
      />

      <button
        type="button"
        disabled={disabled}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
          if (disabled) return;
          const file = e.dataTransfer?.files?.[0];
          if (file) onFile(file);
        }}
        className={`w-full min-h-32 px-4 py-8 rounded-panel border border-dashed flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer disabled:opacity-50 font-sans ${
          dragging ? "border-brand bg-brand-wash" : "border-rule bg-field hover:border-rule-strong"
        }`}
      >
        <div className="text-ui text-ink font-semibold">{s.dropHeadline}</div>
        <div className="text-micro text-ink-muted">{s.dropHint}</div>
      </button>

      <Button
        variant="primary"
        size="field"
        block
        disabled={disabled}
        onClick={() => void handleClipboardClick()}
      >
        {s.pasteButton}
      </Button>

      {fallbackPaste && (
        <div className="flex flex-col gap-1.5">
          <textarea
            ref={focusOnMount}
            rows={3}
            value={fallbackValue}
            placeholder={s.pasteFallbackPlaceholder}
            onInput={(e) => setFallbackValue((e.target as HTMLTextAreaElement).value)}
            onKeyDown={(e) => {
              if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
              if (e.key === "Escape") {
                e.stopPropagation();
                setFallbackPaste(false);
              }
            }}
            onPaste={(e) => {
              const native = e as unknown as { isComposing?: boolean; keyCode?: number };
              if (native.isComposing || native.keyCode === 229) return;
              const file = e.clipboardData?.files?.[0];
              if (file) {
                e.preventDefault();
                e.stopPropagation();
                setFallbackPaste(false);
                onFile(file);
                return;
              }
              const plain = e.clipboardData?.getData("text/plain") ?? "";
              const html = e.clipboardData?.getData("text/html") ?? "";
              if (plain || html) {
                e.preventDefault();
                e.stopPropagation();
                setFallbackPaste(false);
                onText(plain, html);
              }
            }}
            className="w-full px-2.5 py-2 rounded-ctl border border-rule bg-field text-ink placeholder:text-ink-muted text-ui focus:outline-none focus:border-rule-strong resize-none font-sans"
          />
          <div className="flex justify-end">
            <Button variant="ghost" size="text" onClick={() => setFallbackPaste(false)}>
              {s.pasteCancel}
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1 border-t border-rule pt-2.5">
        <div className="text-row text-ink-dim leading-snug">{s.figmaPluginDesc}</div>
        <a
          href={FIGMA_PLUGIN_URL}
          target="_blank"
          rel="noreferrer"
          className="text-row text-brand-strong hover:underline w-fit"
        >
          {s.figmaPluginLink}
        </a>
      </div>
    </div>
  );
}
