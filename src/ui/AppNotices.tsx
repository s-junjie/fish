import { History, AlertTriangle, X, Loader2, ImageOff, RefreshCw } from "lucide-react";
import { useRef } from "preact/hooks";
import { t } from "../i18n";
import type { DesignDocument } from "../core/dsl/types";
import type { AutosaveController } from "../core/persistence/autosave-controller";
import type { PendingAssets } from "./hooks/useHtmlImport";
import { Button } from "./Button";
import { TITLE_BAR_HEIGHT } from "./toolbar/titlebar-layout";
import { ROW_CLASS, ROW_TIGHT_CLASS } from "./row-style";

interface AppNoticesProps {
  pendingRecovery: DesignDocument | null;
  onRecover?: () => void;
  openedName: string | null;
  loadFailed: boolean;
  hintMessage?: string;
  onHintDismiss?: () => void;
  busyMessage?: string | null;
  historyOpen: boolean;
  fileConflict?: boolean;
  fileUpdated?: boolean;
  onLoadFromDisk?: () => void;
  onKeepMine?: () => void;
  onDismissFileUpdated?: () => void;
  pendingAssets?: PendingAssets | null;
  onAttachAssetFolder?: (files: FileList) => void;
  onDismissAssetFolder?: () => void;
  commitSnapshot: (doc: DesignDocument) => void;
  setPendingRecovery: (doc: DesignDocument | null) => void;
  controllerRef: { current: AutosaveController | null };
}

export function AppNotices(props: AppNoticesProps) {
  const {
    pendingRecovery,
    onRecover,
    openedName,
    loadFailed,
    hintMessage,
    onHintDismiss,
    busyMessage,
    historyOpen,
    fileConflict,
    fileUpdated,
    onLoadFromDisk,
    onKeepMine,
    onDismissFileUpdated,
    pendingAssets,
    onAttachAssetFolder,
    onDismissAssetFolder,
    commitSnapshot,
    setPendingRecovery,
    controllerRef
  } = props;
  const folderInputRef = useRef<HTMLInputElement>(null);

  if (
    (!pendingRecovery || historyOpen) &&
    !loadFailed &&
    !(fileConflict && !historyOpen) &&
    !(fileUpdated && !fileConflict && !historyOpen) &&
    !hintMessage &&
    !busyMessage &&
    !pendingAssets
  ) {
    return null;
  }

  return (
    <div
      style={{ top: TITLE_BAR_HEIGHT + 12 }}
      className="fixed left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-2 pointer-events-none"
    >
      {}
      {pendingRecovery && !historyOpen && (
        <div className="pointer-events-auto font-sans bg-surface border border-rule-strong text-ink text-ui px-3 py-1.5 rounded-dock flex items-center gap-3">
          <div className={ROW_CLASS}>
            <History size={14} className="text-brand flex-none" />
            <span>{t("autosave.recoveryFound")}</span>
          </div>
          <div className={ROW_TIGHT_CLASS}>
            <Button
              variant="primary"
              size="text"
              onClick={() => {
                if (onRecover) onRecover();
                else commitSnapshot(pendingRecovery);
                setPendingRecovery(null);
              }}
            >
              {t("autosave.recoveryRestore")}
            </Button>
            <Button
              variant="ghost"
              size="text"
              onClick={() => {
                void controllerRef.current?.discardRecovery();
                setPendingRecovery(null);
              }}
            >
              {t("autosave.recoveryDiscard")}
            </Button>
          </div>
        </div>
      )}

      {}
      {fileConflict && !historyOpen && (
        <div
          data-file-conflict="true"
          className="pointer-events-auto font-sans bg-surface border border-rule-strong text-ink text-ui px-3 py-1.5 rounded-dock flex items-center gap-3 animate-pop-in"
        >
          <div className={ROW_CLASS}>
            <AlertTriangle size={14} className="text-measure-coral flex-none" />
            <span>{t("autosave.fileChanged")}</span>
          </div>
          <div className={ROW_TIGHT_CLASS}>
            {}
            <Button variant="primary" size="text" onClick={onLoadFromDisk}>
              {t("autosave.fileChangedLoad")}
            </Button>
            <Button variant="ghost" size="text" onClick={onKeepMine}>
              {t("autosave.fileChangedKeep")}
            </Button>
          </div>
        </div>
      )}

      {fileUpdated && !fileConflict && !historyOpen && (
        <div
          data-file-updated="true"
          className="pointer-events-auto font-sans bg-surface border border-rule-strong text-ink text-ui px-3 py-1.5 rounded-dock flex items-center gap-3 animate-pop-in"
        >
          <div className={ROW_CLASS}>
            <RefreshCw size={14} className="text-brand flex-none" />
            <span>{t("autosave.fileUpdated")}</span>
          </div>
          <div className={ROW_TIGHT_CLASS}>
            <Button variant="primary" size="text" onClick={onLoadFromDisk}>
              {t("autosave.fileUpdatedReload")}
            </Button>
            <Button variant="ghost" size="text" onClick={onDismissFileUpdated}>
              {t("autosave.fileUpdatedDismiss")}
            </Button>
          </div>
        </div>
      )}

      {}
      {loadFailed && (
        <div className="pointer-events-auto font-sans bg-surface border border-rule-strong text-ink text-ui px-4 py-3 rounded-panel flex items-center gap-3">
          <AlertTriangle size={16} className="text-measure-coral flex-none" />
          <div>
            <div>{t("autosave.loadCorrupt")}</div>
            {openedName && <div className="text-ui text-ink-dim mt-0.5">{openedName}</div>}
          </div>
        </div>
      )}

      {}
      {pendingAssets && (
        <div
          data-asset-notice="true"
          className="pointer-events-auto font-sans bg-surface border border-rule-strong text-ink text-ui px-3 py-1.5 rounded-dock flex items-center gap-3 animate-pop-in"
        >
          <ImageOff size={14} className="text-brand flex-none" />
          <div>
            <div>
              {t("htmlImport.assetsNotice", { k: pendingAssets.elements, n: pendingAssets.missing.length })}
            </div>
            <div className="text-ui text-ink-dim mt-0.5">{t("htmlImport.assetsNoticeWhy")}</div>
          </div>
          <div className={ROW_TIGHT_CLASS}>
            <Button variant="primary" size="text" onClick={() => folderInputRef.current?.click()}>
              {t("htmlImport.assetsPick")}
            </Button>
            <Button variant="ghost" size="text" onClick={onDismissAssetFolder}>
              {t("common.close")}
            </Button>
          </div>
          <input
            ref={(el: HTMLInputElement | null) => {
              folderInputRef.current = el;
              el?.setAttribute("webkitdirectory", "");
            }}
            type="file"
            name="asset-directory"
            multiple
            className="hidden"
            onChange={(event) => {
              const input = event.currentTarget as HTMLInputElement;
              if (input.files && input.files.length > 0) onAttachAssetFolder?.(input.files);
              input.value = "";
            }}
          />
        </div>
      )}



      {}
      {hintMessage && (
        <div
          data-hint="true"
          className="pointer-events-auto font-sans bg-surface border border-rule-strong text-ink text-ui px-4 py-2 rounded-dock flex items-center gap-2 animate-pop-in"
        >
          {hintMessage}
          {}
          {onHintDismiss && (
            <button
              type="button"
              aria-label={t("common.close")}
              title={t("common.close")}
              onClick={onHintDismiss}
              className="flex-none -mr-1 p-0.5 rounded-ctl text-ink-dim hover:text-ink hover:bg-raised"
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      {}
      {busyMessage && (
        <div
          data-busy="true"
          className="pointer-events-auto font-sans bg-surface border border-rule-strong text-ink text-ui px-4 py-2 rounded-dock flex items-center gap-2 animate-pop-in"
        >
          <Loader2 size={14} className="animate-spin flex-none text-brand" />
          <span>{busyMessage}</span>
        </div>
      )}
    </div>
  );
}
