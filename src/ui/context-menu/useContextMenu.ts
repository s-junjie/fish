import { useCallback, useMemo, useState } from "preact/hooks";
import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { isContainer, mapElements } from "../../core/geometry/tree-ops";
import { editableIds, setElementsLocked } from "../../core/geometry/lock";
import { isConvertibleToPath } from "../../core/geometry/path-convert";
import { reorderZIndex } from "../../core/interactions/alignment";
import { canCreateComponentHere } from "../../core/interactions/component-inventory";
import { findCodeModule } from "../../core/interactions/code-loader";
import { findNodeById } from "../../core/interactions/component-swap";
import { overrideDerivedNodes } from "../../core/interactions/instance-overrides";
import { hasStoredSelection, isStoredNode } from "../../core/interactions/instance-resolve";
import { editorCommandEnabled, runEditorCommand } from "../commands/editor-commands";
import { beginImageCrop } from "../hooks/image-crop-edit";
import { t } from "../../i18n";
import type { ContextMenuEntry } from "./ContextMenu";

interface ContextMenuState {
  x: number;
  y: number;
  targetId?: string;
  customEntries?: ContextMenuEntry[];
}

interface UseContextMenuOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  selectedIds: Set<string>;
  onSelectIds?: (ids: Set<string>) => void;
  onRenamePage?: (pageId: string) => void;
  onDuplicatePage?: (pageId: string) => void;
  onDeletePage?: (pageId: string) => void;
  onHint?: (message: string) => void;
}

export function useContextMenu(options: UseContextMenuOptions) {
  const {
    docRef,
    commitSnapshot,
    selectedIds,
    onSelectIds,
    onRenamePage,
    onDuplicatePage,
    onDeletePage,
    onHint
  } = options;

  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const close = useCallback(() => setMenu(null), []);

  const openCanvasContextMenu = useCallback(
    (e: any) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) {
        return;
      }
      e.preventDefault();
      const codeEmbedId =
        target?.closest?.("[data-code-embed-id]")?.getAttribute("data-code-embed-id") ?? undefined;
      if (codeEmbedId && !selectedIds.has(codeEmbedId)) {
        onSelectIds?.(new Set([codeEmbedId]));
      }
      setMenu({ x: e.clientX, y: e.clientY, ...(codeEmbedId ? { targetId: codeEmbedId } : {}) });
    },
    [selectedIds, onSelectIds]
  );

  const openLayerContextMenu = useCallback((e: any) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY });
  }, []);

  const openPageContextMenu = useCallback(
    (e: MouseEvent, page: { id: string; name: string }) => {
      e.preventDefault();
      e.stopPropagation();
      const pageEntries: ContextMenuEntry[] = [
        {
          id: "rename-page",
          label: t("pages.rename"),
          onSelect: () => {
            close();
            onRenamePage?.(page.id);
          }
        },
        ...(onDuplicatePage
          ? [
              {
                id: "duplicate-page",
                label: t("pages.duplicate"),
                onSelect: () => {
                  close();
                  onDuplicatePage(page.id);
                }
              }
            ]
          : []),
        ...(onDeletePage
          ? [
              { separator: true as const },
              {
                id: "delete-page",
                label: t("pages.delete"),
                disabled: (docRef.current.pages?.length ?? 1) <= 1,
                title: (docRef.current.pages?.length ?? 1) <= 1 ? t("pages.cannotDeleteOnlyPage") : undefined,
                onSelect: () => {
                  close();
                  onDeletePage(page.id);
                }
              }
            ]
          : [])
      ];

      setMenu({
        x: e.clientX,
        y: e.clientY,
        customEntries: pageEntries
      });
    },
    [docRef, close, onRenamePage, onDuplicatePage, onDeletePage]
  );

  const setSelectionLock = useCallback(
    (locked: boolean) => {
      if (selectedIds.size === 0) return;
      const allLocked = [...selectedIds]
        .map((id) => findNodeById(docRef.current, id))
        .every((el) => el?.locked === true);
      if (allLocked !== locked && runEditorCommand("toggleLockSelection")) {
        return;
      }
      const derived = overrideDerivedNodes(docRef.current, selectedIds, (el) => ({ ...el, locked }));
      const base = derived ? derived.doc : docRef.current;
      commitSnapshot(
        updateActivePageElements(base, setElementsLocked(getActivePage(base).children, selectedIds, locked))
      );
    },
    [docRef, commitSnapshot, selectedIds]
  );

  const reorderSelection = useCallback(
    (action: "front" | "back") => {
      const ids = editableIds(getActivePage(docRef.current).children, selectedIds);
      if (ids.size === 0) return;
      const current = getActivePage(docRef.current).children;
      const next = reorderZIndex(current, ids, action);
      if (next === current) return;
      commitSnapshot(updateActivePageElements(docRef.current, next));
    },
    [docRef, commitSnapshot, selectedIds]
  );

  const toggleMaskOnSelection = useCallback(() => {
    const ids = editableIds(getActivePage(docRef.current).children, selectedIds);
    if (ids.size === 0) return;
    const doc = docRef.current;
    const selected = [...selectedIds]
      .map((id) => findNodeById(doc, id))
      .filter((el): el is DesignElement => Boolean(el));
    if (selected.length === 0) return;
    const nextIsMask = !(selected[0].isMask ?? false);
    const target = new Set(ids);
    const updatedElements = mapElements(getActivePage(doc).children, (el) =>
      target.has(el.id) ? { ...el, isMask: nextIsMask } : el
    );
    commitSnapshot(updateActivePageElements(doc, updatedElements));
  }, [docRef, commitSnapshot, selectedIds]);

  const entries = useMemo<ContextMenuEntry[]>(() => {
    if (!menu) return [];
    if (menu.customEntries) return menu.customEntries;

    const registered = (id: string, hint: string): ContextMenuEntry => ({
      id,
      label: t(`contextMenu.${id}`),
      hint,
      disabled: !editorCommandEnabled(id),
      onSelect: () => runEditorCommand(id)
    });

    const doc = docRef.current;
    const effectiveIds = menu.targetId && !selectedIds.has(menu.targetId) ? new Set([menu.targetId]) : selectedIds;
    const selected = [...effectiveIds]
      .map((id) => findNodeById(doc, id))
      .filter((el): el is DesignElement => Boolean(el));
    const hasSelection = selected.length > 0;
    const single = selected.length === 1 ? selected[0] : null;
    const hasStored = hasStoredSelection(doc, effectiveIds);

    if (!hasSelection) {
      return [registered("paste", "⌘V"), { separator: true }, registered("pasteStyle", "⌥⌘V")];
    }
    const allLocked = hasSelection && selected.every((el) => el.locked === true);

    const cropPaintIndex = single
      ? (single.fills ?? []).reduce((top, f, i) => (f.type === "image" ? i : top), -1)
      : -1;

    const list: ContextMenuEntry[] = [
      registered("cut", "⌘X"),
      registered("copy", "⌘C"),
      registered("paste", "⌘V"),
      registered("duplicate", "⌘D"),
      registered("copyAsPng", "⇧⌘C"),
      { separator: true },
      registered("copyStyle", "⌥⌘C"),
      registered("pasteStyle", "⌥⌘V"),
      { separator: true },
      {
        id: "group",
        label: t("contextMenu.group"),
        hint: "⌘G",
        disabled: !hasStored || !editorCommandEnabled("group"),
        onSelect: () => {
          close();
          runEditorCommand("group");
        }
      },
      {
        id: "ungroup",
        label: t("contextMenu.ungroup"),
        hint: "⇧⌘G",
        disabled: !single || !hasStored || !isContainer(single) || !editorCommandEnabled("ungroup"),
        onSelect: () => {
          close();
          runEditorCommand("ungroup");
        }
      },
      {
        id: "createSection",
        label: t("contextMenu.createSection"),
        disabled: !hasStored || !editorCommandEnabled("groupAsSection"),
        onSelect: () => {
          close();
          runEditorCommand("groupAsSection");
        }
      },
      ...(selected.length > 1 ? [registered("wrapFlex", ""), registered("wrapGrid", "")] : []),
      ...(selected.some((el) => el.type === "path" || isConvertibleToPath(el))
        ? [
            {
              id: "flatten",
              label: t("contextMenu.flatten"),
              hint: "⌘E",
              disabled: !editorCommandEnabled("flatten"),
              onSelect: () => {
                close();
                runEditorCommand("flatten");
              }
            }
          ]
        : []),
      ...(single?.type === "text" && !single.onPath ? [registered("outlineText", "⇧⌘O")] : []),
      ...(single?.type === "code"
        ? [
            {
              id: "convertCodeToEditable",
              label: t("contextMenu.convertCodeToEditable"),
              disabled: !findCodeModule(doc, single.codeId)?.source.trim(),
              onSelect: () => {
                close();
                runEditorCommand("convertCodeToEditable", single.id);
              }
            }
          ]
        : []),
      ...(cropPaintIndex >= 0 && single
        ? [
            {
              id: "cropImage",
              label: t("contextMenu.cropImage"),
              disabled: single.locked === true || !isStoredNode(doc, single.id),
              onSelect: () => {
                close();
                void beginImageCrop({
                  docRef,
                  commitSnapshot,
                  target: { elId: single.id, paintIndex: cropPaintIndex },
                  hint: onHint
                });
              }
            }
          ]
        : []),
      {
        id: "bringToFront",
        label: t("contextMenu.bringToFront"),
        hint: "]",
        disabled: !hasStored,
        onSelect: () => reorderSelection("front")
      },
      {
        id: "sendToBack",
        label: t("contextMenu.sendToBack"),
        hint: "[",
        disabled: !hasStored,
        onSelect: () => reorderSelection("back")
      }
    ];

    if (single) {
      list.push({ separator: true });
      list.push({
        id: "toggleMask",
        label: t(single.isMask ? "mask.remove" : "mask.use"),
        title: !hasStored ? t("contextMenu.maskLockedHint") : undefined,
        disabled: !hasStored,
        onSelect: () => {
          close();
          toggleMaskOnSelection();
        }
      });
    }

    if (single && single.type === "frame") {
      const isCurrentThumb = doc.thumbnailNodeId === single.id || (single as any).isThumbnail === true;
      list.push({
        id: "toggleThumbnail",
        label: t(isCurrentThumb ? "contextMenu.restoreDefaultThumbnail" : "contextMenu.setAsThumbnail"),
        disabled: !hasStored,
        onSelect: () => {
          close();
          const currentDoc = docRef.current;
          if (isCurrentThumb) {
            const nextDoc = { ...currentDoc };
            delete nextDoc.thumbnailNodeId;
            commitSnapshot(nextDoc);
          } else {
            commitSnapshot({
              ...currentDoc,
              thumbnailNodeId: single.id
            });
          }
        }
      });
    }


    if (single && canCreateComponentHere(getActivePage(doc).children, single)) {
      list.push(registered("createComponent", "⌥⌘K"));
    }
    if (selected.length > 1 && editorCommandEnabled("createComponents")) {
      list.push(registered("createComponents", ""));
    }
    if (editorCommandEnabled("combineAsVariants")) {
      list.push(registered("combineAsVariants", ""));
    }
    if (single?.type === "path") {
      list.push({
        id: "editPath",
        label: t("contextMenu.editPath"),
        hint: "⏎",
        disabled: !editorCommandEnabled("editPath"),
        onSelect: () => {
          close();
          runEditorCommand("editPath");
        }
      });
    }
    if (single?.type === "component") {
      list.push(registered("createInstance", ""));
      list.push(registered("addVariant", ""));
    }
    if (single?.type === "instance") {
      list.push(registered("resetInstanceChanges", ""));
      list.push(registered("goToMainComponent", ""));
      list.push(registered("detachInstance", "⌥⌘B"));
    }
    if (single && editorCommandEnabled("resetNodeOverrides")) {
      list.push(registered("resetNodeOverrides", ""));
    }
    if (single?.type !== "instance" && single && editorCommandEnabled("goToMainComponent")) {
      list.push(registered("goToMainComponent", ""));
    }
    if (single) list.push({ separator: true });
    list.push({
      id: "lock",
      label: t(allLocked ? "contextMenu.unlock" : "contextMenu.lock"),
      hint: "⇧⌘L",
      disabled: !hasSelection,
      onSelect: () => setSelectionLock(!allLocked)
    });
    list.push(registered("delete", "⌫"));
    return list;
  }, [menu, docRef, commitSnapshot, selectedIds, reorderSelection, setSelectionLock, onHint]);

  return {
    contextMenu: menu,
    contextMenuEntries: entries,
    closeContextMenu: close,
    openCanvasContextMenu,
    openLayerContextMenu,
    openPageContextMenu
  };
}
