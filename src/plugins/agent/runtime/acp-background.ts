import type { DesignDocument, DesignElement } from "../../../core/dsl/types";
import type { AgentPresenceItem, PluginHostContext } from "../../../core/plugins/plugin-contract";
import { elementWorldAABB, findElementById, getActivePage } from "../../_host";
import {
  cancelActiveAcpSession,
  extractAcpTargetId,
  subscribeAcpBackground,
  type AcpBackgroundEvent
} from "../engine/acp-runner";
import { mergeScopedReceipts, type ScopedPatchReceipt } from "../engine/rebase-commit";
import { saveSessionRecord } from "../session-storage";
import type { SubAgentRunSummary } from "../storage";
import { subscribeMcpActivity, type McpActivityEvent } from "../transport/mcp-tool-runner";
import type { LiveSession } from "./agent-runtime";

const ACP_BG_IDLE_MS = 90_000;
const ACP_BG_POST_WAKEUP_IDLE_MS = 60_000;

const STILL_RUNNING_RE =
  /still running|still working|in progress|remaining|waiting for|仍在|还在跑|还在运行|进行中|并行处理中|处理中|运行中|等待.{0,12}完成/i;

const DONE_CUE_RE =
  /\b(?:done|completed|finished|ready)\b|已完成|完成了|已应用|也已完成|处理完成|全部完成|均已完成/i;

const ALL_DONE_CUE_RE =
  /\ball\b.{0,24}\b(?:done|completed|finished)\b|全部完成|均已完成|都已经完成|全部.{0,6}完成/i;

function lineMatchesSubAgent(line: string, sub: SubAgentRunSummary): boolean {
  const lower = line.toLowerCase();
  if (sub.targetId && lower.includes(sub.targetId.toLowerCase())) return true;
  const nameLower = sub.name.toLowerCase().trim();
  if (nameLower.length >= 3 && lower.includes(nameLower)) return true;
  const tokens = nameLower
    .split(/[\s/·\-—,:()]+/)
    .filter((tok) => tok.length >= 4 && !/^(?:style|design|variant|screen|frame|page|agent|subagent)$/.test(tok));
  if (tokens.length > 0 && tokens.some((tok) => lower.includes(tok))) return true;
  return false;
}

export function analyzeBackgroundWakeup(
  text: string,
  subs: readonly SubAgentRunSummary[],
  wakeupCount: number
): { completedIds: string[]; finalizeAll: boolean } {
  const running = subs.filter((s) => s.status === "running" || s.status === "waiting");
  if (running.length === 0) return { completedIds: [], finalizeAll: true };

  const stillRunning = STILL_RUNNING_RE.test(text);
  const completedIds: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const sub of running) {
    const matchedLines = lines.filter((line) => lineMatchesSubAgent(line, sub));
    if (matchedLines.length === 0) continue;
    const anyLineRunning = matchedLines.some((line) => STILL_RUNNING_RE.test(line));
    const anyLineDone = matchedLines.some((line) => DONE_CUE_RE.test(line));
    if (anyLineDone && !anyLineRunning) {
      completedIds.push(sub.id);
    }
  }

  if (stillRunning) {
    return { completedIds, finalizeAll: false };
  }

  const remainingAfter = running.length - completedIds.length;
  if (
    remainingAfter <= 0 ||
    running.length === 1 ||
    wakeupCount >= subs.length ||
    ALL_DONE_CUE_RE.test(text)
  ) {
    return { completedIds: running.map((s) => s.id), finalizeAll: true };
  }

  return { completedIds, finalizeAll: false };
}

interface BgSessionState {
  acpUnsub: (() => void) | null;
  bgMessageId: string | null;
  bgSaveTimer: ReturnType<typeof setTimeout> | null;
  bgWakeupCount: number;
  subMessageId: string | null;
  subIdleTimer: ReturnType<typeof setTimeout> | null;
  subReceipts: Map<string, ScopedPatchReceipt[]>;
  parentReceipt: ScopedPatchReceipt | null;
  presences: AgentPresenceItem[];
}

export interface AcpBackgroundCallbacks {
  getHost: () => PluginHostContext | null;
  getSession: (sessionId: string) => LiveSession | undefined;
  isActiveSession: (sessionId: string) => boolean;
  onTitleUpdate: (sessionId: string, title: string) => void;
  onRegisterReceipt: (receipt: ScopedPatchReceipt) => void;
  onPresencesChange: (sessionId: string, items: AgentPresenceItem[]) => void;
  onEmit: () => void;
}

function elementContainsId(root: DesignElement, targetId: string): boolean {
  if (root.id === targetId) return true;
  if (!("children" in root) || !Array.isArray(root.children)) return false;
  for (const child of root.children) {
    if (elementContainsId(child, targetId)) return true;
  }
  return false;
}

export function buildSubAgentPresences(
  doc: DesignDocument,
  sessionId: string,
  subAgents: readonly SubAgentRunSummary[]
): AgentPresenceItem[] {
  const out: AgentPresenceItem[] = [];
  for (let i = 0; i < subAgents.length; i += 1) {
    const sub = subAgents[i];
    if (sub.status !== "running" && sub.status !== "waiting") continue;
    const page = doc.pages.find((p) => p.id === sub.pageId) ?? getActivePage(doc);
    const el = sub.targetId ? findElementById(page.children ?? [], sub.targetId) : null;
    const box = el ? elementWorldAABB(el, 0, 0) : null;
    if (!el && !box) continue;
    out.push({
      workerId: sub.id,
      sessionId,
      label: sub.name,
      pageId: page.id,
      ...(el ? { targetElementId: el.id } : {}),
      ...(box ? { point: { x: box.x + box.width * 0.5, y: box.y + box.height * 0.35 } } : {}),
      status: sub.status === "waiting" ? "waiting" : "running",
      colorIndex: sub.colorIndex ?? i
    });
  }
  return out;
}

export class AcpBackgroundTracker {
  private readonly states = new Map<string, BgSessionState>();
  private mcpUnsub: (() => void) | null = null;

  constructor(private readonly cb: AcpBackgroundCallbacks) {}

  private stateOf(sessionId: string): BgSessionState {
    let st = this.states.get(sessionId);
    if (!st) {
      st = {
        acpUnsub: null,
        bgMessageId: null,
        bgSaveTimer: null,
        bgWakeupCount: 0,
        subMessageId: null,
        subIdleTimer: null,
        subReceipts: new Map(),
        parentReceipt: null,
        presences: []
      };
      this.states.set(sessionId, st);
    }
    return st;
  }

  private ensureMcpSub(): void {
    if (this.mcpUnsub) return;
    this.mcpUnsub = subscribeMcpActivity((ev) => this.handleMcpActivity(ev));
  }

  ensureAcpSubscription(sessionId: string): void {
    const st = this.stateOf(sessionId);
    if (st.acpUnsub) return;
    st.acpUnsub = subscribeAcpBackground(sessionId, (event) => {
      this.handleAcpEvent(sessionId, event);
    });
  }

  resetForNewTurn(sessionId: string): void {
    const st = this.states.get(sessionId);
    if (!st) return;
    st.bgMessageId = null;
    if (st.subMessageId) this.finalizeBackgroundSubAgents(sessionId, "done");
  }

  startBackgroundSubAgents(
    sessionId: string,
    messageId: string,
    subAgents: readonly SubAgentRunSummary[],
    parentReceipt: ScopedPatchReceipt | null
  ): void {
    this.ensureAcpSubscription(sessionId);
    this.ensureMcpSub();
    const st = this.stateOf(sessionId);
    st.bgWakeupCount = 0;
    st.subMessageId = messageId;
    st.subReceipts = new Map();
    st.parentReceipt = parentReceipt;
    const session = this.cb.getSession(sessionId);
    if (session) {
      session.activeSubAgents = subAgents.map((s) => ({ ...s, steps: [...s.steps] }));
    }
    this.publishSubPresences(sessionId, subAgents);
    this.armIdleTimer(sessionId);
    this.cb.onEmit();
  }

  hasActiveBackground(sessionId: string): boolean {
    const st = this.states.get(sessionId);
    return Boolean(st?.subMessageId);
  }

  stopBackgroundSubAgents(sessionId: string): void {
    cancelActiveAcpSession(sessionId);
    this.finalizeBackgroundSubAgents(sessionId, "stopped");
  }

  disposeSession(sessionId: string): void {
    const st = this.states.get(sessionId);
    if (!st) return;
    st.acpUnsub?.();
    if (st.bgSaveTimer !== null) clearTimeout(st.bgSaveTimer);
    if (st.subIdleTimer !== null) clearTimeout(st.subIdleTimer);
    this.states.delete(sessionId);
    this.cb.onPresencesChange(sessionId, []);
  }

  private armIdleTimer(sessionId: string, delayMs = ACP_BG_IDLE_MS): void {
    const st = this.stateOf(sessionId);
    if (st.subIdleTimer !== null) clearTimeout(st.subIdleTimer);
    st.subIdleTimer = setTimeout(() => {
      st.subIdleTimer = null;
      this.finalizeBackgroundSubAgents(sessionId, "done");
    }, delayMs);
  }

  private publishSubPresences(sessionId: string, subAgents: readonly SubAgentRunSummary[]): void {
    const host = this.cb.getHost();
    const st = this.stateOf(sessionId);
    st.presences = host ? buildSubAgentPresences(host.docRef.current, sessionId, subAgents) : [];
    this.cb.onPresencesChange(sessionId, st.presences);
  }

  private readBgSubAgents(sessionId: string): { session: LiveSession; msgIdx: number; subs: SubAgentRunSummary[] } | null {
    const st = this.states.get(sessionId);
    if (!st?.subMessageId) return null;
    const session = this.cb.getSession(sessionId);
    if (!session) return null;
    const msgIdx = session.record.messages.findIndex((m) => m.id === st.subMessageId);
    if (msgIdx < 0) return null;
    const subs = session.record.messages[msgIdx].subAgents;
    if (!subs || subs.length === 0) return null;
    return { session, msgIdx, subs: subs.map((s) => ({ ...s, steps: [...s.steps] })) };
  }

  private writeBgSubAgents(sessionId: string, msgIdx: number, subs: SubAgentRunSummary[], persist = false): void {
    const session = this.cb.getSession(sessionId);
    if (!session) return;
    const msgs = session.record.messages.map((m, i) => (i === msgIdx ? { ...m, subAgents: subs } : m));
    session.record = { ...session.record, messages: msgs, updatedAt: Date.now() };
    const stillRunning = subs.some((s) => s.status === "running" || s.status === "waiting");
    session.activeSubAgents = stillRunning ? subs.map((s) => ({ ...s, steps: [...s.steps] })) : [];
    this.publishSubPresences(sessionId, stillRunning ? subs : []);
    if (persist) void saveSessionRecord(session.record);
    this.cb.onEmit();
  }

  finalizeBackgroundSubAgents(sessionId: string, terminalStatus: "done" | "stopped"): void {
    const st = this.states.get(sessionId);
    if (!st || !st.subMessageId) return;
    if (st.subIdleTimer !== null) {
      clearTimeout(st.subIdleTimer);
      st.subIdleTimer = null;
    }
    const found = this.readBgSubAgents(sessionId);
    const parentReceipt = st.parentReceipt;
    const subReceipts = st.subReceipts;
    st.subMessageId = null;
    st.parentReceipt = null;
    st.subReceipts = new Map();

    if (!found) {
      this.cb.onPresencesChange(sessionId, []);
      this.cb.onEmit();
      return;
    }

    let anySubReceipt = false;
    const finalSubs = found.subs.map((sub) => {
      const list = subReceipts.get(sub.id) ?? [];
      const merged = list.length > 0 ? mergeScopedReceipts(`bg_${sub.id}`, list) : undefined;
      if (merged) {
        this.cb.onRegisterReceipt(merged);
        anySubReceipt = true;
      }
      const nextStatus =
        sub.status === "running" || sub.status === "waiting" ? terminalStatus : sub.status;
      return {
        ...sub,
        status: nextStatus,
        stepText: nextStatus === "stopped" ? "Stopped" : nextStatus === "error" ? "Error" : "Done",
        ...(merged ? { scopedReceiptId: merged.id } : {})
      };
    });

    const msgs = found.session.record.messages.map((m, i) => {
      if (i !== found.msgIdx) return m;
      if (!anySubReceipt && parentReceipt) {
        this.cb.onRegisterReceipt(parentReceipt);
        return { ...m, subAgents: finalSubs, scopedReceiptId: parentReceipt.id };
      }
      return { ...m, subAgents: finalSubs };
    });

    found.session.record = { ...found.session.record, messages: msgs, updatedAt: Date.now() };
    found.session.activeSubAgents = [];
    if (!this.cb.isActiveSession(sessionId)) found.session.unreadDone = true;
    this.cb.onPresencesChange(sessionId, []);
    void saveSessionRecord(found.session.record);
    this.cb.onEmit();
  }

  private handleMcpActivity(ev: McpActivityEvent): void {
    const host = this.cb.getHost();
    if (!host) return;
    const doc = host.docRef.current;
    const page = doc.pages.find((p) => p.id === ev.pageId) ?? getActivePage(doc);

    for (const [sessionId, st] of this.states.entries()) {
      if (!st.subMessageId) continue;
      const found = this.readBgSubAgents(sessionId);
      if (!found) continue;

      let matchedIdx = -1;
      if (ev.targetId) {
        matchedIdx = found.subs.findIndex((sub) => {
          if (!sub.targetId) return false;
          if (sub.targetId === ev.targetId) return true;
          const subEl = findElementById(page.children ?? [], sub.targetId);
          return Boolean(subEl && elementContainsId(subEl, ev.targetId!));
        });
      }
      if (matchedIdx < 0 && ev.receipt) {
        const touchedIds = new Set<string>([
          ...ev.receipt.added.map((a) => a.parentId || a.node.id),
          ...ev.receipt.modified.map((m) => m.id),
          ...ev.receipt.removed.map((r) => r.parentId || r.node.id)
        ]);
        matchedIdx = found.subs.findIndex((sub) => {
          if (!sub.targetId) return false;
          const subEl = findElementById(page.children ?? [], sub.targetId);
          if (!subEl) return false;
          for (const tid of touchedIds) {
            if (elementContainsId(subEl, tid)) return true;
          }
          return false;
        });
      }
      if (matchedIdx < 0) continue;

      const sub = found.subs[matchedIdx];
      const stepLabel = ev.tool;
      const nextSteps =
        ev.phase === "end" && sub.steps[sub.steps.length - 1] !== stepLabel
          ? [...sub.steps, stepLabel].slice(-6)
          : sub.steps;
      found.subs[matchedIdx] = {
        ...sub,
        status: "running",
        stepText: ev.phase === "start" ? `${ev.tool}…` : `Working · ${ev.tool}`,
        steps: nextSteps
      };
      if (ev.phase === "end" && ev.receipt) {
        const list = st.subReceipts.get(sub.id) ?? [];
        list.push(ev.receipt);
        st.subReceipts.set(sub.id, list);
      }
      this.armIdleTimer(sessionId);
      this.writeBgSubAgents(sessionId, found.msgIdx, found.subs);
      return;
    }
  }

  private settleWakeupMessage(sessionId: string, messageId: string): void {
    const st = this.stateOf(sessionId);
    const session = this.cb.getSession(sessionId);
    if (!session) return;
    if (!st.subMessageId) {
      void saveSessionRecord(session.record);
      return;
    }
    const wakeupMsg = session.record.messages.find((m) => m.id === messageId);
    const wakeupText = wakeupMsg?.content ?? "";
    const found = this.readBgSubAgents(sessionId);
    if (!found) {
      void saveSessionRecord(session.record);
      return;
    }

    st.bgWakeupCount += 1;
    const analysis = analyzeBackgroundWakeup(wakeupText, found.subs, st.bgWakeupCount);
    if (analysis.finalizeAll) {
      this.finalizeBackgroundSubAgents(sessionId, "done");
      return;
    }

    if (analysis.completedIds.length > 0) {
      const doneSet = new Set(analysis.completedIds);
      const nextSubs = found.subs.map((sub) => {
        if (!doneSet.has(sub.id)) return sub;
        const list = st.subReceipts.get(sub.id) ?? [];
        const merged = list.length > 0 ? mergeScopedReceipts(`bg_${sub.id}`, list) : undefined;
        if (merged) this.cb.onRegisterReceipt(merged);
        return {
          ...sub,
          status: "done" as const,
          stepText: "Done",
          ...(merged ? { scopedReceiptId: merged.id } : {})
        };
      });
      const anyStillRunning = nextSubs.some((s) => s.status === "running" || s.status === "waiting");
      if (!anyStillRunning) {
        this.writeBgSubAgents(sessionId, found.msgIdx, nextSubs, true);
        this.finalizeBackgroundSubAgents(sessionId, "done");
        return;
      }
      this.armIdleTimer(sessionId, ACP_BG_POST_WAKEUP_IDLE_MS);
      this.writeBgSubAgents(sessionId, found.msgIdx, nextSubs, true);
      return;
    }

    this.armIdleTimer(sessionId, ACP_BG_POST_WAKEUP_IDLE_MS);
    void saveSessionRecord(session.record);
  }

  private handleAcpEvent(sessionId: string, event: AcpBackgroundEvent): void {
    const session = this.cb.getSession(sessionId);
    if (!session) return;
    if (event.kind === "title" && event.title) {
      this.cb.onTitleUpdate(sessionId, event.title);
      return;
    }
    if (event.kind === "closed") {
      this.finalizeBackgroundSubAgents(sessionId, "done");
      return;
    }
    if (session.busy) return;
    const st = this.stateOf(sessionId);

    if (event.kind === "tool" && event.step && st.subMessageId) {
      const found = this.readBgSubAgents(sessionId);
      if (found) {
        const sepIdx = event.step.tool.indexOf(": ");
        if (sepIdx > 0) {
          const prefix = event.step.tool.slice(0, sepIdx).trim().toLowerCase();
          const subIdx = found.subs.findIndex((s) => s.name.toLowerCase() === prefix);
          if (subIdx >= 0) {
            const subTool = event.step.tool.slice(sepIdx + 2).trim() || "tool";
            const label = event.step.detail ? `${subTool} · ${event.step.detail}` : subTool;
            const host = this.cb.getHost();
            const detectedTarget = host ? extractAcpTargetId(host, event.rawInput, event.rawOutput) : undefined;
            const cur = found.subs[subIdx];
            found.subs[subIdx] = {
              ...cur,
              ...(detectedTarget ? { targetId: detectedTarget } : {}),
              status: "running",
              stepText: event.step.status === "running" ? label : `Working · ${event.step.detail || subTool}`,
              steps: cur.steps[cur.steps.length - 1] === label ? cur.steps : [...cur.steps, label].slice(-6)
            };
            this.armIdleTimer(sessionId);
            this.writeBgSubAgents(sessionId, found.msgIdx, found.subs);
            return;
          }
        }
      }
    }

    const now = Date.now();
    let msgId = st.bgMessageId;
    const msgs = [...session.record.messages];
    let idx = msgId ? msgs.findIndex((m) => m.id === msgId) : -1;
    if (idx < 0) {
      msgId = `a_bg_${now}_${Math.random().toString(36).slice(2, 5)}`;
      st.bgMessageId = msgId;
      msgs.push({ id: msgId, role: "assistant", content: "", createdAt: now, traces: [] });
      idx = msgs.length - 1;
    }
    const existing = msgs[idx];
    if (event.kind === "message_chunk" && event.text) {
      msgs[idx] = { ...existing, content: `${existing.content}${event.text}` };
    } else if (event.kind === "tool" && event.step) {
      const prevTraces = existing.traces ? [...existing.traces] : [];
      const tIdx = prevTraces.findIndex((t) => t.id === event.step!.id);
      if (tIdx >= 0) prevTraces[tIdx] = { ...prevTraces[tIdx], ...event.step };
      else prevTraces.push(event.step);
      msgs[idx] = { ...existing, traces: prevTraces };
    } else {
      return;
    }

    session.record = { ...session.record, messages: msgs, updatedAt: now };
    if (!this.cb.isActiveSession(sessionId)) session.unreadDone = true;
    if (st.bgSaveTimer !== null) clearTimeout(st.bgSaveTimer);
    const settledMsgId = msgId;
    const isMessageBurst = event.kind === "message_chunk";
    st.bgSaveTimer = setTimeout(() => {
      st.bgSaveTimer = null;
      st.bgMessageId = null;
      if (st.subMessageId && isMessageBurst && settledMsgId) {
        this.settleWakeupMessage(sessionId, settledMsgId);
      } else {
        void saveSessionRecord(session.record);
      }
    }, 1500);
    this.cb.onEmit();
  }
}
