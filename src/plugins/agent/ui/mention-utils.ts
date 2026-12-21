import type { DesignDocument, DesignElement } from "../../../core/dsl/types";
import { findElementById, getActivePage, resolveInstanceSelection } from "../../_host";

export interface LayerOption {
  id: string;
  label: string;
  type: string;
  depth: number;
}

export interface CaretMentionMatch {
  query: string;
  node: Text;
  startOffset: number;
  endOffset: number;
}

export interface EditorStateSnapshot {
  empty: boolean;
  hasTypedText: boolean;
  text: string;
  mentionIds: string[];
  syncedIds: string[];
}

const MAX_SYNCED_INLINE_CHIPS = 6;

export function resolveLayerDisplayLabel(doc: DesignDocument, id: string): string {
  const els = getActivePage(doc).children ?? [];
  const found = findElementById(els, id) ?? resolveInstanceSelection(doc, id)?.node;
  return found?.name || found?.type || id;
}

export function collectPageLayers(doc: DesignDocument): LayerOption[] {
  const out: LayerOption[] = [];
  const walk = (els: readonly DesignElement[], depth: number) => {
    for (const el of els) {
      out.push({
        id: el.id,
        label: el.name || el.type,
        type: el.type,
        depth
      });
      if ("children" in el && Array.isArray(el.children) && el.children.length > 0) {
        walk(el.children, depth + 1);
      }
    }
  };
  walk(getActivePage(doc).children ?? [], 0);
  return out;
}

export function createChipElement(opts: {
  id: string;
  label: string;
  synced: boolean;
  removeTitle: string;
}): HTMLSpanElement {
  const chip = document.createElement("span");
  chip.contentEditable = "false";
  chip.dataset.mentionId = opts.id;
  chip.dataset.mentionLabel = opts.label;
  chip.dataset.mentionSynced = opts.synced ? "true" : "false";
  chip.className =
    "inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-swatch bg-brand-wash text-brand-strong font-mono text-code align-baseline select-none transition-colors";

  const labelBtn = document.createElement("button");
  labelBtn.type = "button";
  labelBtn.tabIndex = -1;
  labelBtn.dataset.mentionFocus = "true";
  labelBtn.className = "cursor-pointer hover:underline max-w-[140px] truncate";
  labelBtn.textContent = `@${opts.label}`;

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.tabIndex = -1;
  removeBtn.dataset.mentionRemove = "true";
  removeBtn.title = opts.removeTitle;
  removeBtn.setAttribute("aria-label", opts.removeTitle);
  removeBtn.className = "text-ink-muted hover:text-ink cursor-pointer leading-none shrink-0";
  removeBtn.textContent = "×";

  chip.appendChild(labelBtn);
  chip.appendChild(removeBtn);
  return chip;
}

function serializeNode(
  node: Node,
  state: { text: string; typed: string; mentionIds: string[]; syncedIds: string[] }
): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = (node.textContent ?? "").replace(/\u00A0/g, " ");
    state.text += raw;
    state.typed += raw;
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  const mentionId = el.dataset.mentionId;
  if (mentionId) {
    state.mentionIds.push(mentionId);
    if (el.dataset.mentionSynced === "true") {
      state.syncedIds.push(mentionId);
    }
    state.text += `@${mentionId}`;
    return;
  }
  if (el.tagName === "BR") {
    state.text += "\n";
    state.typed += "\n";
    return;
  }
  const isBlock = el.tagName === "DIV" || el.tagName === "P";
  if (isBlock && state.text.length > 0 && !state.text.endsWith("\n")) {
    state.text += "\n";
    state.typed += "\n";
  }
  for (const child of el.childNodes) {
    serializeNode(child, state);
  }
}

export function getEditorState(root: HTMLElement): EditorStateSnapshot {
  const state = { text: "", typed: "", mentionIds: [] as string[], syncedIds: [] as string[] };
  for (const child of root.childNodes) {
    serializeNode(child, state);
  }
  const cleanText = state.text.replace(/\n+$/g, "");
  const cleanTyped = state.typed.replace(/\n+$/g, "");
  return {
    empty: state.mentionIds.length === 0 && cleanText.trim().length === 0,
    hasTypedText: cleanTyped.trim().length > 0,
    text: cleanText,
    mentionIds: [...new Set(state.mentionIds)],
    syncedIds: [...new Set(state.syncedIds)]
  };
}

export function saveCaretRange(root: HTMLElement): Range | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  return range.cloneRange();
}

export function setCaretAfterNode(root: HTMLElement, node: Node): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  if (node.nodeType === Node.TEXT_NODE) {
    const len = node.textContent?.length ?? 0;
    range.setStart(node, len);
    range.setEnd(node, len);
  } else {
    range.setStartAfter(node);
    range.setEndAfter(node);
  }
  sel.removeAllRanges();
  sel.addRange(range);
  root.focus();
}

export function getCaretMentionMatch(root: HTMLElement): CaretMentionMatch | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!range.collapsed || !root.contains(range.startContainer)) return null;
  if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;
  const node = range.startContainer as Text;
  const before = (node.textContent ?? "").slice(0, range.startOffset).replace(/\u00A0/g, " ");
  const m = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (!m) return null;
  const atOffset = before.length - m[1].length - 1;
  return {
    query: m[1],
    node,
    startOffset: atOffset,
    endOffset: range.startOffset
  };
}

function insertSpaceIfNeededBefore(parent: Node, refNode: Node | null): void {
  const prev = refNode ? refNode.previousSibling : parent.lastChild;
  if (!prev) return;
  if (prev.nodeType === Node.TEXT_NODE) {
    const txt = (prev.textContent ?? "").replace(/\u00A0/g, " ");
    if (txt.length > 0 && !/\s$/.test(txt)) {
      prev.textContent = `${prev.textContent} `;
    }
    return;
  }
  if (prev.nodeType === Node.ELEMENT_NODE && (prev as HTMLElement).tagName !== "BR") {
    parent.insertBefore(document.createTextNode(" "), refNode);
  }
}

function ensureTrailingSpace(root: HTMLElement, chip: HTMLElement): Text {
  const next = chip.nextSibling;
  if (next && next.nodeType === Node.TEXT_NODE) {
    const txt = (next.textContent ?? "").replace(/\u00A0/g, " ");
    if (!/^\s/.test(txt)) {
      next.textContent = ` ${next.textContent ?? ""}`;
    }
    return next as Text;
  }
  const space = document.createTextNode(" ");
  if (chip.parentNode === root) {
    root.insertBefore(space, chip.nextSibling);
  } else if (chip.parentNode) {
    chip.parentNode.insertBefore(space, chip.nextSibling);
  }
  return space;
}

export function insertChipAtRange(
  root: HTMLElement,
  chip: HTMLSpanElement,
  range: Range | null,
  moveCaret: boolean
): void {
  if (range && root.contains(range.startContainer)) {
    range.deleteContents();
    if (range.startContainer.nodeType === Node.TEXT_NODE) {
      const textNode = range.startContainer as Text;
      const afterText = textNode.splitText(range.startOffset);
      const parent = textNode.parentNode ?? root;
      insertSpaceIfNeededBefore(parent, afterText);
      parent.insertBefore(chip, afterText);
      const afterSpace = ensureTrailingSpace(root, chip);
      if (moveCaret) {
        const sel = window.getSelection();
        if (sel) {
          const r = document.createRange();
          r.setStart(afterSpace, 1);
          r.setEnd(afterSpace, 1);
          sel.removeAllRanges();
          sel.addRange(r);
          root.focus();
        }
      }
      return;
    }
    const container = range.startContainer;
    const refChild = container.childNodes[range.startOffset] ?? null;
    insertSpaceIfNeededBefore(container, refChild);
    container.insertBefore(chip, refChild);
    const space = ensureTrailingSpace(root, chip);
    if (moveCaret) setCaretAfterNode(root, space);
    return;
  }

  insertSpaceIfNeededBefore(root, null);
  root.appendChild(chip);
  const space = ensureTrailingSpace(root, chip);
  if (moveCaret) setCaretAfterNode(root, space);
}

export function replaceMentionMatchWithChip(
  root: HTMLElement,
  match: CaretMentionMatch,
  chip: HTMLSpanElement
): void {
  const full = match.node.textContent ?? "";
  const before = full.slice(0, match.startOffset);
  const after = full.slice(match.endOffset);
  const parent = match.node.parentNode ?? root;

  match.node.textContent = before;
  const afterNode = after.length > 0 ? document.createTextNode(after) : null;
  if (afterNode) parent.insertBefore(afterNode, match.node.nextSibling);
  parent.insertBefore(chip, afterNode ?? match.node.nextSibling);
  const space = ensureTrailingSpace(root, chip);

  const sel = window.getSelection();
  if (sel) {
    const r = document.createRange();
    r.setStart(space, 1);
    r.setEnd(space, 1);
    sel.removeAllRanges();
    sel.addRange(r);
    root.focus();
  }
}

export function removeChipElement(root: HTMLElement, chip: HTMLElement): void {
  const next = chip.nextSibling;
  const prev = chip.previousSibling;
  chip.remove();
  if (next && next.nodeType === Node.TEXT_NODE && next.textContent?.startsWith(" ")) {
    const prevEndsSpace =
      !prev ||
      (prev.nodeType === Node.TEXT_NODE && /(?:^|\s)$/.test((prev.textContent ?? "").replace(/\u00A0/g, " ")));
    if (prevEndsSpace) {
      next.textContent = next.textContent.slice(1);
      if (next.textContent.length === 0) next.parentNode?.removeChild(next);
    }
  }
  if (root.childNodes.length === 1 && root.firstChild?.nodeName === "BR") {
    root.innerHTML = "";
  }
}

export function pinSyncedChipsInEditor(root: HTMLElement, removeTitle: string): void {
  const chips = root.querySelectorAll<HTMLElement>('[data-mention-synced="true"]');
  for (const chip of chips) {
    chip.dataset.mentionSynced = "false";
    const removeBtn = chip.querySelector<HTMLElement>("[data-mention-remove]");
    if (removeBtn) {
      removeBtn.title = removeTitle;
      removeBtn.setAttribute("aria-label", removeTitle);
    }
  }
}

export function syncSelectionChipsInEditor(
  root: HTMLElement,
  opts: {
    selectedIds: readonly string[];
    dismissedIds: ReadonlySet<string>;
    resolveLabel: (id: string) => string;
    removeTitle: string;
    detachTitle: string;
    savedRange: Range | null;
  }
): void {
  const wanted = new Set(opts.selectedIds);
  const existingChips = [...root.querySelectorAll<HTMLElement>("[data-mention-id]")];
  const presentIds = new Set<string>();

  for (const chip of existingChips) {
    const id = chip.dataset.mentionId;
    if (!id) continue;
    if (chip.dataset.mentionSynced === "true" && !wanted.has(id)) {
      removeChipElement(root, chip);
      continue;
    }
    presentIds.add(id);
    const nextLabel = opts.resolveLabel(id);
    if (chip.dataset.mentionLabel !== nextLabel) {
      chip.dataset.mentionLabel = nextLabel;
      const focusBtn = chip.querySelector<HTMLElement>("[data-mention-focus]");
      if (focusBtn) focusBtn.textContent = `@${nextLabel}`;
    }
  }

  const wasFocused = document.activeElement === root;
  let added = 0;
  for (const id of opts.selectedIds) {
    if (added >= MAX_SYNCED_INLINE_CHIPS) break;
    if (opts.dismissedIds.has(id) || presentIds.has(id)) continue;
    const chip = createChipElement({
      id,
      label: opts.resolveLabel(id),
      synced: true,
      removeTitle: opts.detachTitle
    });
    const useRange = added === 0 && opts.savedRange && root.contains(opts.savedRange.startContainer)
      ? opts.savedRange
      : null;
    insertChipAtRange(root, chip, useRange, wasFocused);
    presentIds.add(id);
    added += 1;
  }
}
