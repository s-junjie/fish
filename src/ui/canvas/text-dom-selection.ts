
export const TRAILING_SENTINEL = "\u200b";

export const stripTrailingSentinel = (text: string): string =>
  text.endsWith(TRAILING_SENTINEL) ? text.slice(0, -1) : text;

export function dropOwnSentinel(text: string, draft: string): string {
  const at = draft.endsWith("\n") ? draft.length : -1;
  if (at >= 0 && text[at] === TRAILING_SENTINEL) {
    return text.slice(0, at) + text.slice(at + 1);
  }
  return stripTrailingSentinel(text);
}

function offsetOf(root: HTMLElement, container: Node, offset: number): number | null {
  try {
    const pre = document.createRange();
    pre.setStart(root, 0);
    pre.setEnd(container, offset);
    return stripTrailingSentinel(pre.toString()).length;
  } catch {
    return null;
  }
}

function offsetsBetween(
  root: HTMLElement,
  startContainer: Node,
  startOffset: number,
  endContainer: Node,
  endOffset: number
): { start: number; end: number } | null {
  const a = offsetOf(root, startContainer, startOffset);
  const b = offsetOf(root, endContainer, endOffset);
  if (a === null || b === null) return null;
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

export function getTextSelectionOffsets(root: HTMLElement): { start: number; end: number } | null {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  return offsetsBetween(root, range.startContainer, range.startOffset, range.endContainer, range.endOffset);
}

export function getInputTargetOffsets(
  root: HTMLElement,
  ranges: readonly StaticRange[] | undefined | null
): { start: number; end: number } | null {
  const range = ranges && ranges[0];
  if (!range) return null;
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  return offsetsBetween(root, range.startContainer, range.startOffset, range.endContainer, range.endOffset);
}

export function getEditableText(root: HTMLElement): string {
  const range = document.createRange();
  range.selectNodeContents(root);
  return range.toString();
}

export function setTextSelectionOffsets(root: HTMLElement, start: number, end: number): void {
  const sel = window.getSelection();
  if (!sel) return;

  let sNode: Node | null = null, sOff = 0, eNode: Node | null = null, eOff = 0, last: Node | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null, cur = 0;

  while ((node = walker.nextNode())) {
    last = node;
    const len = node.nodeValue?.length || 0;
    if (!sNode && cur + len >= start) { sNode = node; sOff = Math.max(0, start - cur); }
    if (!eNode && cur + len >= end) { eNode = node; eOff = Math.max(0, end - cur); break; }
    cur += len;
  }

  if (last) {
    if (!sNode) { sNode = last; sOff = last.nodeValue?.length || 0; }
    if (!eNode) { eNode = last; eOff = last.nodeValue?.length || 0; }
  }

  try {
    const range = document.createRange();
    if (sNode && eNode) {
      range.setStart(sNode, sOff);
      range.setEnd(eNode, eOff);
    } else {
      range.selectNodeContents(root);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {}
}
