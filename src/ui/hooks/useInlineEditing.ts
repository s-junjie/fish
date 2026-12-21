import { useCallback, useRef, useState } from "preact/hooks";
import { DesignDocument, TextElement, TextSpan } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { EditorStore } from "../../core/store/editor-store";
import { mapElements, findElementById } from "../../core/geometry/tree-ops";
import { useVectorEditSession } from "./useVectorEditSession";
import type { ToolType } from "../../core/tools";
import { relayoutDocumentTree } from "../../core/compile";
import { commitInstanceOverrides, resolveInstanceSelection } from "../../core/interactions/instance-resolve";
import type { InstanceSelection } from "../../core/interactions/instance-resolve";
import { normalizeTextSpans } from "../../core/dsl/normalize/text-sizing";
import { reconcileSpansOnTextChange } from "../../core/interactions/text-spans";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { resolveTextSizing } from "../../core/layout/text-sizing";
import { isTextInAutoLayout, resolveTextEditBox } from "../../core/layout/text-edit-box";
import { resolveAxis } from "../../core/geometry/resolve-axis";
import { textFontStatus, isWebFontReady, prepareWebFamily } from "../../core/fonts/font-status";
import { openMissingFonts } from "../missing-fonts";

function textBoxCouldMove(el: TextElement, updated: TextElement): boolean {
  if (el.onPath?.pathId) return true;
  if (resolveAxis(el, null, "width") === "fill") return true;
  if (resolveAxis(el, null, "height") === "fill") return true;
  const before = resolveTextSizing(el, null);
  const after = resolveTextSizing(updated, null);
  return before.width !== after.width || before.height !== after.height;
}

function withReconciledSpans(el: TextElement, value: string, edit?: TextEditRange): TextElement {
  const spans = reconcileSpansOnTextChange(el.spans, el.content || "", value, edit);
  const updated: TextElement = { ...el, content: value };
  if (spans && spans.length > 0) updated.spans = spans;
  else delete updated.spans;
  return updated;
}

export interface InlineEditingDeps {
  store: EditorStore;
  docRef: { current: DesignDocument };
  setDoc: (updater: DesignDocument | ((prev: DesignDocument) => DesignDocument)) => void;
  commitSnapshot: (doc: DesignDocument) => void;
  startDragGesture: () => void;
  endDragGesture: () => void;
  setSelectedIds: (ids: Set<string> | ((prev: Set<string>) => Set<string>)) => void;
  selectedIds: Set<string>;
  setActiveTool?: (tool: ToolType) => void;
}

export interface ActiveTextRange {
  elementId: string;
  start: number;
  end: number;
}

export function useInlineEditing(deps: InlineEditingDeps) {
  const {
    store,
    docRef,
    setDoc,
    commitSnapshot,
    startDragGesture,
    endDragGesture,
    setSelectedIds,
    selectedIds,
    setActiveTool
  } = deps;

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [, setRenameDraft] = useState<string>("");
  const renameInputRef = useRef<HTMLInputElement>(null);

  const startRenaming = (id: string, name: string) => {
    setRenamingId(id);
    setRenameDraft(name);
    requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  };

  const handleLayerStartRename = useCallback((id: string) => {
    setRenamingId(id);
  }, []);

  const [editingCanvasTextId, setEditingCanvasTextId] = useState<string | null>(null);
  const [canvasTextDraft, setCanvasTextDraft] = useState<string>("");
  const [storedTextSelection, setStoredTextSelection] = useState<ActiveTextRange | null>(null);
  const activeTextSelection =
    storedTextSelection && selectedIds.size === 1 && selectedIds.has(storedTextSelection.elementId)
      ? storedTextSelection
      : null;
  const setActiveTextSelection = (next: ActiveTextRange | null) => setStoredTextSelection(next);

  const canvasTextInputRef = useRef<HTMLTextAreaElement>(null);
  const isTextEditCancelledRef = useRef(false);

  const draftRef = useRef<string>("");
  const draftUndoRef = useRef<{ value: string; spans: TextSpan[] | undefined; at: number; typed: boolean }[]>([]);
  const draftRedoRef = useRef<{ value: string; spans: TextSpan[] | undefined }[]>([]);

  const currentDraftSpans = (): TextSpan[] | undefined => {
    if (!editingCanvasTextId) return undefined;
    const virtual = virtualTextTarget(editingCanvasTextId);
    const el = virtual
      ? (virtual.node as TextElement)
      : findElementById(getActivePage(docRef.current).children, editingCanvasTextId);
    const spans = el ? (el as TextElement).spans : undefined;
    if (!spans || spans.length === 0) return undefined;
    return spans.map((s) => ({
      ...s,
      style: s.style
        ? {
            ...s.style,
            ...(s.style.textDecoration ? { textDecoration: [...s.style.textDecoration] } : {})
          }
        : undefined
    }));
  };

  const recordDraftStep = (prev: string, next: string) => {
    if (next === prev) return;
    const now = Date.now();
    const stack = draftUndoRef.current;
    const top = stack[stack.length - 1];
    const typed =
      next.length === prev.length + 1 &&
      next.split("\n").length === prev.split("\n").length;
    if (typed && top?.typed && now - top.at < 800) {
      top.at = now;
    } else {
      stack.push({ value: prev, spans: currentDraftSpans(), at: now, typed });
      if (stack.length > 200) stack.shift();
    }
    draftRedoRef.current.length = 0;
  };

  const releaseEditorSelection = (id: string) => {
    setSelectedIds((prev) => (prev.size === 1 && prev.has(id) ? new Set<string>() : prev));
  };

  const beginCanvasTextEdit = (el: TextElement) => {
    isTextEditCancelledRef.current = false;
    setEditingCanvasTextId(el.id);
    setSelectedIds(new Set([el.id]));
    setCanvasTextDraft(el.content || el.name || "");
    draftRef.current = el.content || el.name || "";
    draftUndoRef.current = [];
    draftRedoRef.current = [];
    setActiveTextSelection(null);
    startDragGesture();
    requestAnimationFrame(() => {
      const node = canvasTextInputRef.current;
      if (node) {
        node.focus();
        if (node instanceof HTMLTextAreaElement) {
          node.select();
        } else {
          try {
            const range = document.createRange();
            range.selectNodeContents(node);
            const sel = window.getSelection();
            sel?.removeAllRanges();
            sel?.addRange(range);
          } catch {}
        }
      }
    });
  };

  const startCanvasTextEdit = (el: TextElement) => {
    const problem = textFontStatus(el);
    if (problem?.status === "missing") {
      setSelectedIds(new Set([el.id]));
      openMissingFonts({
        elementId: el.id,
        name: el.name || el.content || "",
        family: problem.family
      });
      return;
    }
    if (problem?.status === "remote" && !isWebFontReady(problem.family)) {
      setSelectedIds(new Set([el.id]));
      void Promise.race([
        prepareWebFamily(problem.family),
        new Promise((resolve) => setTimeout(resolve, 1500))
      ]).then(() => {
        if (findElementById(getActivePage(docRef.current).children, el.id)) beginCanvasTextEdit(el);
      });
      return;
    }
    beginCanvasTextEdit(el);
  };

  const clearEditorDomSelection = () => {
    const node = canvasTextInputRef.current;
    if (!node) return;
    const sel = window.getSelection();
    if (sel?.rangeCount && node.contains(sel.getRangeAt(0).startContainer)) {
      sel.removeAllRanges();
    }
  };

  const virtualTargetCache = useRef<{ doc: DesignDocument; id: string; sel: InstanceSelection | null } | null>(null);

  const virtualTextTarget = (id: string): InstanceSelection | null => {
    const cache = virtualTargetCache.current;
    if (cache && cache.doc === docRef.current && cache.id === id) return cache.sel;
    const target = findElementById(getActivePage(docRef.current).children, id)
      ? null
      : (() => {
          const sel = resolveInstanceSelection(docRef.current, id);
          return sel && sel.overridable ? sel : null;
        })();
    virtualTargetCache.current = { doc: docRef.current, id, sel: target };
    return target;
  };

  const reportCanvasTextSelection = useCallback(
    (range: { start: number; end: number } | null) => {
      const id = editingCanvasTextId;
      if (!id || !range) {
        setActiveTextSelection(null);
        return;
      }
      setActiveTextSelection({ elementId: id, start: range.start, end: range.end });
    },
    [editingCanvasTextId]
  );

  const applyInlineTextUpdate = (applyRuns: (el: TextElement) => TextElement) => {
    if (!editingCanvasTextId) return;
    const virtual = virtualTextTarget(editingCanvasTextId);
    if (virtual) {
      const next = commitInstanceOverrides(docRef.current, [virtual], (el) => applyRuns(el as TextElement));
      if (next) setDoc(next);
      return;
    }
    const curActive = getActivePage(docRef.current);
    let boxCouldMove = false;
    const nextElements = mapElements(curActive.children, (el) => {
      if (el.id !== editingCanvasTextId) return el;
      const textEl = el as TextElement;
      const resolved = resolveTextEditBox(
        textEl,
        applyRuns(textEl),
        isTextInAutoLayout(curActive.children, textEl)
      );
      boxCouldMove =
        textBoxCouldMove(textEl, resolved) ||
        resolved.x !== textEl.x ||
        resolved.y !== textEl.y ||
        resolved.width !== textEl.width ||
        resolved.height !== textEl.height;
      return resolved;
    });
    setDoc(updateActivePageElements(docRef.current, boxCouldMove ? relayoutDocumentTree(nextElements) : nextElements));
  };

  const writeCanvasTextDraft = (value: string, edit?: TextEditRange) => {
    setCanvasTextDraft(value);
    applyInlineTextUpdate((el) => withReconciledSpans(el, value, edit));
  };

  const changeCanvasTextDraft = (value: string, edit?: TextEditRange) => {
    if (editingCanvasTextId) recordDraftStep(draftRef.current, value);
    draftRef.current = value;
    writeCanvasTextDraft(value, edit);
  };

  const writeCanvasTextState = (value: string, spans: TextSpan[] | undefined) => {
    setCanvasTextDraft(value);
    applyInlineTextUpdate((el) => {
      const updated: TextElement = { ...el, content: value };
      if (spans && spans.length > 0) updated.spans = spans;
      else delete updated.spans;
      return updated;
    });
  };

  const undoCanvasText = (): string | null => {
    if (!editingCanvasTextId) return null;
    const step = draftUndoRef.current.pop();
    if (!step) {
      cancelCanvasText();
      return draftRef.current;
    }
    draftRedoRef.current.push({ value: draftRef.current, spans: currentDraftSpans() });
    draftRef.current = step.value;
    writeCanvasTextState(step.value, step.spans);
    return step.value;
  };

  const redoCanvasText = (): string | null => {
    if (!editingCanvasTextId) return null;
    const step = draftRedoRef.current.pop();
    if (!step) return draftRef.current;
    draftUndoRef.current.push({
      value: draftRef.current,
      spans: currentDraftSpans(),
      at: Date.now(),
      typed: false
    });
    draftRef.current = step.value;
    writeCanvasTextState(step.value, step.spans);
    return step.value;
  };

  const commitCanvasText = () => {
    if (isTextEditCancelledRef.current) return;
    if (!editingCanvasTextId) return;
    clearEditorDomSelection();
    const val = draftRef.current;
    const virtual = virtualTextTarget(editingCanvasTextId);
    if (virtual) {
      const next = commitInstanceOverrides(docRef.current, [virtual], (el) =>
        withReconciledSpans(el as TextElement, val)
      );
      if (next) {
        setDoc(next);
      }
      setEditingCanvasTextId(null);
      endDragGesture();
      return;
    }
    const curActive = getActivePage(docRef.current);
    const parsed = normalizeTextSpans(undefined, val);
    const nextElements = relayoutDocumentTree(
      mapElements(curActive.children, (el) => {
        if (el.id === editingCanvasTextId) {
          const textEl = el as TextElement;
          const isDefaultName =
            textEl.name === (textEl as any).content ||
            textEl.name === "Text" ||
            textEl.name === "Headline" ||
            textEl.name === "Subtext";
          const updatedSpans =
            parsed.spans && parsed.spans.length > 0
              ? parsed.spans
              : textEl.spans && textEl.spans.length > 0
                ? reconcileSpansOnTextChange(textEl.spans, textEl.content || "", parsed.content)
                : undefined;
          const updated: TextElement = {
            ...textEl,
            content: parsed.content,
            name: isDefaultName ? parsed.content.slice(0, 30) || textEl.name : textEl.name
          };
          if (updatedSpans && updatedSpans.length > 0) {
            updated.spans = updatedSpans;
          } else {
            delete updated.spans;
          }
          return resolveTextEditBox(
            textEl,
            updated,
            isTextInAutoLayout(curActive.children, textEl)
          );
        }
        return el;
      })
    );
    setDoc(updateActivePageElements(docRef.current, nextElements));
    setEditingCanvasTextId(null);
    endDragGesture();
  };

  const cancelCanvasText = () => {
    isTextEditCancelledRef.current = true;
    clearEditorDomSelection();
    store.cancelGesture();
    const editedId = editingCanvasTextId;
    setEditingCanvasTextId(null);
    if (editedId) releaseEditorSelection(editedId);
    setActiveTextSelection(null);
  };

  const vectorSession = useVectorEditSession({
    store,
    docRef,
    commitSnapshot,
    selectedIds,
    setSelectedIds,
    setActiveTool
  });

  return {
    renamingId,
    setRenamingId,
    renameInputRef,
    setRenameDraft,
    startRenaming,
    handleLayerStartRename,
    editingCanvasTextId,
    setEditingCanvasTextId,
    canvasTextDraft,
    activeTextSelection,
    reportCanvasTextSelection,
    canvasTextInputRef,
    startCanvasTextEdit,
    changeCanvasTextDraft,
    commitCanvasText,
    cancelCanvasText,
    undoCanvasText,
    redoCanvasText,
    ...vectorSession
  };
}
