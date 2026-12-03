import { useState, useRef, useCallback } from "preact/hooks";
import { ChevronDown, Check, Copy, Save, History, FileDown, FilePlus, FileUp, FileInput, AlertTriangle, ShieldCheck, RotateCcw, Lock, MonitorPlay } from "lucide-react";
import { t } from "../../i18n";
import type { AutosaveStatus } from "../../core/persistence/autosave-controller";
import { DEV_SHELL_MISSING } from "../../core/persistence/standalone-shell";
import { Button } from "../Button";
import { Switch } from "../Switch";
import { MENU_ITEM_CLASS, MENU_SEPARATOR_CLASS, MENU_SHORTCUT_CLASS, POPOVER_SURFACE_CLASS } from "../menu-style";
import { ROW_CLASS } from "../row-style";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import { useTimedFlag } from "../hooks/useTimedFlag";

interface AutosaveBadgeProps {
  autosaveStatus: AutosaveStatus | null;
  showActivateAutosave: boolean;
  writebackTarget: string | null;
  openedName: string | null;
  filePath?: string;
  fileDirectory?: string;
  savedAsCopyOf?: string | null;
  otherTabActive: boolean;
  writebackPaused: boolean;
  onActivateAutosave: () => void | Promise<unknown>;
  onToggleWritebackPaused: (paused: boolean) => void;
  onSave: () => void | Promise<unknown>;
  onSaveAs: () => void | Promise<unknown>;
  onSaveReadOnly: () => void | Promise<unknown>;
  onSavePresentation: () => void | Promise<unknown>;
  onNewFile: () => void;
  onOpenHistory: () => void;
  onExportJson: () => Promise<boolean>;
  onImportJson: () => void | Promise<unknown>;
  onImportFromFile: (file: File) => void;
  canUseFilePicker: boolean;
}

const WRITE_REASON_KEYS: Record<string, string> = {
  "no-file": "autosave.reasonNoFile",
  "no-handle": "autosave.reasonNoFile",
  "cannot-read": "autosave.reasonCannotRead",
  "not-a-fish-file": "autosave.reasonNotFish",
  "content-mismatch": "autosave.reasonMismatch",
  "name-mismatch": "autosave.reasonMismatch",
  "no-writable": "autosave.reasonWriteFailed",
  "write-failed": "autosave.reasonWriteFailed",
  "no-save-picker": "autosave.reasonUnsupported",
  "no-open-picker": "autosave.reasonUnsupported",
  [DEV_SHELL_MISSING]: "app.saveNeedsShell"
};

function describeUnavailableReason(reason: string): string {
  const known = WRITE_REASON_KEYS[reason];
  if (known) return t(known);
  const [prefix, detail] = reason.split(/:(.*)/);
  if (!detail) return reason;
  if (prefix === "permission") return t("autosave.reasonPermission", { state: detail });
  if (prefix === "backup-unavailable") return t("autosave.reasonBackup", { detail });
  return reason;
}

function splitPathForDisplay(path: string): { prefix: string; suffix: string } {
  if (!path) return { prefix: "", suffix: "" };
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = path.split(sep);
  if (parts.length > 2) {
    const splitIndex = parts.length > 3 ? parts.length - 2 : parts.length - 1;
    const prefix = parts.slice(0, splitIndex).join(sep);
    const suffix = `${sep}${parts.slice(splitIndex).join(sep)}`;
    return { prefix, suffix };
  }
  return { prefix: path, suffix: "" };
}

export function AutosaveBadge(props: AutosaveBadgeProps) {
  const {
    autosaveStatus,
    showActivateAutosave,
    writebackTarget,
    openedName,
    filePath,
    fileDirectory,
    savedAsCopyOf,
    otherTabActive,
    writebackPaused,
    onActivateAutosave,
    onToggleWritebackPaused,
    onSave,
    onSaveAs,
    onSaveReadOnly,
    onSavePresentation,
    onNewFile,
    onOpenHistory,
    onExportJson,
    onImportJson,
    onImportFromFile,
    canUseFilePicker
  } = props;

  const [isOpen, setIsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [copied, markCopied] = useTimedFlag(2000);
  const [exported, markExported] = useTimedFlag(2000);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const closePopover = useCallback(() => setIsOpen(false), []);
  const popoverHost = useDismiss(closePopover, popoverRef, containerRef);
  const pickerHost = usePickerFocus();

  const handleCopyPath = useCallback((e: MouseEvent) => {
    e.stopPropagation();
    const target = fileDirectory || filePath;
    if (!target) return;
    void navigator.clipboard.writeText(target).then(() => {
      markCopied();
    });
  }, [fileDirectory, filePath]);

  const closeAfter = (action: () => void | Promise<unknown>) => {
    const pending = action();
    void Promise.resolve(pending).finally(() => setIsOpen(false));
  };

  const handleExportJson = useCallback(() => {
    closeAfter(() =>
      onExportJson().then((ok) => {
        if (!ok) return;
        markExported();
      })
    );
  }, [onExportJson]);

  const handleImportJson = useCallback(() => {
    closeAfter(() => {
      if (canUseFilePicker) return onImportJson();
      fileInputRef.current?.click();
    });
  }, [canUseFilePicker, onImportJson]);

  const fileConflict = autosaveStatus?.kind === "file-conflict";
  const isConflict = otherTabActive || fileConflict;
  const isSaving = autosaveStatus?.kind === "file-writing" || autosaveStatus?.kind === "local-saving";
  const isFileSaved = autosaveStatus?.kind === "file-saved";
  const isLocalSaved = autosaveStatus?.kind === "local-saved";
  const errorStatus = autosaveStatus?.kind === "error" ? autosaveStatus : null;
  const unavailableStatus = autosaveStatus?.kind === "file-unavailable" ? autosaveStatus : null;
  const needsGrant = showActivateAutosave || unavailableStatus !== null;
  const isPaused = writebackPaused && !needsGrant;
  const isOff =
    !isPaused && (needsGrant || (!isFileSaved && !isSaving && !isLocalSaved && errorStatus === null));
  const isGranted = !needsGrant && !isOff;

  const activeDocName = writebackTarget || openedName;
  const grantTarget = activeDocName ?? t("autosave.fileInThisTab");
  const offDescription = canUseFilePicker
    ? t("autosave.popoverDescOff", { file: grantTarget })
    : t("autosave.reasonUnsupported");

  let labelText = t("autosave.statusOff");
  let descText = offDescription;
  let dotColor = "bg-ink-muted";
  let statusKind = autosaveStatus?.kind ?? (showActivateAutosave ? "inactive" : undefined);

  if (isConflict) {
    labelText = t("autosave.statusPaused");
    descText = fileConflict ? t("autosave.popoverDescFileConflict") : t("autosave.popoverDescPaused");
    dotColor = "bg-measure-coral";
    statusKind = "error";
  } else if (errorStatus) {
    labelText = t("autosave.statusError");
    descText = t("autosave.popoverDescError", { message: errorStatus.message });
    dotColor = "bg-measure-coral";
    statusKind = "error";
  } else if (unavailableStatus) {
    labelText = t("autosave.statusUnavailable");
    descText = t("autosave.popoverDescUnavailable", {
      reason: describeUnavailableReason(unavailableStatus.reason)
    });
    dotColor = "bg-measure-coral";
    statusKind = "unavailable";
  } else if (isPaused) {
    labelText = t("autosave.statusPaused");
    descText = t("autosave.popoverDescPausedByUser", { file: grantTarget });
    statusKind = "paused";
  } else if (isSaving) {
    labelText = t("app.saving");
    descText = isOff ? offDescription : t("autosave.popoverDescOn");
    dotColor = "bg-ink-dim animate-pulse-soft";
  } else if (isFileSaved) {
    labelText = t("autosave.statusOn");
    descText = t("autosave.popoverDescOn");
    dotColor = "bg-ink-dim";
  } else if (isLocalSaved) {
    labelText = t("autosave.statusLocal");
    descText = isOff ? offDescription : t("autosave.popoverDescLocal");
    dotColor = "bg-ink-dim";
  }

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        onClick={() => setIsOpen((prev) => !prev)}
        data-autosave-status="true"
        aria-live={isConflict || errorStatus ? "assertive" : "polite"}
        data-autosave-kind={statusKind}
        className="font-sans flex items-center gap-1.5 px-2 py-0.5 rounded-ctl text-row text-ink-dim hover:text-ink hover:bg-raised transition-colors duration-micro ease-snap"
        title={labelText}
        aria-expanded={isOpen}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
        <span className="truncate max-w-[160px]">{labelText}</span>
        <ChevronDown size={11} className="text-ink-muted" />
      </button>

      {isOpen && (
        <div
          ref={mergeRefs(popoverHost, pickerHost)}
          data-autosave-popover="true"
          className={`absolute left-1/2 -ml-36 top-full mt-1.5 w-72 origin-top ${POPOVER_SURFACE_CLASS} font-sans px-3 py-3.5 text-ui text-ink flex flex-col gap-3 animate-pop-in`}
        >
          <div className="flex items-start gap-2.5">
            {isConflict || errorStatus || unavailableStatus ? (
              <AlertTriangle size={15} className="text-measure-coral shrink-0 mt-0.5" />
            ) : isFileSaved && !isPaused ? (
              <ShieldCheck size={15} className="text-ink-dim shrink-0 mt-0.5" />
            ) : (
              <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${dotColor}`} />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-3">
                <div className="text-displaySm font-semibold text-ink leading-tight">
                  {isConflict
                    ? t("autosave.statusPaused")
                    : errorStatus
                    ? t("autosave.statusError")
                    : unavailableStatus
                    ? t("autosave.statusUnavailable")
                    : isPaused
                    ? t("autosave.statusPaused")
                    : isFileSaved
                    ? t("autosave.statusOn")
                    : isLocalSaved
                    ? t("autosave.statusLocal")
                    : t("autosave.statusOff")}
                </div>
                {isGranted && !isConflict && (
                  <Switch
                    checked={!isPaused}
                    onChange={(on) => onToggleWritebackPaused(!on)}
                    title={isPaused ? t("autosave.resumeToggle") : t("autosave.pauseToggle")}
                    aria-label={isPaused ? t("autosave.resumeToggle") : t("autosave.pauseToggle")}
                    data-autosave-toggle={isPaused ? "paused" : "running"}
                  />
                )}
              </div>
              <p className="text-row text-ink-dim leading-normal">{descText}</p>
            </div>
          </div>

          {(activeDocName || fileDirectory) && (
            <div className="bg-raised border border-rule-strong rounded-ctl p-2 flex flex-col gap-1.5 text-ui">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="truncate text-ink font-medium text-row min-w-0" title={activeDocName ?? undefined}>
                  {activeDocName || t("autosave.fileInThisTab")}
                </span>
                {(fileDirectory || filePath) && (
                  <button
                    onClick={handleCopyPath}
                    className="shrink-0 flex items-center gap-1 h-[22px] text-row text-ink-dim hover:text-ink px-2 rounded-ctl border border-rule hover:border-rule-strong hover:bg-field transition-colors"
                    title={t("autosave.copyPath")}
                  >
                    {copied ? <Check size={10} className="text-brand" /> : <Copy size={10} />}
                    <span>{copied ? t("autosave.pathCopied") : t("autosave.copyPath")}</span>
                  </button>
                )}
              </div>
              {savedAsCopyOf ? (
                <div
                  data-autosave-copy-note="true"
                  className="pt-1 border-t border-rule text-ink-muted text-row leading-relaxed"
                >
                  {t("autosave.savedAsCopy", { original: savedAsCopyOf })}
                </div>
              ) : (
                fileDirectory &&
                (() => {
                  const { prefix, suffix } = splitPathForDisplay(fileDirectory);
                  return (
                    <div
                      className="pt-1 border-t border-rule text-ink-muted text-row flex items-center min-w-0 overflow-hidden"
                      title={fileDirectory}
                    >
                      <span className="text-ink-dim mr-1 shrink-0">{t("autosave.folderLabel")}:</span>
                      <span className="truncate min-w-0">{prefix}</span>
                      {suffix ? <span className="shrink-0 max-w-[65%] truncate">{suffix}</span> : null}
                    </div>
                  );
                })()
              )}
            </div>
          )}

          {isOff && canUseFilePicker && (
            <Button
              variant="primary"
              size="field"
              block
              onClick={() => closeAfter(onActivateAutosave)}
            >
              <span className="text-brand-ink font-medium">{t("autosave.activate")}</span>
            </Button>
          )}

          <div className="border-t border-rule pt-2 flex flex-col gap-0.5 -mx-1">
            {isGranted && (
              <button
                onClick={() => closeAfter(onSave)}
                data-title-bar-save="true"
                className={`${MENU_ITEM_CLASS} justify-between`}
              >
                <div className={ROW_CLASS}>
                  <Save size={13} />
                  <span>{t("app.save")}</span>
                </div>
                <span className={MENU_SHORTCUT_CLASS}>⌘S</span>
              </button>
            )}

            <button
              onClick={() => closeAfter(onSaveAs)}
              data-title-bar-save-as="true"
              className={`${MENU_ITEM_CLASS} justify-between`}
            >
              <div className={ROW_CLASS}>
                <FileDown size={13} />
                <span>{t("app.saveAs")}</span>
              </div>
              <span className={MENU_SHORTCUT_CLASS}>⇧⌘S</span>
            </button>

            <button
              onClick={() => closeAfter(onSaveReadOnly)}
              data-title-bar-save-read-only="true"
              className={`${MENU_ITEM_CLASS} justify-between`}
            >
              <div className={ROW_CLASS}>
                <Lock size={13} />
                <span>{t("app.saveReadOnly")}</span>
              </div>
            </button>

            <button
              onClick={() => closeAfter(onSavePresentation)}
              data-title-bar-save-presentation="true"
              className={`${MENU_ITEM_CLASS} justify-between`}
            >
              <div className={ROW_CLASS}>
                <MonitorPlay size={13} />
                <span>{t("app.savePresentation")}</span>
              </div>
            </button>

            <div className={MENU_SEPARATOR_CLASS} />

            <button onClick={handleExportJson} data-title-bar-export-json="true" className={`${MENU_ITEM_CLASS} justify-between`}>
              <div className={ROW_CLASS}>
                {exported ? <Check size={13} className="text-brand" /> : <FileUp size={13} />}
                <span>{t("documentJson.exportAction")}</span>
              </div>
            </button>

            <button onClick={handleImportJson} data-title-bar-import-json="true" className={`${MENU_ITEM_CLASS} justify-between`}>
              <div className={ROW_CLASS}>
                <FileInput size={13} />
                <span>{t("documentJson.importAction")}</span>
              </div>
            </button>

            <div className={MENU_SEPARATOR_CLASS} />

            <button
              onClick={() => {
                setIsOpen(false);
                onNewFile();
              }}
              data-title-bar-new-file="true"
              className={`${MENU_ITEM_CLASS} justify-between`}
            >
              <div className={ROW_CLASS}>
                <RotateCcw size={13} />
                <span>{t("autosave.startFromScratch")}</span>
              </div>
            </button>

            <div className={MENU_SEPARATOR_CLASS} />

            <button
              onClick={() => {
                setIsOpen(false);
                onOpenHistory();
              }}
              data-title-bar-history="true"
              className={`${MENU_ITEM_CLASS} justify-between`}
            >
              <div className={ROW_CLASS}>
                <History size={13} />
                <span>{t("history.title")}</span>
              </div>
            </button>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        name="document-file"
        accept=".json"
        className="hidden"
        onChange={(e) => {
          const input = e.target as HTMLInputElement;
          const file = input.files?.[0];
          if (file) onImportFromFile(file);
          input.value = "";
        }}
      />
    </div>
  );
}
