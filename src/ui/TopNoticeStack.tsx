import { AlertTriangle, Check, History, Loader2, RefreshCw, X } from "lucide-react";
import { t } from "../i18n";
import type { DesignDocument } from "../core/dsl/types";
import type { AutosaveController } from "../core/persistence/autosave-controller";
import type { HintAction } from "./hooks/useHint";
import type { SaveStatusState } from "./hooks/useFileWriteback";
import { useSignalValue } from "./hooks/useSignalValue";
import { Button } from "./Button";
import { ROW_CLASS, ROW_TIGHT_CLASS } from "./row-style";
import { scrubHud } from "./workspace-state";

interface TopNoticeStackProps {
  pendingRecovery: DesignDocument | null;
  onRecover?: () => void;
  openedName: string | null;
  loadFailed: boolean;
  hintMessage?: string;
  hintAction?: HintAction | null;
  onHintDismiss?: () => void;
  busyMessage?: string | null;
  saveStatus: SaveStatusState | null;
  historyOpen: boolean;
  previewingId?: string | null;
  onRestorePreview?: (id: string) => void;
  onCloseHistory?: () => void;
  fileConflict?: boolean;
  fileUpdated?: boolean;
  onLoadFromDisk?: () => void;
  onKeepMine?: () => void;
  onDismissFileUpdated?: () => void;
  commitSnapshot: (doc: DesignDocument) => void;
  setPendingRecovery: (doc: DesignDocument | null) => void;
  controllerRef: { current: AutosaveController | null };
}

const NOTICE_SHELL =
  "pointer-events-auto font-sans min-h-9 bg-panel shadow-popover text-ink text-ui rounded-dock flex items-center gap-3 animate-pop-in";

const TRANSIENT_SHELL =
  "pointer-events-auto font-sans min-h-9 bg-tooltip shadow-popover rounded-dock flex items-center gap-3 animate-pop-in";

const PRIMARY_PILL =
  "h-7 px-3 rounded-full bg-ink text-panel font-sans text-row font-medium hover:opacity-90 active:scale-95 transition-[opacity,transform] duration-micro ease-snap";

const GHOST_PILL = "h-7 px-2.5 rounded-full text-row";

export function TopNoticeStack(props: TopNoticeStackProps) {
  const hud = useSignalValue(scrubHud);
  const {
    pendingRecovery,
    onRecover,
    openedName,
    loadFailed,
    hintMessage,
    hintAction,
    onHintDismiss,
    busyMessage,
    saveStatus,
    historyOpen,
    previewingId,
    onRestorePreview,
    onCloseHistory,
    fileConflict,
    fileUpdated,
    onLoadFromDisk,
    onKeepMine,
    onDismissFileUpdated,
    commitSnapshot,
    setPendingRecovery,
    controllerRef
  } = props;

  const renderTopItem = () => {
    if (hud) {
      return (
        <div
          data-scrub-hud="true"
          aria-live="polite"
          className={`${TRANSIENT_SHELL} px-3.5 text-tab text-tooltip-ink gap-1.5`}
        >
          <span className="opacity-70">{hud.label}:</span>
          <span className="font-mono tabular-nums">{hud.value}</span>
        </div>
      );
    }

    if (previewingId && onRestorePreview) {
      return (
        <div data-history-preview="true" className={`${NOTICE_SHELL} pl-3.5 pr-1.5 py-1`}>
          <div className={ROW_CLASS}>
            <History size={14} className="text-ink-dim flex-none" />
            <span>{t("history.previewNotice")}</span>
          </div>
          <div className={ROW_TIGHT_CLASS}>
            <button type="button" onClick={() => onRestorePreview(previewingId)} className={PRIMARY_PILL}>
              {t("history.restore")}
            </button>
            {onCloseHistory && (
              <Button variant="ghost" size="text" className={GHOST_PILL} onClick={onCloseHistory}>
                {t("common.cancel")}
              </Button>
            )}
          </div>
        </div>
      );
    }

    if (fileConflict && !historyOpen) {
      return (
        <div data-file-conflict="true" className={`${NOTICE_SHELL} pl-3.5 pr-1.5 py-1`}>
          <div className={ROW_CLASS}>
            <AlertTriangle size={14} className="text-measure-coral flex-none" />
            <span>{t("autosave.fileChanged")}</span>
          </div>
          <div className={ROW_TIGHT_CLASS}>
            <button type="button" onClick={onLoadFromDisk} className={PRIMARY_PILL}>
              {t("autosave.fileChangedLoad")}
            </button>
            <Button variant="ghost" size="text" className={GHOST_PILL} onClick={onKeepMine}>
              {t("autosave.fileChangedKeep")}
            </Button>
          </div>
        </div>
      );
    }

    if (loadFailed) {
      return (
        <div className={`${NOTICE_SHELL} px-3.5 py-1.5`}>
          <AlertTriangle size={14} className="text-measure-coral flex-none" />
          <div className="flex items-center gap-2 min-w-0">
            <span>{t("autosave.loadCorrupt")}</span>
            {openedName && <span className="text-row text-ink-dim truncate">{openedName}</span>}
          </div>
        </div>
      );
    }

    if (pendingRecovery && !historyOpen) {
      return (
        <div className={`${NOTICE_SHELL} pl-3.5 pr-1.5 py-1`}>
          <div className={ROW_CLASS}>
            <History size={14} className="text-ink-dim flex-none" />
            <span>{t("autosave.recoveryFound")}</span>
          </div>
          <div className={ROW_TIGHT_CLASS}>
            <button
              type="button"
              onClick={() => {
                if (onRecover) onRecover();
                else commitSnapshot(pendingRecovery);
                setPendingRecovery(null);
              }}
              className={PRIMARY_PILL}
            >
              {t("autosave.recoveryRestore")}
            </button>
            <Button
              variant="ghost"
              size="text"
              className={GHOST_PILL}
              onClick={() => {
                void controllerRef.current?.discardRecovery();
                setPendingRecovery(null);
              }}
            >
              {t("autosave.recoveryDiscard")}
            </Button>
          </div>
        </div>
      );
    }

    if (fileUpdated && !historyOpen) {
      return (
        <div data-file-updated="true" className={`${NOTICE_SHELL} pl-3.5 pr-1.5 py-1`}>
          <div className={ROW_CLASS}>
            <RefreshCw size={14} className="text-ink-dim flex-none" />
            <span>{t("autosave.fileUpdated")}</span>
          </div>
          <div className={ROW_TIGHT_CLASS}>
            <button type="button" onClick={onLoadFromDisk} className={PRIMARY_PILL}>
              {t("autosave.fileUpdatedReload")}
            </button>
            <Button variant="ghost" size="text" className={GHOST_PILL} onClick={onDismissFileUpdated}>
              {t("autosave.fileUpdatedDismiss")}
            </Button>
          </div>
        </div>
      );
    }

    if (busyMessage) {
      return (
        <div data-busy="true" className={`${NOTICE_SHELL} px-3.5 py-1 gap-2`}>
          <Loader2 size={14} className="animate-spin flex-none text-ink-dim" />
          <span>{busyMessage}</span>
        </div>
      );
    }

    if (saveStatus) {
      return (
        <div
          data-save-status={saveStatus.kind}
          aria-live="polite"
          className={`${NOTICE_SHELL} px-3.5 py-1 gap-2 text-row ${
            saveStatus.kind === "error" ? "text-measure-coral" : "text-ink-dim"
          }`}
        >
          {saveStatus.kind === "busy" && <Loader2 size={12} className="animate-spin flex-none" />}
          {saveStatus.kind === "ok" && <Check size={12} className="flex-none" />}
          {saveStatus.kind === "error" && <AlertTriangle size={12} className="flex-none" />}
          <span>{saveStatus.text}</span>
        </div>
      );
    }

    if (hintMessage) {
      if (hintAction) {
        return (
          <div data-hint="true" className={`${NOTICE_SHELL} pl-3.5 pr-1.5 py-1`}>
            <span>{hintMessage}</span>
            <div className={ROW_TIGHT_CLASS}>
              <button
                type="button"
                data-hint-action="true"
                onClick={() => {
                  const run = hintAction.onClick;
                  onHintDismiss?.();
                  run();
                }}
                className={PRIMARY_PILL}
              >
                {hintAction.label}
              </button>
              {onHintDismiss && (
                <button
                  type="button"
                  aria-label={t("common.close")}
                  title={t("common.close")}
                  onClick={onHintDismiss}
                  className="flex-none p-1 rounded-full text-ink-dim hover:text-ink hover:bg-raised transition-colors duration-micro ease-snap"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        );
      }
      return (
        <div data-hint="true" className={`${TRANSIENT_SHELL} px-3.5 py-1 gap-2 text-ui text-tooltip-ink`}>
          <span>{hintMessage}</span>
          {onHintDismiss && (
            <button
              type="button"
              aria-label={t("common.close")}
              title={t("common.close")}
              onClick={onHintDismiss}
              className="flex-none -mr-1.5 p-1 rounded-full text-tooltip-ink/70 hover:text-tooltip-ink hover:bg-tooltip-ink/10 transition-colors duration-micro ease-snap"
            >
              <X size={12} />
            </button>
          )}
        </div>
      );
    }

    return null;
  };

  const node = renderTopItem();
  if (!node) return null;

  return (
    <div
      data-top-notice-stack="true"
      className="fixed top-3 inset-x-0 z-[70] flex justify-center pointer-events-none"
    >
      {node}
    </div>
  );
}
