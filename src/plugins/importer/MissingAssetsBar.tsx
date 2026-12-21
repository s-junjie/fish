import type { PluginHostContext } from "../../core/plugins/plugin-contract";
import { useRef } from "../_host";
import type { MissingAsset } from "../_shared/html-import/html-types";
import { getStrings } from "./i18n";

export interface PendingMissingAssets {
  name: string;
  elements: number;
  missing: MissingAsset[];
}

interface MissingAssetsBarProps {
  ui: PluginHostContext["ui"];
  locale: string;
  pending: PendingMissingAssets;
  disabled: boolean;
  onSelectFolder: (files: FileList) => void;
  onDismiss: () => void;
}

export function MissingAssetsBar({
  ui,
  locale,
  pending,
  disabled,
  onSelectFolder,
  onDismiss
}: MissingAssetsBarProps) {
  const { Button } = ui;
  const s = getStrings(locale);
  const folderInputRef = useRef<HTMLInputElement>(null);

  return (
    <div
      data-asset-notice="true"
      className="px-2.5 py-2 rounded-ctl border border-rule bg-surface flex flex-col gap-2 font-sans"
    >
      <div className="flex flex-col gap-0.5">
        <div className="text-ui text-ink">{s.assetsMissing(pending.elements, pending.missing.length)}</div>
        <div className="text-micro text-ink-muted">{s.assetsMissingHint}</div>
      </div>

      <div className="flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="text" disabled={disabled} onClick={onDismiss}>
          {s.cancelAction}
        </Button>
        <Button
          variant="primary"
          size="text"
          disabled={disabled}
          onClick={() => folderInputRef.current?.click()}
        >
          {s.assetsPickFolder}
        </Button>
      </div>

      <input
        ref={(el: HTMLInputElement | null) => {
          folderInputRef.current = el;
          el?.setAttribute("webkitdirectory", "");
        }}
        type="file"
        name="importer-asset-directory"
        multiple
        className="hidden"
        onChange={(event) => {
          const input = event.currentTarget as HTMLInputElement;
          if (input.files && input.files.length > 0) onSelectFolder(input.files);
          input.value = "";
        }}
      />
    </div>
  );
}
