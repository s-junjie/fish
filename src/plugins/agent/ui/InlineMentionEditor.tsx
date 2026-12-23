import type { DesignDocument } from "../../../core/dsl/types";
import { useMemo, useRef, useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import type { AgentStrings } from "../i18n";
import { MentionPopover } from "./MentionPopover";
import {
  collectPageLayers,
  createChipElement,
  getCaretMentionMatch,
  getEditorState,
  insertChipAtRange,
  removeChipElement,
  replaceMentionMatchWithChip,
  resolveLayerDisplayLabel,
  pinSyncedChipsInEditor,
  saveCaretRange,
  setCaretAfterNode,
  syncSelectionChipsInEditor,
  type CaretMentionMatch,
  type EditorStateSnapshot,
  type LayerOption
} from "./mention-utils";

export interface InlineMentionEditorHandle {
  insertMention: (id: string) => void;
  pinSynced: () => void;
  syncCurrentSelection: () => void;
  setText: (text: string) => void;
  clear: () => void;
  getSnapshot: () => EditorStateSnapshot & { dismissedIds: string[] };
  focus: () => void;
}

interface InlineMentionEditorProps {
  doc: DesignDocument;
  selectedIds: readonly string[];
  disabled: boolean;
  placeholder: string;
  strings: AgentStrings;
  pickMode: boolean;
  busy: boolean;
  editorRef: { current: InlineMentionEditorHandle | null };
  onStateChange: (snap: EditorStateSnapshot) => void;
  onSubmit: () => void;
  onCancelPick: () => void;
  onStop: () => void;
  onSelectLayer: (id: string) => void;
  onDetachSelection: () => void;
  onPasteImages: (files: File[]) => void;
}

const MAX_MENTION_RESULTS = 30;

export function InlineMentionEditor({
  doc,
  selectedIds,
  disabled,
  placeholder,
  strings,
  pickMode,
  busy,
  editorRef,
  onStateChange,
  onSubmit,
  onCancelPick,
  onStop,
  onSelectLayer,
  onDetachSelection,
  onPasteImages
}: InlineMentionEditorProps) {
  const domRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const dismissedIdsRef = useRef<Set<string>>(new Set());
  const prevSelectedSetRef = useRef<Set<string>>(new Set());
  const prevSyncedIdsRef = useRef<string[]>([]);
  const prevUiSigRef = useRef("");
  const composingRef = useRef(false);

  const [isEmpty, setIsEmpty] = useState(true);
  const [mentionMatch, setMentionMatch] = useState<CaretMentionMatch | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  const selKey = selectedIds.join(",");
  const allLayers = useMemo(() => collectPageLayers(doc), [doc]);

  const filteredOptions = useMemo(() => {
    if (!mentionMatch) return [];
    const q = mentionMatch.query.trim().toLowerCase();
    const list = q
      ? allLayers.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.id.toLowerCase().includes(q) ||
            item.type.toLowerCase().includes(q)
        )
      : allLayers;
    return list.slice(0, MAX_MENTION_RESULTS);
  }, [mentionMatch, allLayers]);

  const emitSnapshot = (el: HTMLElement) => {
    const snap = getEditorState(el);
    const currentSynced = new Set(snap.syncedIds);
    const removedSynced = prevSyncedIdsRef.current.filter((id) => !currentSynced.has(id));
    if (removedSynced.length > 0) {
      for (const id of removedSynced) dismissedIdsRef.current.add(id);
      if (snap.syncedIds.length === 0 && selectedIds.length > 0) {
        onDetachSelection();
      }
    }
    prevSyncedIdsRef.current = snap.syncedIds;
    const sig = `${snap.empty ? 1 : 0}|${snap.hasTypedText ? 1 : 0}|${snap.mentionIds.join(",")}`;
    if (sig !== prevUiSigRef.current) {
      prevUiSigRef.current = sig;
      setIsEmpty(snap.empty);
      onStateChange(snap);
    }
    return snap;
  };

  const refreshMentionMenu = (el: HTMLElement) => {
    if (composingRef.current) return;
    const match = getCaretMentionMatch(el);
    setMentionMatch(match);
    setActiveIdx(0);
  };

  const selectMentionOption = (opt: LayerOption) => {
    const el = domRef.current;
    if (!el || !mentionMatch) return;
    const chip = createChipElement({
      id: opt.id,
      label: opt.label,
      synced: false,
      removeTitle: strings.removeMention
    });
    replaceMentionMatchWithChip(el, mentionMatch, chip);
    savedRangeRef.current = saveCaretRange(el);
    setMentionMatch(null);
    setActiveIdx(0);
    emitSnapshot(el);
  };

  const removeChip = (el: HTMLElement, chip: HTMLElement) => {
    const id = chip.dataset.mentionId;
    const wasSynced = chip.dataset.mentionSynced === "true";
    const prev = chip.previousSibling;
    removeChipElement(el, chip);
    if (wasSynced && id) {
      dismissedIdsRef.current.add(id);
    }
    if (prev) {
      setCaretAfterNode(el, prev);
    } else {
      el.focus();
    }
    savedRangeRef.current = saveCaretRange(el);
    setMentionMatch(null);
    emitSnapshot(el);
  };

  editorRef.current = {
    insertMention: (id: string) => {
      const el = domRef.current;
      if (!el) return;
      const existing = el.querySelector<HTMLElement>(`[data-mention-id="${CSS.escape(id)}"]`);
      if (existing) {
        setCaretAfterNode(el, existing);
        savedRangeRef.current = saveCaretRange(el);
        return;
      }
      const chip = createChipElement({
        id,
        label: resolveLayerDisplayLabel(doc, id),
        synced: false,
        removeTitle: strings.removeMention
      });
      insertChipAtRange(el, chip, savedRangeRef.current, true);
      savedRangeRef.current = saveCaretRange(el);
      setMentionMatch(null);
      emitSnapshot(el);
    },
    pinSynced: () => {
      const el = domRef.current;
      if (!el) return;
      pinSyncedChipsInEditor(el, strings.removeMention);
      prevSyncedIdsRef.current = [];
      emitSnapshot(el);
    },
    syncCurrentSelection: () => {
      const el = domRef.current;
      if (!el) return;
      for (const id of selectedIds) dismissedIdsRef.current.delete(id);
      syncSelectionChipsInEditor(el, {
        selectedIds,
        dismissedIds: dismissedIdsRef.current,
        resolveLabel: (id) => resolveLayerDisplayLabel(doc, id),
        removeTitle: strings.removeMention,
        detachTitle: strings.detachSelection,
        savedRange: savedRangeRef.current
      });
      emitSnapshot(el);
    },
    setText: (text: string) => {
      const el = domRef.current;
      if (!el) return;
      const chips = [...el.querySelectorAll<HTMLElement>("[data-mention-id]")];
      el.innerHTML = "";
      for (const chip of chips) {
        el.appendChild(chip);
        el.appendChild(document.createTextNode(" "));
      }
      const textNode = document.createTextNode(text);
      el.appendChild(textNode);
      setCaretAfterNode(el, textNode);
      savedRangeRef.current = saveCaretRange(el);
      setMentionMatch(null);
      emitSnapshot(el);
      el.focus();
    },
    clear: () => {
      const el = domRef.current;
      if (!el) return;
      el.innerHTML = "";
      prevSyncedIdsRef.current = [];
      dismissedIdsRef.current.clear();
      savedRangeRef.current = null;
      setMentionMatch(null);
      prevUiSigRef.current = "1|0|";
      setIsEmpty(true);
      onStateChange({ empty: true, hasTypedText: false, text: "", mentionIds: [], syncedIds: [] });
    },
    getSnapshot: () => {
      const el = domRef.current;
      const base = el
        ? getEditorState(el)
        : { empty: true, hasTypedText: false, text: "", mentionIds: [], syncedIds: [] };
      return { ...base, dismissedIds: [...dismissedIdsRef.current] };
    },
    focus: () => {
      domRef.current?.focus();
    }
  };

  const syncHost = useRefEffect<HTMLDivElement>(
    (el) => {
      domRef.current = el;
      const prevSet = prevSelectedSetRef.current;
      const nextSet = new Set(selectedIds);
      if (selectedIds.length === 0) {
        dismissedIdsRef.current.clear();
      } else {
        for (const id of selectedIds) {
          if (!prevSet.has(id)) dismissedIdsRef.current.delete(id);
        }
      }
      prevSelectedSetRef.current = nextSet;

      syncSelectionChipsInEditor(el, {
        selectedIds,
        dismissedIds: dismissedIdsRef.current,
        resolveLabel: (id) => resolveLayerDisplayLabel(doc, id),
        removeTitle: strings.removeMention,
        detachTitle: strings.detachSelection,
        savedRange: savedRangeRef.current
      });

      const snap = getEditorState(el);
      prevSyncedIdsRef.current = snap.syncedIds;
      const sig = `${snap.empty ? 1 : 0}|${snap.hasTypedText ? 1 : 0}|${snap.mentionIds.join(",")}`;
      if (sig !== prevUiSigRef.current) {
        prevUiSigRef.current = sig;
        setIsEmpty(snap.empty);
        onStateChange(snap);
      }
    },
    [selKey, doc]
  );

  const handleBackspaceOnChip = (el: HTMLElement): boolean => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!range.collapsed || !el.contains(range.startContainer)) return false;

    if (range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset === 0) {
      const prev = range.startContainer.previousSibling;
      if (prev instanceof HTMLElement && prev.dataset.mentionId) {
        removeChip(el, prev);
        return true;
      }
    }
    if (range.startContainer === el && range.startOffset > 0) {
      const prev = el.childNodes[range.startOffset - 1];
      if (prev instanceof HTMLElement && prev.dataset.mentionId) {
        removeChip(el, prev);
        return true;
      }
    }
    return false;
  };

  return (
    <div className="relative w-full">
      {mentionMatch !== null && (
        <MentionPopover
          options={filteredOptions}
          activeIndex={Math.min(activeIdx, Math.max(0, filteredOptions.length - 1))}
          strings={strings}
          onSelect={selectMentionOption}
          onHoverIndex={setActiveIdx}
        />
      )}

      {isEmpty && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-2 text-ui text-ink-muted truncate select-none"
        >
          {placeholder}
        </div>
      )}

      <div
        ref={syncHost}
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder}
        data-agent-composer-input="true"
        contentEditable={!disabled}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          composingRef.current = false;
          const el = e.currentTarget as HTMLElement;
          savedRangeRef.current = saveCaretRange(el);
          emitSnapshot(el);
          refreshMentionMenu(el);
        }}
        onInput={(e) => {
          const el = e.currentTarget as HTMLElement;
          savedRangeRef.current = saveCaretRange(el);
          emitSnapshot(el);
          refreshMentionMenu(el);
        }}
        onKeyUp={(e) => {
          const el = e.currentTarget as HTMLElement;
          savedRangeRef.current = saveCaretRange(el);
          if (!["ArrowUp", "ArrowDown", "Enter", "Tab", "Escape"].includes(e.key)) {
            refreshMentionMenu(el);
          }
        }}
        onMouseDown={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest("[data-mention-remove]") || target?.closest("[data-mention-focus]")) {
            e.preventDefault();
          }
        }}
        onMouseUp={(e) => {
          const el = e.currentTarget as HTMLElement;
          savedRangeRef.current = saveCaretRange(el);
          refreshMentionMenu(el);
        }}
        onBlur={(e) => {
          const el = e.currentTarget as HTMLElement;
          savedRangeRef.current = saveCaretRange(el);
          setMentionMatch(null);
        }}
        onClick={(e) => {
          const target = e.target as HTMLElement | null;
          const removeBtn = target?.closest("[data-mention-remove]");
          if (removeBtn) {
            const chip = removeBtn.closest<HTMLElement>("[data-mention-id]");
            if (chip && domRef.current) removeChip(domRef.current, chip);
            return;
          }
          const focusBtn = target?.closest("[data-mention-focus]");
          if (focusBtn) {
            const chip = focusBtn.closest<HTMLElement>("[data-mention-id]");
            const id = chip?.dataset.mentionId;
            if (id) onSelectLayer(id);
          }
        }}
        onPaste={(e) => {
          const items = e.clipboardData?.items;
          if (items) {
            const pastedFiles: File[] = [];
            for (const item of items) {
              if (item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file) pastedFiles.push(file);
              }
            }
            if (pastedFiles.length > 0) {
              e.preventDefault();
              onPasteImages(pastedFiles);
              return;
            }
          }
          const plain = e.clipboardData?.getData("text/plain");
          if (typeof plain === "string") {
            e.preventDefault();
            document.execCommand("insertText", false, plain);
          }
        }}
        onKeyDown={(e) => {
          if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
          if (mentionMatch !== null) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIdx((i) => (filteredOptions.length > 0 ? (i + 1) % filteredOptions.length : 0));
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIdx((i) =>
                filteredOptions.length > 0 ? (i - 1 + filteredOptions.length) % filteredOptions.length : 0
              );
              return;
            }
            if ((e.key === "Enter" || e.key === "Tab") && filteredOptions.length > 0) {
              e.preventDefault();
              const chosen = filteredOptions[Math.min(activeIdx, filteredOptions.length - 1)];
              if (chosen) selectMentionOption(chosen);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setMentionMatch(null);
              return;
            }
          }

          if (e.key === "Backspace" && domRef.current && handleBackspaceOnChip(domRef.current)) {
            e.preventDefault();
            return;
          }

          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSubmit();
          } else if (e.key === "Escape") {
            if (pickMode) {
              e.preventDefault();
              onCancelPick();
            } else if (busy) {
              e.preventDefault();
              onStop();
            }
          }
        }}
        className={`w-full min-h-[44px] max-h-[128px] overflow-y-auto px-3 pt-2 pb-1 bg-transparent text-ui text-ink leading-relaxed focus:outline-none whitespace-pre-wrap break-words select-text ${
          disabled ? "opacity-50 pointer-events-none" : ""
        }`}
      />
    </div>
  );
}
