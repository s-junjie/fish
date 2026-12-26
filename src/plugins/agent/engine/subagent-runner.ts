import type { DesignDocument, Page } from "../../../core/dsl/types";
import type { AgentPresenceItem, AgentScope } from "../../../core/plugins/plugin-contract";
import { elementWorldAABB, findElementById, getActivePage } from "../../_host";
import { buildSceneBrief } from "../../_shared/agent-core/brief";
import { printElementsToFlatDsl } from "../../_shared/agent-core/flat-dsl";
import { inspectElement } from "../../_shared/agent-core/inspect";
import type { SubAgentExecutorArgs } from "../runtime/agent-runtime";
import type { SubAgentRunSummary } from "../storage";
import type { AdapterMessage } from "../transport/adapters";
import { resolveEffectiveContextWindow } from "../transport/models";
import { runAgentTurn } from "./agent-loop";
import { estimateMessagesTokens, resolveCompactionBudget } from "./compaction";
import { resolvePageScope } from "./page-scope";
import { allocateCanvasSlots, type SlotBounds } from "./scope-lease";
import { toolError } from "./tools";
import { buildAgentTools } from "./tool-schemas";
import { createEmptyTranscript, toWireMessages } from "./transcript";

export const MAX_CONCURRENT_SUBAGENTS = 3;
export const MAX_SUBAGENT_ROUNDS = 6;
export const MAX_SUBAGENT_TASKS = 6;

interface RawSubAgentTask {
  name: string;
  goal: string;
  scope: {
    kind: "subtree" | "new_slot";
    pageId?: string;
    elementId?: string;
    anchorId?: string;
  };
}

interface PreparedSubAgentTask {
  id: string;
  name: string;
  goal: string;
  page: Page;
  scope: AgentScope;
  anchorId?: string;
  isNewElement: boolean;
  colorIndex: number;
}

function parseRawTasks(raw: unknown): RawSubAgentTask[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: RawSubAgentTask[] = [];
  for (const item of raw.slice(0, MAX_SUBAGENT_TASKS)) {
    if (!item || typeof item !== "object") return null;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    const goal = typeof rec.goal === "string" ? rec.goal.trim() : "";
    const scopeRaw = rec.scope && typeof rec.scope === "object" ? (rec.scope as Record<string, unknown>) : null;
    const kind = scopeRaw?.kind;
    if (!name || !goal || (kind !== "subtree" && kind !== "new_slot")) return null;
    const elementId = typeof scopeRaw?.elementId === "string" ? scopeRaw.elementId.trim() : undefined;
    if (kind === "subtree" && !elementId) return null;
    out.push({
      name,
      goal,
      scope: {
        kind,
        ...(typeof scopeRaw?.pageId === "string" && scopeRaw.pageId.trim() ? { pageId: scopeRaw.pageId.trim() } : {}),
        ...(elementId ? { elementId } : {}),
        ...(typeof scopeRaw?.anchorId === "string" && scopeRaw.anchorId.trim()
          ? { anchorId: scopeRaw.anchorId.trim() }
          : {})
      }
    });
  }
  return out;
}

export function buildSharedSubAgentPrefix(doc: DesignDocument, sharedBrief: string): AdapterMessage {
  const brief = buildSceneBrief(doc, { maxDepth: 1 });
  const digest = {
    version: brief.version,
    pages: brief.pages,
    recon: brief.recon
  };
  return {
    role: "user",
    content: [
      `<shared-brief>\n${sharedBrief.trim()}\n</shared-brief>`,
      `<document-digest>\n${JSON.stringify(digest)}\n</document-digest>`,
      "Worker contract: You are a scoped sub-agent (depth = 1). Do not call spawn_subagents or capture_preview. Batch your complete edit into a single edit_canvas call, verify with check_design only if needed, and reply with a 1-sentence summary."
    ].join("\n\n")
  };
}

export function buildSubAgentTaskPrompt(
  doc: DesignDocument,
  task: PreparedSubAgentTask
): string {
  const lines: string[] = [
    `Sub-agent task "${task.name}" on page "${task.page.name}" (${task.page.id}):`,
    `Goal: ${task.goal}`
  ];

  if (task.scope.kind === "subtree") {
    const el = findElementById(task.page.children ?? [], task.scope.elementId);
    lines.push(
      `Scope lease: subtree #${task.scope.elementId}. Edit ONLY this element and its descendants; do not modify unrelated frames or global tokens.`
    );
    if (el) {
      const inspected = inspectElement(doc, el.id);
      const dsl = printElementsToFlatDsl([el], doc, { page: task.page.name });
      if (inspected?.box) {
        lines.push(`Measured box: ${JSON.stringify(inspected.box)}`);
      }
      lines.push(`Current target Flat DSL (pre-hydrated — edit directly on Round 1):\n${dsl}`);
    }
  } else if (task.scope.kind === "new_slot") {
    const b = task.scope.bounds;
    lines.push(
      `Scope lease: new_slot at (${b.x}, ${b.y}) size ${b.width}x${b.height}. Create a NEW top-level frame at (${b.x}, ${b.y}) with width ${b.width}px and height ${b.height}px. Never modify existing frames or global tokens.`
    );
    if (task.anchorId) {
      const refEl = findElementById(task.page.children ?? [], task.anchorId);
      if (refEl) {
        const refDsl = printElementsToFlatDsl([refEl], doc, { page: task.page.name });
        lines.push(`Reference design Flat DSL (read-only inspiration — do not modify #${refEl.id}):\n${refDsl}`);
      }
    }
  }
  return lines.join("\n\n");
}

function presencePointForScope(doc: DesignDocument, scope: AgentScope): { point?: { x: number; y: number }; targetId?: string; pageId: string } {
  if (scope.kind === "subtree") {
    const page = doc.pages.find((p) => p.id === scope.pageId) ?? getActivePage(doc);
    const el = findElementById(page.children ?? [], scope.elementId);
    const box = el ? elementWorldAABB(el, 0, 0) : null;
    return {
      pageId: page.id,
      targetId: scope.elementId,
      ...(box ? { point: { x: box.x + box.width * 0.5, y: box.y + box.height * 0.35 } } : {})
    };
  }
  if (scope.kind === "new_slot") {
    return {
      pageId: scope.pageId,
      point: {
        x: scope.bounds.x + scope.bounds.width * 0.5,
        y: scope.bounds.y + scope.bounds.height * 0.35
      }
    };
  }
  return { pageId: getActivePage(doc).id };
}

export async function executeSpawnSubagents(
  params: SubAgentExecutorArgs
): Promise<{ ok: boolean; output: string; subAgents: SubAgentRunSummary[] }> {
  const {
    host,
    config,
    strings,
    fileId,
    sessionId,
    baseColorIndex,
    leaseManager,
    args,
    execCtx,
    signal,
    parentTranscript,
    onSubAgentsChange,
    onRegisterReceipt,
    onPresenceChange
  } = params;

  const sharedBrief = typeof args.sharedBrief === "string" ? args.sharedBrief.trim() : "";
  const rawTasks = parseRawTasks(args.tasks);
  if (!sharedBrief || !rawTasks) {
    return {
      ok: false,
      output: toolError(
        "spawn_subagents requires a non-empty `sharedBrief` and a `tasks` array of 1-6 valid items",
        "Pass `{ sharedBrief, tasks: [{ name, scope: { kind: 'subtree', elementId } | { kind: 'new_slot', anchorId }, goal }] }`."
      ),
      subAgents: []
    };
  }

  const baseDoc = host.docRef.current;
  const sharedPrefixMsg = buildSharedSubAgentPrefix(baseDoc, sharedBrief);
  const requestedMode = args.mode === "fork" ? "fork" : "spawn";
  const parentWire = parentTranscript ? toWireMessages(parentTranscript.messages) : [];
  const contextWindow = resolveEffectiveContextWindow(config);
  const thresholdTokens = resolveCompactionBudget(contextWindow).thresholdTokens;
  const canFork =
    requestedMode === "fork" &&
    parentWire.length > 0 &&
    estimateMessagesTokens(parentWire) < thresholdTokens * 0.7;
  const effectiveMode: "spawn" | "fork" = canFork ? "fork" : "spawn";
  const workerPrehydrated: AdapterMessage[] = canFork ? [...parentWire, sharedPrefixMsg] : [sharedPrefixMsg];
  let prefixHash = 2166136261;
  for (let i = 0; i < sharedPrefixMsg.content.length; i += 1) { prefixHash = Math.imul(prefixHash ^ sharedPrefixMsg.content.charCodeAt(i), 16777619); }
  const batchCacheKey = canFork ? sessionId : `${sessionId}_sub_${(prefixHash >>> 0).toString(36)}`;
  const tools = buildAgentTools({ allowSubAgents: true });

  const summaries: SubAgentRunSummary[] = [];
  const prepared: Array<{ index: number; task: PreparedSubAgentTask }> = [];
  const acquiredIds: string[] = [];
  const localReservedByPage = new Map<string, SlotBounds[]>();

  const getReserved = (pageId: string): SlotBounds[] => [
    ...leaseManager.reservedSlotBounds(pageId),
    ...(localReservedByPage.get(pageId) ?? [])
  ];

  for (let i = 0; i < rawTasks.length; i += 1) {
    const raw = rawTasks[i];
    const workerId = `sub_${sessionId}_${Date.now().toString(36)}_${i}`;
    const pageRes = resolvePageScope(baseDoc, raw.scope.pageId);
    if (!pageRes.ok) {
      summaries.push({
        id: workerId,
        name: raw.name,
        pageId: baseDoc.activePageId,
        status: "error",
        stepText: "Failed",
        steps: [pageRes.error],
        error: pageRes.error
      });
      continue;
    }

    let scope: AgentScope;
    if (raw.scope.kind === "subtree") {
      scope = { kind: "subtree", pageId: pageRes.page.id, elementId: raw.scope.elementId! };
    } else {
      const slots = allocateCanvasSlots(baseDoc, pageRes.page.id, 1, {
        anchorId: raw.scope.anchorId,
        reserved: getReserved(pageRes.page.id)
      });
      const bounds = slots[0] ?? { x: 0, y: 0, width: 390, height: 640 };
      const list = localReservedByPage.get(pageRes.page.id) ?? [];
      list.push(bounds);
      localReservedByPage.set(pageRes.page.id, list);
      scope = {
        kind: "new_slot",
        pageId: pageRes.page.id,
        ...(raw.scope.anchorId ? { anchorId: raw.scope.anchorId } : {}),
        bounds
      };
    }

    const lease = leaseManager.acquire(workerId, sessionId, raw.name, scope, baseDoc);
    if (!lease.ok) {
      summaries.push({
        id: workerId,
        name: raw.name,
        targetId: scope.kind === "subtree" ? scope.elementId : undefined,
        pageId: pageRes.page.id,
        isNewElement: scope.kind === "new_slot",
        status: "error",
        stepText: "Scope conflict",
        steps: [`Conflicts with active worker "${lease.conflict.label}"`],
        error: `Scope conflicts with active worker "${lease.conflict.label}"`
      });
      continue;
    }
    acquiredIds.push(workerId);

    const summaryIndex = summaries.length;
    const workerColor = ((baseColorIndex ?? 0) + i) % 4;
    summaries.push({
      id: workerId,
      name: raw.name,
      targetId: scope.kind === "subtree" ? scope.elementId : undefined,
      pageId: pageRes.page.id,
      isNewElement: scope.kind === "new_slot",
      status: "running",
      stepText: "Queued…",
      steps: [`Scoped to ${raw.name}`],
      colorIndex: workerColor
    });
    prepared.push({
      index: summaryIndex,
      task: {
        id: workerId,
        name: raw.name,
        goal: raw.goal,
        page: pageRes.page,
        scope,
        anchorId: raw.scope.anchorId,
        isNewElement: scope.kind === "new_slot",
        colorIndex: workerColor
      }
    });
  }

  const presenceMap = new Map<string, AgentPresenceItem>();
  const publishAll = () => {
    onSubAgentsChange(summaries.map((s) => ({ ...s, steps: [...s.steps] })));
    onPresenceChange([...presenceMap.values()]);
  };
  publishAll();

  const results: Array<Record<string, unknown>> = [];

  const runOne = async (entry: { index: number; task: PreparedSubAgentTask }) => {
    const { index, task } = entry;
    if (signal.aborted) {
      summaries[index] = { ...summaries[index], status: "stopped", stepText: "Stopped" };
      results.push({ name: task.name, ok: false, error: "Aborted" });
      publishAll();
      return;
    }

    const pInfo = presencePointForScope(host.docRef.current, task.scope);
    presenceMap.set(task.id, {
      workerId: task.id,
      sessionId,
      label: task.name,
      pageId: pInfo.pageId,
      ...(pInfo.targetId ? { targetElementId: pInfo.targetId } : {}),
      ...(pInfo.point ? { point: pInfo.point } : {}),
      status: "running",
      colorIndex: task.colorIndex
    });
    summaries[index] = { ...summaries[index], stepText: "Working…" };
    publishAll();

    const workerPrompt = buildSubAgentTaskPrompt(baseDoc, task);
    const selectedIds = new Set<string>(task.scope.kind === "subtree" ? [task.scope.elementId] : []);

    try {
      const res = await runAgentTurn({
        host,
        config,
        strings,
        fileId,
        transcript: { ...createEmptyTranscript(), sessionId: `${sessionId}_${task.id}` },
        cacheKeyOverride: batchCacheKey,
        sharedPrefixMessageIndex: workerPrehydrated.length - 1,
        userPrompt: workerPrompt,
        selectedIds,
        signal,
        runId: task.id,
        scope: task.scope,
        maxRounds: MAX_SUBAGENT_ROUNDS,
        depth: 1,
        tools,
        prehydratedMessages: workerPrehydrated,
        skipDefaultSnapshot: true,
        skipAutoCheck: true,
        disableCapturePreview: true,
        onUpdate: (partial) => {
          const runningStep = partial.traces.find((t) => t.status === "running");
          const stepLabel = runningStep
            ? strings.workingTool(runningStep.tool)
            : partial.live?.streamingTool
              ? strings.workingTool(partial.live.streamingTool)
              : "Working…";
          const completedSteps = partial.traces
            .filter((t) => t.status !== "running")
            .map((t) => (t.detail ? `${t.tool}: ${t.detail}` : t.tool));
          summaries[index] = {
            ...summaries[index],
            stepText: stepLabel,
            steps: completedSteps.length > 0 ? completedSteps.slice(-6) : summaries[index].steps
          };
          publishAll();
        },
        onDocChange: (nextDoc, touched) => {
          const id = [...touched][0] ?? (task.scope.kind === "subtree" ? task.scope.elementId : undefined);
          if (!id) return;
          const p = nextDoc.pages.find((pg) => pg.id === task.page.id) ?? getActivePage(nextDoc);
          const el = findElementById(p.children ?? [], id);
          const box = el ? elementWorldAABB(el, 0, 0) : null;
          if (el && box) {
            presenceMap.set(task.id, {
              workerId: task.id,
              sessionId,
              label: task.name,
              pageId: p.id,
              targetElementId: el.id,
              point: { x: box.x + box.width * 0.5, y: box.y + box.height * 0.4 },
              status: "running",
              colorIndex: task.colorIndex
            });
            publishAll();
          }
        }
      });

      const addedFrame = res.scopedReceipt?.added
        .filter((a) => a.node.type === "frame")
        .sort((a, b) => (b.node.width ?? 0) * (b.node.height ?? 0) - (a.node.width ?? 0) * (a.node.height ?? 0))[0];
      const resolvedTargetId =
        task.scope.kind === "subtree"
          ? task.scope.elementId
          : addedFrame?.node.id ?? res.scopedReceipt?.added[0]?.node.id ?? res.diff?.elements.added[0]?.id;

      if (res.scopedReceipt) {
        if (task.isNewElement && resolvedTargetId) {
          res.scopedReceipt.targetId = resolvedTargetId;
          res.scopedReceipt.isNewElement = true;
        }
        onRegisterReceipt(res.scopedReceipt);
      }

      const ok = !res.error && !res.aborted;
      summaries[index] = {
        ...summaries[index],
        targetId: resolvedTargetId ?? summaries[index].targetId,
        status: res.aborted ? "stopped" : res.error ? "error" : "done",
        stepText: res.aborted ? "Stopped" : res.error ? "Error" : "Done",
        summary: res.assistantText,
        ...(res.error ? { error: res.error } : {}),
        ...(res.receipt ? { receipt: res.receipt } : {}),
        usage: res.usage,
        ...(res.scopedReceipt ? { scopedReceiptId: res.scopedReceipt.id } : {})
      };
      results.push({
        name: task.name,
        ok,
        ...(resolvedTargetId ? { targetId: resolvedTargetId } : {}),
        summary: res.assistantText,
        added: res.receipt?.added ?? 0,
        modified: res.receipt?.modified ?? 0,
        removed: res.receipt?.removed ?? 0,
        ...(res.receipt?.check ? { checkErrors: res.receipt.check.errorCount } : {}),
        ...(res.error ? { error: res.error } : {})
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      summaries[index] = {
        ...summaries[index],
        status: "error",
        stepText: "Error",
        error: msg
      };
      results.push({ name: task.name, ok: false, error: msg });
    } finally {
      presenceMap.delete(task.id);
      leaseManager.release(task.id);
      publishAll();
    }
  };

  try {
    let cursor = 0;
    const laneCount = Math.min(MAX_CONCURRENT_SUBAGENTS, prepared.length);
    const lanes = Array.from({ length: laneCount }, async () => {
      while (cursor < prepared.length) {
        const next = prepared[cursor];
        cursor += 1;
        await runOne(next);
      }
    });
    await Promise.all(lanes);
  } finally {
    for (const id of acquiredIds) leaseManager.release(id);
    presenceMap.clear();
    onPresenceChange([]);
    execCtx.setDoc(host.docRef.current);
  }

  for (const s of summaries) {
    if (s.status === "error" && !results.some((r) => r.name === s.name)) {
      results.push({ name: s.name, ok: false, error: s.error ?? "Failed" });
    }
  }

  const succeeded = results.filter((r) => r.ok).length;
  const output = JSON.stringify({
    ok: succeeded > 0,
    mode: effectiveMode,
    ...(requestedMode === "fork" && effectiveMode === "spawn" ? { forkFallback: true } : {}),
    total: results.length,
    succeeded,
    failed: results.length - succeeded,
    results
  });
  return { ok: succeeded > 0, output, subAgents: summaries };
}
