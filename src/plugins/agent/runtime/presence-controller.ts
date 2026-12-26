import type { DesignDocument } from "../../../core/dsl/types";
import type { AgentPresenceItem, PluginHostContext } from "../../../core/plugins/plugin-contract";
import { elementWorldAABB, findElementById, getActivePage } from "../../_host";

export class PresenceController {
  private readonly directPresences = new Map<string, AgentPresenceItem>();
  private readonly subPresences = new Map<string, AgentPresenceItem[]>();
  private readonly externalPresences = new Map<string, AgentPresenceItem>();

  setDirect(sessionId: string, item: AgentPresenceItem | null, host: PluginHostContext | null): void {
    if (item) this.directPresences.set(sessionId, item);
    else this.directPresences.delete(sessionId);
    this.publish(host);
  }

  getDirect(sessionId: string): AgentPresenceItem | null {
    return this.directPresences.get(sessionId) ?? null;
  }

  setDirectStatus(sessionId: string, status: AgentPresenceItem["status"], host: PluginHostContext | null): void {
    const cur = this.directPresences.get(sessionId);
    if (!cur) return;
    this.directPresences.set(sessionId, { ...cur, status });
    this.publish(host);
  }

  updateDirectForTouched(
    sessionId: string,
    nextDoc: DesignDocument,
    touched: ReadonlySet<string>,
    host: PluginHostContext | null
  ): void {
    const firstTouched = [...touched][0];
    const cur = this.directPresences.get(sessionId);
    if (!firstTouched || !cur) return;
    const p = getActivePage(nextDoc);
    const el = findElementById(p.children ?? [], firstTouched);
    const b = el ? elementWorldAABB(el, 0, 0) : null;
    if (!el || !b) return;
    this.directPresences.set(sessionId, {
      ...cur,
      pageId: p.id,
      targetElementId: el.id,
      point: { x: b.x + b.width * 0.5, y: b.y + b.height * 0.4 }
    });
    this.publish(host);
  }

  setSub(sessionId: string, items: AgentPresenceItem[], host: PluginHostContext | null): void {
    if (items.length > 0) this.subPresences.set(sessionId, items);
    else this.subPresences.delete(sessionId);
    this.publish(host);
  }

  clearSession(sessionId: string, host: PluginHostContext | null, keepSub = false): void {
    this.directPresences.delete(sessionId);
    if (!keepSub) this.subPresences.delete(sessionId);
    this.publish(host);
  }

  setExternal(key: string, item: AgentPresenceItem | null, host: PluginHostContext | null): void {
    if (item) this.externalPresences.set(key, item);
    else this.externalPresences.delete(key);
    this.publish(host);
  }

  clearExternal(host: PluginHostContext | null): void {
    if (this.externalPresences.size === 0) return;
    this.externalPresences.clear();
    this.publish(host);
  }

  publish(host: PluginHostContext | null): void {
    const items: AgentPresenceItem[] = [];
    const claimedTargets = new Set<string>();
    for (const direct of this.directPresences.values()) {
      items.push(direct);
      if (direct.targetElementId) claimedTargets.add(direct.targetElementId);
    }
    for (const subs of this.subPresences.values()) {
      for (const sub of subs) {
        items.push(sub);
        if (sub.targetElementId) claimedTargets.add(sub.targetElementId);
      }
    }
    for (const ext of this.externalPresences.values()) {
      if (ext.targetElementId && claimedTargets.has(ext.targetElementId)) continue;
      items.push(ext);
    }
    host?.reportAgentPresence?.(items);
  }
}

export function buildInitialDirectPresence(opts: {
  workerId: string;
  sessionId: string;
  doc: DesignDocument;
  selectedId?: string;
  fallbackLabel: string;
  colorIndex: number;
}): AgentPresenceItem {
  const page = getActivePage(opts.doc);
  const targetEl = opts.selectedId ? findElementById(page.children ?? [], opts.selectedId) : null;
  const box = targetEl ? elementWorldAABB(targetEl, 0, 0) : null;
  return {
    workerId: opts.workerId,
    sessionId: opts.sessionId,
    label: targetEl?.name || opts.fallbackLabel,
    pageId: page.id,
    ...(targetEl ? { targetElementId: targetEl.id } : {}),
    ...(box ? { point: { x: box.x + box.width * 0.5, y: box.y + box.height * 0.35 } } : {}),
    status: "running",
    colorIndex: opts.colorIndex
  };
}
