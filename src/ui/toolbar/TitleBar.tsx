import { memo } from "preact/compat";
import { History, Layers, LayoutGrid, MessageSquare, Play, SlidersHorizontal } from "lucide-react";
import { t } from "../../i18n";
import type { AutosaveStatus } from "../../core/persistence/autosave-controller";
import type { SaveStatusState } from "../hooks/useFileWriteback";
import { useSignalValue } from "../hooks/useSignalValue";
import { CHROME_ICON, CHROME_SEPARATOR_CLASS, CHROME_SLOT_CLASS, CHROME_STATE_IDLE, CHROME_STATE_OPEN } from "../chrome-style";
import {
  leftPanelOpen,
  leftPanelTab,
  openLeftTab,
  rightPanelOpen,
  toggleRightPanel
} from "../workspace-state";
import { AutosaveBadge } from "./AutosaveBadge";
import { LogoMenu } from "./LogoMenu";
import type { UpdateStatus } from "../hooks/useUpdateStatus";

interface TitleBarProps {
  hidden: boolean;
  docName: string | null;
  autosaveStatus: AutosaveStatus | null;
  saveStatus: SaveStatusState | null;
  showActivateAutosave: boolean;
  writebackTarget: string | null;
  openedName: string | null;
  filePath?: string;
  fileDirectory?: string;
  savedAsCopyOf?: string | null;
  otherTabActive: boolean;
  writebackPaused: boolean;
  historyOpen?: boolean;
  commentsActive?: boolean;
  onComment: () => void;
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
  onPresent: () => void;
  updates: UpdateStatus;
}

const PILL_SHELL_CLASS =
  "fixed top-3 z-50 h-10 rounded-dock bg-panel shadow-panel px-1.5 flex items-center gap-0.5 transition-[transform,opacity] duration-slide ease-slide";

export const TitleBar = memo(function TitleBar({
  hidden,
  docName,
  autosaveStatus,
  saveStatus,
  showActivateAutosave,
  writebackTarget,
  openedName,
  filePath,
  fileDirectory,
  savedAsCopyOf,
  otherTabActive,
  writebackPaused,
  historyOpen = false,
  commentsActive = false,
  onComment,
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
  canUseFilePicker,
  onPresent,
  updates
}: TitleBarProps) {
  const leftOpen = useSignalValue(leftPanelOpen);
  const leftTab = useSignalValue(leftPanelTab);
  const rightOpen = useSignalValue(rightPanelOpen);
  const hideClass = hidden ? "-translate-y-4 opacity-0 pointer-events-none" : "translate-y-0 opacity-100";

  return (
    <>
      <div
        data-ui-panel="top"
        data-title-bar="true"
        className={`${PILL_SHELL_CLASS} left-3 max-w-[calc(100vw-240px)] ${hideClass}`}
      >
        <div className="flex items-center gap-1.5 min-w-0 pl-0.5">
          <LogoMenu status={updates} />
          <span
            data-title-bar-name="true"
            className="truncate font-sans text-displaySm text-ink max-w-[160px] md:max-w-[240px]"
          >
            {docName ?? t("titlebar.untitled")}
          </span>
          <AutosaveBadge
            autosaveStatus={autosaveStatus}
            showActivateAutosave={showActivateAutosave}
            writebackTarget={writebackTarget}
            openedName={openedName}
            filePath={filePath}
            fileDirectory={fileDirectory}
            savedAsCopyOf={savedAsCopyOf}
            otherTabActive={otherTabActive}
            writebackPaused={writebackPaused}
            onActivateAutosave={onActivateAutosave}
            onToggleWritebackPaused={onToggleWritebackPaused}
            onSave={onSave}
            onSaveAs={onSaveAs}
            onSaveReadOnly={onSaveReadOnly}
            onSavePresentation={onSavePresentation}
            onNewFile={onNewFile}
            onOpenHistory={onOpenHistory}
            onExportJson={onExportJson}
            onImportJson={onImportJson}
            onImportFromFile={onImportFromFile}
            canUseFilePicker={canUseFilePicker}
          />
        </div>

        <div className={CHROME_SEPARATOR_CLASS} aria-hidden="true" />

        <button
          type="button"
          data-toggle-left-layers="true"
          onClick={() => openLeftTab("layers")}
          title={t("workspace.openLayers")}
          aria-label={t("workspace.openLayers")}
          className={`${CHROME_SLOT_CLASS} ${
            leftOpen && leftTab === "layers" ? CHROME_STATE_OPEN : CHROME_STATE_IDLE
          }`}
        >
          <Layers size={CHROME_ICON} />
        </button>

        <button
          type="button"
          data-toggle-left-assets="true"
          onClick={() => openLeftTab("assets")}
          title={t("workspace.openAssets")}
          aria-label={t("workspace.openAssets")}
          className={`${CHROME_SLOT_CLASS} ${
            leftOpen && leftTab === "assets" ? CHROME_STATE_OPEN : CHROME_STATE_IDLE
          }`}
        >
          <LayoutGrid size={CHROME_ICON} />
        </button>
      </div>

      <div
        data-ui-panel="top"
        className={`${PILL_SHELL_CLASS} right-3 ${hideClass}`}
      >
        <button
          type="button"
          data-history-toggle="true"
          onClick={onOpenHistory}
          title={t("history.title")}
          aria-label={t("history.title")}
          className={`${CHROME_SLOT_CLASS} ${historyOpen ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <History size={CHROME_ICON} />
        </button>

        <button
          type="button"
          onClick={onPresent}
          data-present-button="true"
          className={`${CHROME_SLOT_CLASS} ${CHROME_STATE_IDLE}`}
          title={t("titlebar.present")}
          aria-label={t("present.enter")}
        >
          <Play size={CHROME_ICON} />
        </button>

        <div className={CHROME_SEPARATOR_CLASS} aria-hidden="true" />

        <button
          type="button"
          data-tool="comment"
          data-comment-toggle="true"
          onClick={onComment}
          title={`${t("toolbar.comment")} (C)`}
          aria-label={`${t("toolbar.comment")} (C)`}
          aria-pressed={commentsActive}
          className={`${CHROME_SLOT_CLASS} ${commentsActive ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <MessageSquare size={CHROME_ICON} />
        </button>

        <button
          type="button"
          data-toggle-right-inspector="true"
          onClick={toggleRightPanel}
          title={t("workspace.toggleRight")}
          aria-label={t("workspace.toggleRight")}
          className={`${CHROME_SLOT_CLASS} ${rightOpen ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <SlidersHorizontal size={CHROME_ICON} />
        </button>
      </div>
    </>
  );
});
