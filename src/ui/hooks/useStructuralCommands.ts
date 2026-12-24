import { useCallback, useMemo, useRef } from "preact/hooks";
import { DesignDocument, DesignElement, FrameElement, TextElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { createId } from "../../core/id";
import { elementAABB } from "../../core/geometry/element-bounds";
import { newSectionFill } from "../../core/geometry/ink-on";
import { editableIds, setElementsLocked } from "../../core/geometry/lock";
import {
  findElementById,
  dissolveFrame,
  flattenElements,
  isContainer,
  mapElements,
  reparentSelectionIntoFrame,
  isSectionElement
} from "../../core/geometry/tree-ops";
import { flattenElement } from "../../core/geometry/path-ops";
import { collectTopMostSelected } from "../../core/interactions/clipboard";
import { dissolveComponentSet } from "../../core/interactions/component-set-tree";
import { buildWrapFrame } from "../../core/interactions/wrap";
import { alignElements, AlignmentType } from "../../core/interactions/alignment";
import { performBooleanOperation, BooleanOp } from "../../core/geometry/boolean-ops";
import { overrideDerivedNodes } from "../../core/interactions/instance-overrides";
import { hasStoredSelection, isStoredNode } from "../../core/interactions/instance-resolve";
import { relayoutDocumentTree } from "../../core/compile";
import { useEditorCommandSpecs } from "../commands/editor-commands";
import { outlineText as buildTextOutline } from "../canvas/outline-text";
import {
  isShaderPreviewPlaying,
  setShaderPreviewPlaying,
  toggleShaderPreviewPlaying
} from "../../core/engine/canvas2d-shader";
import { resolveElementShaderState } from "../canvas/ShaderPlayBadge";
import { hasLocalFonts, supportsLocalFonts } from "../../core/fonts/local-font-access";
import type { OutlineFontFailure } from "../canvas/outline-font-source";
import { t } from "../../i18n";

const OUTLINE_FAILURE_KEY: Record<OutlineFontFailure, string> = {
  "no-api": "contextMenu.outlineTextNoAccess",
  denied: "contextMenu.outlineTextNoAccess",
  empty: "contextMenu.outlineTextNoFonts",
  "no-face": "contextMenu.outlineTextNoFont",
  unreadable: "contextMenu.outlineTextUnreadable"
};

function outlineFailureMessage(
  failure: { failure: OutlineFontFailure; detail: string } | null
): string {
  if (!failure) return t("contextMenu.outlineTextUnavailable");
  return `${t(OUTLINE_FAILURE_KEY[failure.failure])}: ${failure.detail}`;
}

export interface UseStructuralCommandsOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  selectedElements: DesignElement[];
  realSelected: DesignElement[];
  showHint: (msg: string) => void;
  startPathEdit: (el: DesignElement) => void;
}

export function useStructuralCommands({
  docRef,
  commitSnapshot,
  selectedIds,
  setSelectedIds,
  selectedElements,
  realSelected,
  showHint,
  startPathEdit
}: UseStructuralCommandsOptions) {
  const live = useRef({ selectedIds, selectedElements, realSelected });
  live.current = { selectedIds, selectedElements, realSelected };

  const editableSelection = useCallback(
    () => editableIds(getActivePage(docRef.current).children, live.current.selectedIds),
    [docRef]
  );

  const refuseLocked = useCallback((): boolean => {
    const { selectedIds: ids } = live.current;
    if (editableSelection().size > 0) return false;
    if (ids.size > 0) showHint(t("component.derivedChildLocked"));
    return true;
  }, [editableSelection, showHint]);

  const replaceSelectionWithFrame = useCallback(
    (frame: FrameElement, wrapped: DesignElement[]) => {
      const cur = getActivePage(docRef.current);
      const nextElements = reparentSelectionIntoFrame(cur.children, wrapped, frame);
      commitSnapshot(updateActivePageElements(docRef.current, relayoutDocumentTree(nextElements)));
      setSelectedIds(new Set([frame.id]));
    },
    [commitSnapshot, docRef, setSelectedIds]
  );

  const groupableElements = useCallback(
    () =>
      live.current.selectedElements.filter(
        (el) => !el.locked && isStoredNode(docRef.current, el.id)
      ),
    [docRef]
  );

  const group = useCallback(
    (asFrame: boolean) => {
      const groupable = groupableElements();
      if (groupable.length === 0) return;
      const minX = Math.min(...groupable.map((e) => elementAABB(e).x));
      const minY = Math.min(...groupable.map((e) => elementAABB(e).y));
      const maxX = Math.max(...groupable.map((e) => elementAABB(e).x + elementAABB(e).width));
      const maxY = Math.max(...groupable.map((e) => elementAABB(e).y + elementAABB(e).height));

      const newFrame: FrameElement = {
        id: createId("frame"),
        type: "frame",
        name: "Frame",
        x: minX,
        y: minY,
        width: Math.max(10, maxX - minX),
        height: Math.max(10, maxY - minY),
        children: [...groupable],
        fills: asFrame ? [{ type: "solid", color: "#FFFFFF" }] : [],
        ...(asFrame ? { overflow: "hidden" as const } : {})
      };

      replaceSelectionWithFrame(newFrame, groupable);
    },
    [groupableElements, replaceSelectionWithFrame]
  );

  const sectionTargets = useCallback(() => {
    const elements = getActivePage(docRef.current).children;
    const ids = live.current.selectedIds;
    if (ids.size === 0) return [];
    const contains = (el: DesignElement): boolean =>
      ids.has(el.id) || (isContainer(el) && (el.children || []).some(contains));
    return elements.filter((el) => !el.locked && !isSectionElement(el) && contains(el));
  }, [docRef]);

  const groupAsSection = useCallback(() => {
    const wrapped = sectionTargets();
    if (wrapped.length === 0) return;
    const minX = Math.min(...wrapped.map((e) => elementAABB(e).x));
    const minY = Math.min(...wrapped.map((e) => elementAABB(e).y));
    const maxX = Math.max(...wrapped.map((e) => elementAABB(e).x + elementAABB(e).width));
    const maxY = Math.max(...wrapped.map((e) => elementAABB(e).y + elementAABB(e).height));

    const section: FrameElement = {
      id: createId("frame"),
      type: "frame",
      section: true,
      name: "Section",
      x: minX,
      y: minY,
      width: Math.max(10, maxX - minX),
      height: Math.max(10, maxY - minY),
      children: [...wrapped],
      fills: [{ type: "solid", color: newSectionFill(docRef.current) }],
      borderRadius: 12
    };

    replaceSelectionWithFrame(section, wrapped);
  }, [replaceSelectionWithFrame, sectionTargets]);

  const ungroup = useCallback(() => {
    const selection = live.current.selectedElements;
    if (selection.length !== 1) return;
    const target = selection[0];
    if (!isContainer(target)) return;
    if (!isStoredNode(docRef.current, target.id)) return;
    if (target.type === "componentSet") {
      const dissolved = dissolveComponentSet(docRef.current, target.id);
      if (!dissolved) return;
      commitSnapshot(updateActivePageElements(dissolved, relayoutDocumentTree(getActivePage(dissolved).children)));
      setSelectedIds(new Set((target.children || []).map((c) => c.id)));
      return;
    }
    const { elements: dissolvedElements, releasedIds } = dissolveFrame(
      getActivePage(docRef.current).children,
      target.id
    );
    commitSnapshot(updateActivePageElements(docRef.current, relayoutDocumentTree(dissolvedElements)));
    setSelectedIds(new Set(releasedIds));
  }, [commitSnapshot, docRef, setSelectedIds]);

  const wrapTargets = useCallback(() => {
    const elements = getActivePage(docRef.current).children;
    return collectTopMostSelected(elements, editableIds(elements, live.current.selectedIds));
  }, [docRef]);

  const wrap = useCallback(
    (mode: "flex" | "grid") => {
      const top = wrapTargets();
      if (top.length < 2) return;
      const frame = buildWrapFrame(top, { mode, name: mode === "grid" ? "Grid" : "Stack" });
      if (!frame) return;
      replaceSelectionWithFrame(frame, top);
    },
    [replaceSelectionWithFrame, wrapTargets]
  );

  const flatten = useCallback(() => {
    if (refuseLocked()) return;
    const cur = getActivePage(docRef.current);
    const ids = editableIds(cur.children, live.current.selectedIds);
    commitSnapshot(
      updateActivePageElements(
        docRef.current,
        relayoutDocumentTree(mapElements(cur.children, (el) => (ids.has(el.id) ? flattenElement(el) : el)))
      )
    );
  }, [commitSnapshot, docRef, refuseLocked]);

  const outlineText = useCallback(() => {
    if (refuseLocked()) return;
    const cur = getActivePage(docRef.current);
    const ids = editableIds(cur.children, live.current.selectedIds);
    const targets = live.current.selectedElements.filter(
      (el): el is TextElement => el.type === "text" && ids.has(el.id) && !el.onPath?.pathId
    );
    if (targets.length === 0) return;
    if (!hasLocalFonts()) showHint(t("contextMenu.outlineTextReading"));

    void (async () => {
      const replacements = new Map<string, FrameElement>();
      let failure: { failure: OutlineFontFailure; detail: string } | null = null;
      for (const el of targets) {
        const result = await buildTextOutline(el);
        if (result.ok) replacements.set(el.id, result.node);
        else if (!failure) failure = { failure: result.failure, detail: result.detail };
      }
      if (replacements.size === 0) {
        const message = outlineFailureMessage(failure);
        console.warn("[outlineText]", message, failure);
        showHint(message);
        return;
      }
      const page = getActivePage(docRef.current);
      commitSnapshot(
        updateActivePageElements(
          docRef.current,
          mapElements(page.children, (el) => replacements.get(el.id) ?? el)
        )
      );
      setSelectedIds(new Set([...replacements.values()].map((node) => node.id)));
    })();
  }, [commitSnapshot, docRef, refuseLocked, setSelectedIds, showHint]);

  const toggleLock = useCallback(() => {
    const { selectedIds: ids, selectedElements } = live.current;
    if (ids.size === 0) return;
    const locked = !selectedElements.every((el) => el.locked === true);
    const derived = overrideDerivedNodes(docRef.current, ids, (el) => ({ ...el, locked }));
    const base = derived ? derived.doc : docRef.current;
    commitSnapshot(
      updateActivePageElements(base, setElementsLocked(getActivePage(base).children, ids, locked))
    );
  }, [commitSnapshot, docRef]);

  const toggleVisibility = useCallback(() => {
    const ids = live.current.selectedIds;
    if (ids.size === 0) return;

    const cur = getActivePage(docRef.current);
    const selectedEls = flattenElements(cur.children).filter((el) => ids.has(el.id));
    if (selectedEls.length === 0) return;
    const nextVis = !selectedEls.some((el) => el.visible !== false);

    const derived = overrideDerivedNodes(docRef.current, ids, (el) => ({ ...el, visible: nextVis }));
    const baseDoc = derived ? derived.doc : docRef.current;
    const nextElements = mapElements(
      getActivePage(baseDoc).children,
      (el) => (ids.has(el.id) ? { ...el, visible: nextVis } : el)
    );
    commitSnapshot(updateActivePageElements(baseDoc, relayoutDocumentTree(nextElements)));
  }, [commitSnapshot, docRef]);

  const editPath = useCallback(() => {
    const primary = live.current.realSelected[0];
    if (primary) startPathEdit(primary);
  }, [startPathEdit]);

  const align = useCallback(
    (type: AlignmentType) => {
      const cur = getActivePage(docRef.current);
      const all = cur.children;
      const editable = editableIds(all, live.current.selectedIds);
      const selected = flattenElements(all).filter((el) => editable.has(el.id));
      if (selected.length === 0) {
        refuseLocked();
        return;
      }
      const aligned = alignElements(selected, type, {
        allElements: all,
        canvasWidth: cur.canvas?.width,
        canvasHeight: cur.canvas?.height
      });
      const alignedById = new Map(aligned.map((el) => [el.id, el]));
      commitSnapshot(
        updateActivePageElements(docRef.current, mapElements(all, (el) => alignedById.get(el.id) ?? el))
      );
    },
    [commitSnapshot, docRef, refuseLocked]
  );

  const boolean = useCallback(
    (op: BooleanOp) => {
      if (refuseLocked()) return;
      const editable = editableSelection();
      if (editable.size === 1) {
        const singleId = editable.values().next().value;
        const cur = getActivePage(docRef.current);
        const target = singleId ? findElementById(cur.children, singleId) : null;
        if (target?.type === "boolean") {
          const nextElements = mapElements(cur.children, (el) =>
            el.id === singleId && el.type === "boolean" ? { ...el, booleanOp: op } : el
          );
          commitSnapshot(updateActivePageElements(docRef.current, relayoutDocumentTree(nextElements)));
          return;
        }
      }
      const { doc: newDoc, newElementId } = performBooleanOperation(
        docRef.current,
        editable,
        op
      );
      if (newElementId) {
        commitSnapshot(newDoc);
        setSelectedIds(new Set([newElementId]));
      }
    },
    [commitSnapshot, docRef, editableSelection, refuseLocked, setSelectedIds]
  );

  useEditorCommandSpecs(() => {
    return [
      ["group", {
        run: () => group(false),
        enabled: () => groupableElements().length > 0
      }],
      ["groupAsFrame", {
        run: () => group(true),
        enabled: () => groupableElements().length > 0
      }],
      ["groupAsSection", {
        run: groupAsSection,
        enabled: () => sectionTargets().length > 0
      }],
      ["ungroup", {
        run: ungroup,
        enabled: () => {
          const sel = live.current.selectedElements;
          return sel.length === 1 && isContainer(sel[0]) && isStoredNode(docRef.current, sel[0].id);
        }
      }],
      ["wrapFlex", { run: () => wrap("flex"), enabled: () => wrapTargets().length > 1 }],
      ["wrapGrid", { run: () => wrap("grid"), enabled: () => wrapTargets().length > 1 }],
      ["flatten", {
        run: flatten,
        enabled: () =>
          hasStoredSelection(docRef.current, live.current.selectedIds) && editableSelection().size > 0
      }],
      ["outlineText", {
        run: outlineText,
        enabled: () =>
          supportsLocalFonts() &&
          live.current.selectedElements.some(
            (el) =>
              el.type === "text" &&
              !(el as TextElement).onPath?.pathId &&
              isStoredNode(docRef.current, el.id)
          )
      }],
      ["toggleLockSelection", {
        run: toggleLock,
        enabled: () => live.current.selectedIds.size > 0
      }],
      ["editPath", { run: editPath, enabled: () => live.current.realSelected.length > 0 }],
      ["toggleShaderPreview", {
        run: (elId?: string) => {
          const doc = docRef.current;
          const target =
            (elId ? findElementById(getActivePage(doc).children, elId) : undefined) ??
            live.current.selectedElements[0];
          if (!target) {
            toggleShaderPreviewPlaying();
            return;
          }
          const state = resolveElementShaderState(doc, target);
          if (isShaderPreviewPlaying() && state.hasSpeed) {
            setShaderPreviewPlaying(false);
            return;
          }
          if (!state.hasSpeed && !target.locked) {
            const hasShaderFill = target.fills?.some((f) => f && f.enabled !== false && f.type === "shader");
            const hasShaderStroke = target.strokes?.some((s) => s && s.enabled !== false && s.paint?.type === "shader");
            if (hasShaderFill || hasShaderStroke) {
              const nextElements = mapElements(getActivePage(doc).children, (item) => {
                if (item.id !== target.id) return item;
                return {
                  ...item,
                  ...(hasShaderFill
                    ? {
                        fills: (item.fills ?? []).map((f) =>
                          f && f.enabled !== false && f.type === "shader" && (f.speed ?? 0) <= 0
                            ? { ...f, speed: 1 }
                            : f
                        )
                      }
                    : {}),
                  ...(hasShaderStroke
                    ? {
                        strokes: (item.strokes ?? []).map((s) =>
                          s && s.enabled !== false && s.paint?.type === "shader" && (s.paint.speed ?? 0) <= 0
                            ? { ...s, paint: { ...s.paint, speed: 1 } }
                            : s
                        )
                      }
                    : {})
                };
              });
              commitSnapshot(updateActivePageElements(doc, nextElements));
            }
          }
          setShaderPreviewPlaying(true);
        }
      }]
    ];
  });

  return useMemo(
    () => ({ group, groupAsFrame: () => group(true), groupAsSection, ungroup, wrap, flatten, toggleLock, toggleVisibility, editPath, align, boolean }),
    [group, groupAsSection, ungroup, wrap, flatten, toggleLock, toggleVisibility, editPath, align, boolean]
  );
}
