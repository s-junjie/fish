import { useCallback, useRef, useState } from "preact/hooks";
import { useHostLifecycle } from "./lifecycle";
import { getActivePage } from "../../core/dsl/document-ops";
import { DesignDocument } from "../../core/dsl/types";
import { EditorStore } from "../../core/store/editor-store";
import {
  AutosaveController,
  type AutosaveStatus
} from "../../core/persistence/autosave-controller";
import { IdbBackend, MemoryBackend, hasIndexedDb } from "../../core/persistence/backend";
import { createRecoveryStore } from "../../core/persistence/recovery";
import { createAssetStore } from "../../core/persistence/assets";
import { shouldWarnBeforeUnload } from "../../core/persistence/unload-guard";
import { createTimelineStore } from "../../core/persistence/timeline";
import { FILE_CHANGED_REASON, fileStamp, setFileStamp, rememberFileStamp } from "../../core/persistence/file-stamp";
import { DEV_SHELL_MISSING } from "../../core/persistence/standalone-shell";
import { inspectExternalUpdate } from "../../core/persistence/external-update";
import { reuseUnchangedPayloads } from "../../core/persistence/reuse-heavy-payload";
import { attachAssetSlices } from "../../core/persistence/asset-slices";
import {
  persistHandle,
  forgetHandle,
  pickWritebackFile,
  verifyPickedFile,
  requestWritebackPermission,
  writeBackFile,
  writebackTargetName,
  saveDocAsNewFile,
  saveAsCopyName,
  readOnlyCopyName,
  presentationCopyName
} from "../../core/persistence/writeback";
import { PRESENTATION_POLICY, READ_ONLY_POLICY, type FilePolicy } from "../../core/persistence/file-policy";
import {
  TabCoordinator,
  createBroadcastTabChannel
} from "../../core/persistence/tab-coordinator";
import {
  documentFromHtml,
  getFileId,
  FILE_ID_META_RE,
  getOpenedFileHash,
  openedFileName,
  openedFilePath,
  openedFileDirectory,
  saveInPlace,
  getFileHandle,
  getFileName,
  setFileHandle,
  setOpenedFileHash,
  adoptFileId,
  payloadHashFromHtml,
  createEmptyDocument,
  reconcileCommentsWithFile,
  markDiskSnapshotKnown
} from "../../core/data-bridge";
import { createId } from "../../core/id";
import { resetRenderUris, scheduleTierRelease } from "../../core/assets/render-uri";
import { clearHtmlEmbedCaches } from "../canvas/html-embed-cache";
import { applyDocumentTitle } from "../../core/document-title";
import { withActivePageViewport } from "../../core/interactions/page-ops";
import type { PageViewport } from "../../core/geometry/viewport";
import { t } from "../../i18n";
import { useSaveStatus } from "./useSaveStatus";
import { useDirtyBaseline } from "./useDirtyBaseline";
import { useVersionHistory } from "./useVersionHistory";
import { registerLaunchQueueConsumer, restoreWritebackOnBoot } from "./file-writeback-boot";
import { documentFromPayload } from "../../core/persistence/container";
import { readHtmlSlices } from "../../core/persistence/slice-read";
import { reconcileCommentsBlock } from "../../core/comments/comments-bridge";
import { computePayloadHash } from "../../core/persistence/recovery";
import { isBridgeHosted, saveDocumentToBridge, scheduleBridgeSave } from "../../core/plugins/mcp-bootstrap";
import { canvasElementDragging } from "../workspace-state";
import { getLatestCamera } from "../../core/engine/camera-bus";

export type { SaveStatusKind, SaveStatusState } from "./useSaveStatus";

function defaultDocumentFileName(doc: DesignDocument, openedName: string | null): string {
  return openedName || `${(doc.name || "untitled").toLowerCase().replace(/\s+/g, "-")}.fish.html`;
}

export function useFileWriteback(
  store: EditorStore,
  viewportRef?: { current: PageViewport },
  comments?: { get: () => unknown; loaded: unknown }
) {
  const { saveStatus, flashSaveStatus, clearSaveStatus } = useSaveStatus();
  const [showActivateAutosave, setShowActivateAutosave] = useState(false);
  const [writebackTarget, setWritebackTarget] = useState<string | null>(null);
  const [docNameOverride, setDocNameOverride] = useState<string | null>(null);
  const [pickMismatch, setPickMismatch] = useState<{ reason: string; pickedName: string | null } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pendingRecovery, setPendingRecovery] = useState<DesignDocument | null>(null);
  const [recoveredComments, setRecoveredComments] = useState<unknown>(undefined);
  const [autosaveStatus, setAutosaveStatus] = useState<AutosaveStatus | null>(null);
  const controllerRef = useRef<AutosaveController | null>(null);
  const tabRef = useRef<TabCoordinator | null>(null);
  const [otherTabActive, setOtherTabActive] = useState(false);
  const [fileConflict, setFileConflict] = useState(false);
  const fileConflictRef = useRef(false);
  fileConflictRef.current = fileConflict;
  const [fileUpdated, setFileUpdated] = useState(false);
  const seenDiskMtimeRef = useRef<number | null>(null);
  const dismissedDiskMtimeRef = useRef<number | null>(null);
  const checkingDiskRef = useRef(false);
  const writebackWantedRef = useRef(false);
  const [writebackPaused, setWritebackPausedState] = useState(false);
  const writebackPausedRef = useRef(false);

  const { latestBaseline, markSaved, getLastSavedDoc, isDirty } = useDirtyBaseline(
    store,
    () => controllerRef.current?.hasPendingWork() === true
  );

  const {
    versions,
    setVersions,
    showHistory,
    setShowHistory,
    showHistoryRef,
    previewingId,
    setPreviewingId,
    openHistory,
    closeHistory,
    previewVersion,
    exitPreview
  } = useVersionHistory(store, controllerRef);

  const armWriteback = useCallback((controller: AutosaveController | null): boolean => {
    if (tabRef.current?.isSuperseded()) {
      writebackWantedRef.current = true;
      return false;
    }
    if (writebackPausedRef.current) return true;
    controller?.enable();
    controller?.setWritebackEnabled(true, { flush: false });
    return true;
  }, []);

  const noteSavedBestEffort = useCallback(
    async (doc: DesignDocument, payloadHash?: string) => {
      try {
        await controllerRef.current?.noteFileSaved(doc, payloadHash);
      } catch (err) {
        console.warn("FISH: local recovery update failed after file save:", err);
      }
    },
    []
  );

  const setWritebackPaused = useCallback((paused: boolean) => {
    writebackPausedRef.current = paused;
    setWritebackPausedState(paused);
    const controller = controllerRef.current;
    if (!controller) return;
    if (tabRef.current?.isSuperseded()) {
      writebackWantedRef.current = !paused;
      return;
    }
    controller.setWritebackEnabled(!paused);
  }, []);

  const fileDoc = useCallback(
    () => (viewportRef ? withActivePageViewport(store.getDoc(), viewportRef.current) : store.getDoc()),
    [store]
  );

  const urlName = openedFileName() ?? null;
  const openedName = docNameOverride ?? urlName;
  const savedAsCopyOf = docNameOverride && urlName && docNameOverride !== urlName ? urlName : null;
const openedDocName =
    openedName && /\.html?$/i.test(openedName) ? openedName : undefined;

  const buildController = (): (() => void) => {
    const backend = hasIndexedDb() ? new IdbBackend() : new MemoryBackend();
    const controller = new AutosaveController({
      getDoc: () => store.getDoc(),
      getWritebackDoc: fileDoc,
      getComments: comments?.get,
      subscribe: (cb) =>
        store.subscribe((doc) => {
          cb(doc);
          scheduleBridgeSave(doc);
        }),
      recovery: createRecoveryStore(backend),
      assets: createAssetStore(backend),
      timeline: createTimelineStore(backend),
      historySubscribe: (cb) => store.onHistory(cb),
      applyDoc: (doc) => {
        store.setViewDoc(null);
        store.setReadOnly(null);
        setPreviewingId(null);
        store.commit(doc);
        if (showHistoryRef.current) store.setReadOnly("history-preview");
      },
      fileId: () => getFileId(),
      getFilePayloadHash: getOpenedFileHash,
      onStatus: (status) => {
        setAutosaveStatus(status);
        if (status.kind === "file-saved") {
          setShowActivateAutosave(false);
          markSaved(status.doc);
          setFileUpdated(false);
        } else if (status.kind === "file-conflict") {
          writebackWantedRef.current = false;
          setFileUpdated(false);
          setFileConflict(true);
        }
      },
      onTimeline: setVersions,
      isBusy: () => canvasElementDragging.peek() || getLatestCamera().gesturing
    });
    controllerRef.current = controller;

    const tabChannel = createBroadcastTabChannel();
    let onVisibilityChange: (() => void) | null = null;
    if (tabChannel) {
      const coordinator = new TabCoordinator(tabChannel, {
        fileId: getFileId(),
        tabId: createId("tab"),
        visible: typeof document === "undefined" || document.visibilityState !== "hidden",
        onSuperseded: () => {
          setOtherTabActive(true);
          writebackWantedRef.current = controller.isWritebackEnabled();
          void controller.suspendWriteback();
        },
        onRegained: () => {
          setOtherTabActive(false);
          if (!writebackWantedRef.current) return;
          writebackWantedRef.current = false;
          controller.setWritebackEnabled(true);
        }
      });
      coordinator.start();
      tabRef.current = coordinator;
onVisibilityChange = () =>
        coordinator.setVisibility(document.visibilityState !== "hidden");
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

      restoreWritebackOnBoot({
        store,
        controller,
        openedDocName,
        commentsLoaded: comments?.loaded,
        hasComments: Boolean(comments),
        latestBaseline,
        armWriteback,
        setRecoveredComments,
        setPendingRecovery,
        setLoadFailed,
        setAutosaveStatus,
        setShowActivateAutosave,
        setWritebackTarget
      });

      registerLaunchQueueConsumer({
        store,
        controller,
        latestBaseline,
        markSaved,
        armWriteback,
        setAutosaveStatus,
        setWritebackTarget,
        setShowActivateAutosave
      });

      return () => {
        if (onVisibilityChange) document.removeEventListener("visibilitychange", onVisibilityChange);
        controller.disable();
        controllerRef.current = null;
        tabRef.current?.stop();
        tabRef.current = null;
      };
    };
  const teardownRef = useRef<(() => void) | null>(null);
  const builtFor = useRef<{ store: unknown; fileDoc: unknown; comments: unknown } | null>(null);
  if (
    !builtFor.current ||
    builtFor.current.store !== store ||
    builtFor.current.fileDoc !== fileDoc ||
    builtFor.current.comments !== comments
  ) {
    builtFor.current = { store, fileDoc, comments };
    teardownRef.current?.();
    teardownRef.current = buildController();
  }
  useHostLifecycle(() => () => {
    teardownRef.current?.();
    teardownRef.current = null;
  });
    const rejectTarget = useCallback(
      async (reason: string, name: string | null, forget: boolean) => {
        if (forget) {
          setFileHandle(null);
          await forgetHandle(getFileId()).catch(() => undefined);
        }
        setPickMismatch({ reason, pickedName: name });
      },
      []
    );

    const activateAutosave = useCallback(async () => {
      try {
        const restored = getFileHandle();
        if (!restored) {
          const picked = await pickWritebackFile();
          if (!picked.ok) return;
          const check = await verifyPickedFile(
            picked.handle!,
            getOpenedFileHash(),
            openedDocName,
            getFileId()
          );
          if (!check.ok) {
            return rejectTarget(check.reason ?? "content-mismatch", picked.name ?? null, false);
          }
          setPickMismatch(null);
          setFileHandle(picked.handle!);
        }
        const perm = await requestWritebackPermission();
        if (perm !== "granted") {
if (restored && perm === "denied") {
            setFileHandle(null);
            await forgetHandle(getFileId()).catch(() => undefined);
            setWritebackTarget(writebackTargetName() ?? null);
          }
          setShowActivateAutosave(true);
          return;
        }
        if (restored) {
          const check = await verifyPickedFile(restored, getOpenedFileHash(), openedDocName, getFileId());
          if (!check.ok) {
            return rejectTarget(check.reason ?? "content-mismatch", restored.name ?? null, true);
          }
        }
        setPickMismatch(null);
          if (tabRef.current?.isSuperseded() !== true) {
            const written = store.getDoc();
            const res = await writeBackFile(fileDoc());
            if (!res.ok) {
              if (res.reason === FILE_CHANGED_REASON) {
                setFileConflict(true);
              } else {
                setAutosaveStatus({ kind: "file-unavailable", reason: res.reason ?? "write-failed" });
              }
              return;
            }
            tabRef.current?.setFileId(getFileId());
            await noteSavedBestEffort(written, res.payloadHash);
            markSaved(written);
            setAutosaveStatus({ kind: "file-saved", at: new Date().toISOString(), doc: latestBaseline(written) });
          }
          void persistHandle(getFileId()).catch(() => undefined);
          armWriteback(controllerRef.current);
          setWritebackTarget(writebackTargetName() ?? null);
          setShowActivateAutosave(false);
        } catch (err) {
          console.error("FISH: enabling auto-save failed:", err);
          setShowActivateAutosave(true);
        }
  }, [openedDocName, rejectTarget, store, fileDoc, latestBaseline, markSaved, armWriteback, noteSavedBestEffort]);

  const triggerSave = useCallback(async () => {
    if (isBridgeHosted()) {
      flashSaveStatus(t("app.saving"), "busy");
      const sourceDoc = store.getDoc();
      const res = await saveDocumentToBridge(sourceDoc);
      if (res.ok) {
        markSaved(sourceDoc);
        flashSaveStatus(t("app.saved"));
      } else {
        flashSaveStatus(t("app.saveFailed"), "error");
      }
      return;
    }
    const canPickWriteback = typeof window !== "undefined" && typeof (window as any).showOpenFilePicker === "function";
    if (canPickWriteback && (showActivateAutosave || !getFileHandle())) {
      await activateAutosave();
      return;
    }
    flashSaveStatus(t("app.saving"), "busy");
    const doc = fileDoc();
const sourceDoc = store.getDoc();
    try {
      const res = await saveInPlace(doc);
      if (res.success) {
        await noteSavedBestEffort(sourceDoc, res.payloadHash);
        if (res.method === "fsa") {
          void persistHandle(getFileId()).catch(() => undefined);
          armWriteback(controllerRef.current);
          setShowActivateAutosave(false);
          if (tabRef.current?.isSuperseded() !== true) {
            setAutosaveStatus({ kind: "file-saved", at: new Date().toISOString(), doc: latestBaseline(sourceDoc) });
          }
        }
        markSaved(sourceDoc);
        setWritebackTarget(writebackTargetName() ?? null);
        applyDocumentTitle(res.filename, store.getDoc().name);
        flashSaveStatus(t("app.saved"));
      } else if (res.error === FILE_CHANGED_REASON) {
        clearSaveStatus();
        setFileConflict(true);
      } else if (res.error === DEV_SHELL_MISSING) {
        clearSaveStatus();
        flashSaveStatus(t("app.saveNeedsShell"), "error");
      } else {
        console.error("FISH: save failed:", res.error ?? "unknown");
        flashSaveStatus(t("app.saveFailed"), "error");
      }
    } catch (err) {
      console.error("FISH: save threw:", err);
      flashSaveStatus(t("app.saveFailed"), "error");
    }
}, [activateAutosave, showActivateAutosave, store, fileDoc, flashSaveStatus, clearSaveStatus, latestBaseline, markSaved, armWriteback, noteSavedBestEffort]);

const loadFromDisk = useCallback(async () => {
  const handle = getFileHandle();
  if (!handle) return;
  try {
    const file = await (handle as { getFile: () => Promise<File> }).getFile();
    const slices = await readHtmlSlices(file);
    let text = slices?.payloadText ?? "";
    let parsed = slices ? documentFromPayload(slices.payloadText) : undefined;
    if (!parsed) {
      text = await file.text();
      parsed = documentFromHtml(text);
    }
    if (!parsed) {
      flashSaveStatus(t("autosave.loadFromDiskUnreadable"), "error");
      return;
    }
    const doc = await attachAssetSlices(file, reuseUnchangedPayloads(store.getDoc(), parsed));
    const writtenId = slices?.fileId ?? FILE_ID_META_RE.exec(text)?.[1];
    if (writtenId) adoptFileId(writtenId);
    if (slices) reconcileCommentsBlock(slices.fileId, slices.commentsText);
    else reconcileCommentsWithFile(text);
    setFileStamp(file.lastModified);
    markDiskSnapshotKnown(getFileId(), file.lastModified);
    await controllerRef.current?.commitVersion({
      label: t("autosave.beforeLoadFromDisk"),
      kind: "pre-restore"
    });
    setFileConflict(false);
    setFileUpdated(false);
    seenDiskMtimeRef.current = null;
    dismissedDiskMtimeRef.current = null;
    setPendingRecovery(null);
    setPreviewingId(null);
    store.setViewDoc(null);
    store.setReadOnly(null);
    clearHtmlEmbedCaches();
    resetRenderUris();
    scheduleTierRelease();
    store.commit(doc);
    const hash = slices ? computePayloadHash(slices.payloadText) : payloadHashFromHtml(text);
    setOpenedFileHash(hash);
    await noteSavedBestEffort(store.getDoc(), hash);
    markSaved(store.getDoc());
    void persistHandle(getFileId()).catch(() => undefined);
    writebackWantedRef.current = false;
    armWriteback(controllerRef.current);
    flashSaveStatus(t("autosave.loadedFromDisk"));
  } catch (err) {
    console.error("FISH: load from disk failed:", err);
    flashSaveStatus(t("autosave.loadFromDiskUnreadable"), "error");
  }
  }, [store, flashSaveStatus, markSaved, armWriteback, setPreviewingId, noteSavedBestEffort]);

const keepMine = useCallback(async () => {
  const doc = fileDoc();
  const source = store.getDoc();
  const res = await writeBackFile(doc, { force: true });
  if (!res.ok) {
    setAutosaveStatus({ kind: "file-unavailable", reason: res.reason ?? "write-failed" });
    return;
  }
  await noteSavedBestEffort(source, res.payloadHash);
  markSaved(source);
  setFileConflict(false);
  setFileUpdated(false);
  seenDiskMtimeRef.current = null;
  dismissedDiskMtimeRef.current = null;
  writebackWantedRef.current = false;
  armWriteback(controllerRef.current);
  flashSaveStatus(t("app.saved"));
  }, [store, fileDoc, flashSaveStatus, markSaved, armWriteback, noteSavedBestEffort]);

const triggerSaveAs = useCallback(async () => {
  flashSaveStatus(t("app.saving"), "busy");
  const doc = fileDoc();
  const sourceDoc = store.getDoc();
  const defaultName = saveAsCopyName(defaultDocumentFileName(doc, openedName));
  try {
    const res = await saveDocAsNewFile(doc, defaultName, undefined, { freshFileId: true });
    if (res.ok) {
      if (res.handle) {
        setFileHandle(res.handle);
        if (res.fileId) adoptFileId(res.fileId);
        await rememberFileStamp(res.handle);
        setOpenedFileHash(res.payloadHash);
        setDocNameOverride(res.name ?? null);
        writebackWantedRef.current = false;
        tabRef.current?.setFileId(getFileId());
        void persistHandle(getFileId()).catch(() => undefined);
        await noteSavedBestEffort(sourceDoc, res.payloadHash);
        armWriteback(controllerRef.current);
        setShowActivateAutosave(false);
        if (tabRef.current?.isSuperseded() !== true) {
          setAutosaveStatus({ kind: "file-saved", at: new Date().toISOString(), doc: latestBaseline(sourceDoc) });
        }
      }
      markSaved(sourceDoc);
      setWritebackTarget(res.name ?? writebackTargetName() ?? null);
      applyDocumentTitle(res.name, store.getDoc().name);
      flashSaveStatus(t("app.saved"));
    } else if (res.reason === "aborted") {
      clearSaveStatus();
    } else if (res.reason === DEV_SHELL_MISSING) {
      clearSaveStatus();
      flashSaveStatus(t("app.saveNeedsShell"), "error");
    } else {
      console.error("FISH: save-as failed:", res.reason ?? "unknown");
      flashSaveStatus(t("app.saveFailed"), "error");
    }
  } catch (err) {
    console.error("FISH: save-as threw:", err);
    flashSaveStatus(t("app.saveFailed"), "error");
  }
  }, [openedName, store, fileDoc, clearSaveStatus, flashSaveStatus, latestBaseline, markSaved, armWriteback, noteSavedBestEffort]);

const savePolicyCopy = useCallback(
  async (policy: FilePolicy, suggestedName: (doc: DesignDocument) => string, savedMessage: string) => {
    flashSaveStatus(t("app.saving"), "busy");
    const doc = fileDoc();
    try {
      const res = await saveDocAsNewFile(doc, suggestedName(doc), undefined, { freshFileId: true, policy });
      if (res.ok) {
        flashSaveStatus(savedMessage);
      } else if (res.reason === "aborted") {
        clearSaveStatus();
      } else if (res.reason === DEV_SHELL_MISSING) {
        clearSaveStatus();
        flashSaveStatus(t("app.saveNeedsShell"), "error");
      } else {
        console.error(`FISH: ${policy} copy failed:`, res.reason ?? "unknown");
        flashSaveStatus(t("app.saveFailed"), "error");
      }
    } catch (err) {
      console.error(`FISH: ${policy} copy threw:`, err);
      flashSaveStatus(t("app.saveFailed"), "error");
    }
  },
  [fileDoc, clearSaveStatus, flashSaveStatus]
);

const triggerSaveAsReadOnly = useCallback(
  () =>
    savePolicyCopy(
      READ_ONLY_POLICY,
      (doc) => readOnlyCopyName(defaultDocumentFileName(doc, openedName)),
      t("app.savedReadOnly")
    ),
  [savePolicyCopy, openedName]
);

const triggerSaveAsPresentation = useCallback(
  () =>
    savePolicyCopy(
      PRESENTATION_POLICY,
      (doc) => presentationCopyName(defaultDocumentFileName(doc, openedName)),
      t("app.savedPresentation")
    ),
  [savePolicyCopy, openedName]
);

const triggerNewFile = useCallback(() => {
  const doc = store.getDoc();
  const hasContent =
    (getActivePage(doc).children && getActivePage(doc).children.length > 0) ||
    (doc.pages && doc.pages.some((p) => p.children && p.children.length > 0));
  if (hasContent) {
    if (typeof window !== "undefined" && typeof window.confirm === "function") {
      if (!window.confirm(t("autosave.startFromScratchConfirm"))) {
        return;
      }
    }
  }
  store.commit(createEmptyDocument());
  flashSaveStatus(t("autosave.startedFromScratch"));
}, [store, flashSaveStatus]);

const checkForExternalUpdate = useCallback(async () => {
  if (checkingDiskRef.current) return;
  if (writebackPausedRef.current) return;
  checkingDiskRef.current = true;
  try {
    const saved = getLastSavedDoc();
    const hasLocalEdits =
      fileConflictRef.current ||
      (saved !== null &&
        shouldWarnBeforeUnload({
          saved: latestBaseline(saved),
          current: latestBaseline(store.getDoc()),
          owed: controllerRef.current?.hasPendingWork() === true
        }));
    const outcome = await inspectExternalUpdate({
      handle: getFileHandle(),
      baselineStamp: fileStamp(),
      dismissedMtime: dismissedDiskMtimeRef.current,
      hasLocalEdits
    });
    if (outcome.status === "conflict") {
      writebackWantedRef.current = false;
      controllerRef.current?.setWritebackEnabled(false);
      setFileUpdated(false);
      setFileConflict(true);
    } else if (outcome.status === "updated") {
      seenDiskMtimeRef.current = outcome.mtime;
      if (!hasLocalEdits && !canvasElementDragging.peek() && !showHistoryRef.current) {
        await loadFromDisk();
      } else {
        setFileUpdated(true);
      }
    } else if (outcome.status === "unchanged") {
      setFileUpdated(false);
    }
  } finally {
    checkingDiskRef.current = false;
  }
  }, [store, latestBaseline, getLastSavedDoc, loadFromDisk, showHistoryRef]);

const externalUpdateRef = useRef(checkForExternalUpdate);
externalUpdateRef.current = checkForExternalUpdate;

useHostLifecycle(() => {
  if (typeof window === "undefined") return;
  const onFocus = () => {
    void externalUpdateRef.current();
  };
  const onVisibility = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      void externalUpdateRef.current();
    }
  };
  const pollTimer = setInterval(() => {
    if (isBridgeHosted() || !getFileHandle()) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    void externalUpdateRef.current();
  }, 1500);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearInterval(pollTimer);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibility);
  };
});

const dismissFileUpdated = useCallback(() => {
  dismissedDiskMtimeRef.current = seenDiskMtimeRef.current;
  setFileUpdated(false);
}, []);

const noteUpdatedFile = useCallback(
  async (payloadHash?: string) => {
    const sourceDoc = store.getDoc();
    markSaved(sourceDoc);
    await noteSavedBestEffort(sourceDoc, payloadHash);
  },
  [store, markSaved, noteSavedBestEffort]
);

return {
  saveStatus,
  flashSaveStatus,
  pendingRecovery,
  setPendingRecovery,
  recoveredComments,
  showActivateAutosave,
  openedName,
  openedDocName,
  otherTabActive,
  fileConflict,
  fileUpdated,
  writebackPaused,
  setWritebackPaused,
  loadFromDisk,
  keepMine,
  dismissFileUpdated,
  writebackTarget,
  loadFailed,
  pickMismatch,
  dismissPickMismatch: () => setPickMismatch(null),
  versions,
  autosaveStatus,
  showHistory,
  setShowHistory,
  controllerRef,
  triggerSave,
  triggerSaveAs,
  triggerSaveAsReadOnly,
  triggerSaveAsPresentation,
  triggerNewFile,
  noteUpdatedFile,
  savedAsCopyOf,
  filePath: savedAsCopyOf ? undefined : openedFilePath(),
  fileDirectory: savedAsCopyOf ? undefined : openedFileDirectory(),
  activateAutosave,
  openHistory,
  closeHistory,
  previewVersion,
  exitPreview,
  previewingId,
    isDirty
};
}
