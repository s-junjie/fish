import { signal } from "@preact/signals";
import type { CodeRuntimeError } from "../../core/code/types";
import { registerCodeErrorReader } from "../../core/plugins/host-bridge";

export const codeErrorsSignal = signal<Readonly<Record<string, CodeRuntimeError[]>>>({});
registerCodeErrorReader((codeId) => codeErrorsSignal.peek()[codeId] ?? []);
export const codeCompileMetaSignal = signal<Readonly<Record<string, { durationMs: number; bareImports: string[] }>>>({});

const MAX_ERRORS_PER_MODULE = 8;

export function recordCodeError(err: Omit<CodeRuntimeError, "timestamp">): void {
  const key = err.codeId;
  if (!key) return;
  const entry: CodeRuntimeError = { ...err, timestamp: Date.now() };
  const prev = codeErrorsSignal.peek();
  const list = (prev[key] ?? []).filter(
    (item) => !(item.phase === entry.phase && item.message === entry.message && item.line === entry.line)
  );
  codeErrorsSignal.value = {
    ...prev,
    [key]: [entry, ...list].slice(0, MAX_ERRORS_PER_MODULE)
  };
}

export function clearCodeErrors(codeId: string, phase?: "compile" | "runtime"): void {
  const prev = codeErrorsSignal.peek();
  const list = prev[codeId];
  if (!list || list.length === 0) return;
  const nextList = phase ? list.filter((item) => item.phase !== phase) : [];
  if (nextList.length === list.length) return;
  const next = { ...prev };
  if (nextList.length === 0) delete next[codeId];
  else next[codeId] = nextList;
  codeErrorsSignal.value = next;
}

export function setCodeCompileMeta(codeId: string, durationMs: number, bareImports: string[]): void {
  const prev = codeCompileMetaSignal.peek();
  codeCompileMetaSignal.value = {
    ...prev,
    [codeId]: { durationMs, bareImports }
  };
}

function getMaxLiveCodeFrames(): number {
  if (typeof navigator === "undefined") return 8;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory;
  const coarse =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  if ((typeof mem === "number" && mem <= 4) || coarse) return 4;
  return 8;
}

const lruOrder: string[] = [];

export function touchCodeFrame(elementId: string): void {
  const idx = lruOrder.indexOf(elementId);
  if (idx !== -1) lruOrder.splice(idx, 1);
  lruOrder.unshift(elementId);
}

export function selectLiveCodeFrameIds(
  candidates: readonly { id: string; priority: boolean }[],
  limit = getMaxLiveCodeFrames()
): Set<string> {
  const live = new Set<string>();
  for (const c of candidates) {
    if (c.priority) live.add(c.id);
  }
  if (live.size >= limit) return live;
  const candidateSet = new Set(candidates.map((c) => c.id));
  for (const id of lruOrder) {
    if (live.size >= limit) break;
    if (candidateSet.has(id)) live.add(id);
  }
  for (const c of candidates) {
    if (live.size >= limit) break;
    live.add(c.id);
  }
  return live;
}
