import type { DesignDocument, DesignElement } from "../../../core/dsl/types";
import type { AgentScope } from "../../../core/plugins/plugin-contract";
import { collectDescendantIds, elementWorldAABB, findElementById, findPage, getActivePage } from "../../_host";

export interface LeaseHolder {
  workerId: string;
  sessionId: string;
  label: string;
  scope: AgentScope;
}

export type LeaseAcquireResult =
  | { ok: true; lease: LeaseHolder }
  | { ok: false; conflict: LeaseHolder };

export interface SlotBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function rectsOverlap(a: SlotBounds, b: SlotBounds, pad = 0): boolean {
  return !(
    a.x + a.width + pad <= b.x ||
    b.x + b.width + pad <= a.x ||
    a.y + a.height + pad <= b.y ||
    b.y + b.height + pad <= a.y
  );
}

function elementSubtreeIds(doc: DesignDocument, pageId: string, elementId: string): Set<string> {
  const page = findPage(doc, pageId) ?? getActivePage(doc);
  const el = findElementById(page.children ?? [], elementId);
  if (!el) return new Set([elementId]);
  return new Set([elementId, ...collectDescendantIds(el)]);
}

function subtreesOverlap(
  doc: DesignDocument,
  pageId: string,
  aId: string,
  bId: string
): boolean {
  if (aId === bId) return true;
  const setA = elementSubtreeIds(doc, pageId, aId);
  if (setA.has(bId)) return true;
  const setB = elementSubtreeIds(doc, pageId, bId);
  return setB.has(aId);
}

function scopesConflict(doc: DesignDocument, a: AgentScope, b: AgentScope): boolean {
  if (a.kind === "global" || b.kind === "global") return true;
  if (a.pageId !== b.pageId) return false;
  if (a.kind === "subtree" && b.kind === "subtree") {
    return subtreesOverlap(doc, a.pageId, a.elementId, b.elementId);
  }
  if (a.kind === "new_slot" && b.kind === "new_slot") {
    return rectsOverlap(a.bounds, b.bounds, 12);
  }
  return false;
}

export class ScopeLeaseManager {
  private readonly leases = new Map<string, LeaseHolder>();

  acquire(
    workerId: string,
    sessionId: string,
    label: string,
    scope: AgentScope,
    doc: DesignDocument
  ): LeaseAcquireResult {
    for (const [id, holder] of this.leases) {
      if (id === workerId) continue;
      if (scopesConflict(doc, scope, holder.scope)) {
        return { ok: false, conflict: holder };
      }
    }
    const lease: LeaseHolder = { workerId, sessionId, label, scope };
    this.leases.set(workerId, lease);
    return { ok: true, lease };
  }

  release(workerId: string): void {
    this.leases.delete(workerId);
  }

  releaseBySession(sessionId: string): void {
    for (const [id, holder] of this.leases) {
      if (holder.sessionId === sessionId) this.leases.delete(id);
    }
  }

  findConflict(
    doc: DesignDocument,
    pageId: string,
    elementIds: readonly string[],
    excludeSessionId?: string
  ): LeaseHolder | null {
    for (const holder of this.leases.values()) {
      if (excludeSessionId && holder.sessionId === excludeSessionId) continue;
      if (holder.scope.kind === "global") return holder;
      if (holder.scope.kind === "subtree" && holder.scope.pageId === pageId) {
        for (const id of elementIds) {
          if (subtreesOverlap(doc, pageId, holder.scope.elementId, id)) return holder;
        }
      }
    }
    return null;
  }

  reservedSlotBounds(pageId: string): SlotBounds[] {
    const out: SlotBounds[] = [];
    for (const holder of this.leases.values()) {
      if (holder.scope.kind === "new_slot" && holder.scope.pageId === pageId) {
        out.push(holder.scope.bounds);
      }
    }
    return out;
  }

  list(): LeaseHolder[] {
    return [...this.leases.values()];
  }

  clear(): void {
    this.leases.clear();
  }
}

function topLevelBox(el: DesignElement): SlotBounds {
  const box = elementWorldAABB(el, 0, 0);
  if (box && box.width > 0 && box.height > 0) {
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  }
  const w = typeof (el as { width?: number }).width === "number" ? (el as { width: number }).width : 360;
  const h = typeof (el as { height?: number }).height === "number" ? (el as { height: number }).height : 320;
  return { x: el.x ?? 0, y: el.y ?? 0, width: Math.max(80, w), height: Math.max(80, h) };
}

export function allocateCanvasSlots(
  doc: DesignDocument,
  pageId: string,
  count: number,
  options?: {
    anchorId?: string;
    gap?: number;
    fallbackSize?: { width: number; height: number };
    reserved?: readonly SlotBounds[];
  }
): SlotBounds[] {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return [];
  const page = findPage(doc, pageId) ?? getActivePage(doc);
  const gap = options?.gap ?? 40;
  const fallback = options?.fallbackSize ?? { width: 390, height: 640 };
  const occupied: SlotBounds[] = [
    ...(page.children ?? []).map(topLevelBox),
    ...(options?.reserved ?? [])
  ];

  const anchorEl = options?.anchorId ? findElementById(page.children ?? [], options.anchorId) : null;
  const anchorBox = anchorEl ? topLevelBox(anchorEl) : null;
  const slotWidth = anchorBox ? Math.round(anchorBox.width) : fallback.width;
  const slotHeight = anchorBox ? Math.round(anchorBox.height) : fallback.height;
  const baseY = anchorBox ? Math.round(anchorBox.y) : 0;
  let cursorX = anchorBox ? Math.round(anchorBox.x + anchorBox.width + gap) : 0;

  const slots: SlotBounds[] = [];
  for (let i = 0; i < n; i += 1) {
    let candidate: SlotBounds = { x: cursorX, y: baseY, width: slotWidth, height: slotHeight };
    let guard = 0;
    while (guard < 200) {
      const hit = occupied.find((o) => rectsOverlap(candidate, o, gap / 2));
      if (!hit) break;
      candidate = { ...candidate, x: Math.round(hit.x + hit.width + gap) };
      guard += 1;
    }
    slots.push(candidate);
    occupied.push(candidate);
    cursorX = Math.round(candidate.x + candidate.width + gap);
  }
  return slots;
}
