import { signal } from "@preact/signals";
import { subscribeAsyncFontLoaded } from "../geometry/text-measure";
import { getFileName } from "../data-bridge";
import { applyDocumentTitle } from "../document-title";
import { AssetRef, CodeModuleDef, DesignDocument, DesignElement, Page, Paint } from "../dsl/types";
import { getActivePage, updateActivePage, updateActivePageElements, adoptTopLevelElements } from "../dsl/document-ops";
import { mapElements } from "../geometry/tree-edit";
import { relayoutDocumentTree } from "../compile";
import { setAmbientChildSizeResolver } from "../layout/context";
import { measureSpan } from "../perf";
import { instanceSizeResolver } from "../interactions/instance-size";
import { propagateMasterSize } from "../interactions/instance-inherit";
import { deepEqual } from "../deep-equal";

export const DEFAULT_HISTORY_LIMIT = 100;

const HEAVY_HISTORY_CHARS = 64 * 1024 * 1024;
const HEAVY_HISTORY_FLOOR = 8;
const HEAVY_HISTORY_FLOOR_MIN = 2;

export type ReadOnlyReason = "history-preview" | "shared-file";

export interface EditorCommand {
  type: string;
  patch: (doc: DesignDocument) => DesignDocument;
recordHistory?: boolean;
}

export interface MutateElementsOptions {
  recordHistory?: boolean;
  relayout?: boolean;
}

export class EditorStore {
  private doc: DesignDocument;
  private past: DesignDocument[] = [];
  private future: DesignDocument[] = [];
  private gestureInitialDoc: DesignDocument | null = null;
  private listeners = new Set<(doc: DesignDocument) => void>();
  readonly revision = signal(0);
  readonly gestureActive = signal(false);
  private historyListeners = new Set<(doc: DesignDocument) => void>();
  private gestureListeners = new Set<() => void>();
  private viewDoc: DesignDocument | null = null;
  private livePreviewDoc: DesignDocument | null = null;
  private readOnlyReason: ReadOnlyReason | null = null;
  private viewListeners = new Set<() => void>();
  private rebaselineListeners = new Set<(prev: DesignDocument, next: DesignDocument) => void>();
  private rebaselined = new WeakMap<DesignDocument, DesignDocument>();
  private readonly historyLimit: number;
  private readonly heavyHistoryChars: number;
  private fontUnsub: (() => void) | null = null;

  constructor(initialDoc: DesignDocument, historyLimit = DEFAULT_HISTORY_LIMIT, heavyHistoryChars = HEAVY_HISTORY_CHARS) {
    this.doc = adoptTopLevelElements(initialDoc);
    this.historyLimit = historyLimit;
    this.heavyHistoryChars = heavyHistoryChars;
    this.publishChildSizeResolver();
    applyDocumentTitle(getFileName(), this.doc.name);
    this.fontUnsub = subscribeAsyncFontLoaded(() => this.rebaselineInitialLayout());
  }

  dispose(): void {
    this.fontUnsub?.();
    this.fontUnsub = null;
  }

private publishChildSizeResolver(): void {
    setAmbientChildSizeResolver(instanceSizeResolver(this.getViewDoc()));
  }

  getDoc(): DesignDocument {
    return this.doc;
  }

  getViewDoc(): DesignDocument {
    return this.viewDoc ?? this.livePreviewDoc ?? this.doc;
  }

  setLivePreviewDoc(doc: DesignDocument | null): void {
    if (this.livePreviewDoc === doc) return;
    this.livePreviewDoc = doc;
    this.publishChildSizeResolver();
    this.notifyView();
  }

isReadOnly(): boolean {
    return this.readOnlyReason !== null || this.viewDoc !== null;
  }

  getReadOnlyReason(): ReadOnlyReason | null {
    return this.readOnlyReason;
  }

onViewChange(listener: () => void): () => void {
    this.viewListeners.add(listener);
    return () => this.viewListeners.delete(listener);
  }

  private notifyView() {
    for (const listener of this.viewListeners) listener();
    this.revision.value += 1;
  }

  setReadOnly(reason: ReadOnlyReason | null): void {
    if (this.readOnlyReason === reason) return;
    this.readOnlyReason = reason;
    this.notifyView();
  }

setViewDoc(doc: DesignDocument | null): void {
    if (this.viewDoc === doc) return;
    this.viewDoc = doc;
    this.publishChildSizeResolver();
    this.notifyView();
  }

private writesRefused(): boolean {
    return this.readOnlyReason !== null || this.viewDoc !== null;
  }

  getActivePage(): Page {
    return getActivePage(this.doc);
  }

  subscribe(listener: (doc: DesignDocument) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

onHistory(listener: (doc: DesignDocument) => void): () => void {
    this.historyListeners.add(listener);
    return () => this.historyListeners.delete(listener);
  }

  private notify() {
    for (const listener of this.listeners) {
      listener(this.doc);
    }
    this.revision.value += 1;
    applyDocumentTitle(getFileName(), this.doc.name);
  }

  private notifyHistory() {
    for (const listener of this.historyListeners) {
      listener(this.doc);
    }
  }

isGestureActive(): boolean {
    return this.gestureInitialDoc !== null;
  }

onGestureChange(listener: () => void): () => void {
    this.gestureListeners.add(listener);
    return () => this.gestureListeners.delete(listener);
  }

  private notifyGesture() {
    for (const listener of this.gestureListeners) listener();
  }

startGesture() {
    if (this.writesRefused()) return;
    if (!this.gestureInitialDoc) {
      this.gestureInitialDoc = this.doc;
      this.gestureActive.value = true;
      this.notifyGesture();
    }
  }

endGesture() {
    if (this.writesRefused()) {
      const had = this.gestureInitialDoc !== null;
      this.gestureInitialDoc = null;
      this.gestureActive.value = false;
      if (had) this.notifyGesture();
      return;
    }
    const initial = this.gestureInitialDoc;
    if (!initial) return;
    this.gestureInitialDoc = null;
    this.gestureActive.value = false;
    this.notifyGesture();
    if (!deepEqual(initial, this.doc)) {
      this.past.push(initial);
      this.trimHistory();
      this.future = [];
      this.notifyHistory();
    }
  }

cancelGesture() {
    if (this.writesRefused()) {
      const had = this.gestureInitialDoc !== null;
      this.gestureInitialDoc = null;
      this.gestureActive.value = false;
      if (had) this.notifyGesture();
      return;
    }
    const initial = this.gestureInitialDoc;
    this.gestureInitialDoc = null;
    this.gestureActive.value = false;
    if (initial) {
      this.doc = initial;
      this.publishChildSizeResolver();
      this.notify();
    }
    if (initial) this.notifyGesture();
  }

dispatch(command: EditorCommand) {
    const nextDoc = command.patch(this.doc);
    this.commit(nextDoc, { skipHistory: command.recordHistory === false });
  }

commit(newDoc: DesignDocument, options?: { skipHistory?: boolean }) {
    if (this.writesRefused()) return;
    let changed = false;
    measureSpan("fish.commit", () => {
const synced = adoptTopLevelElements(propagateMasterSize(this.doc, newDoc));
      changed = synced !== this.doc;
      if (!options?.skipHistory && !deepEqual(synced, this.doc)) {
this.gestureInitialDoc = null;
        this.past.push(this.doc);
        this.trimHistory();
        this.future = [];
        this.notifyHistory();
      }
      this.doc = synced;
      this.publishChildSizeResolver();
    });
if (changed) this.notify();
  }

commitAndEndGesture(nextDoc: DesignDocument) {
    if (this.gestureInitialDoc) {
      this.setTransient(nextDoc);
      this.endGesture();
    } else {
      this.commit(nextDoc);
    }
  }

setTransient(newDoc: DesignDocument) {
    this.commit(newDoc, { skipHistory: true });
  }

touch() {
    this.notify();
  }

updateActivePageElements(
    elements: DesignElement[],
    options?: MutateElementsOptions
  ) {
const finalElements =
      options?.relayout !== false
        ? relayoutDocumentTree(elements, instanceSizeResolver(this.doc))
        : elements;
    const nextDoc = updateActivePageElements(this.doc, finalElements);
    this.commit(nextDoc, { skipHistory: options?.recordHistory === false });
  }

updateActivePage(
    updater: (page: Page) => Partial<Page>,
    options?: { recordHistory?: boolean }
  ) {
    const nextDoc = updateActivePage(this.doc, updater);
    this.commit(nextDoc, { skipHistory: options?.recordHistory === false });
  }

  setPageBackground(background: Paint, options?: { recordHistory?: boolean }) {
    this.updateActivePage(
      (p) => {
        if (!p.canvas) return { background };
        const { background: _legacyBg, ...restCanvas } = p.canvas;
        const hasBounds = restCanvas.width !== undefined || restCanvas.height !== undefined;
        return { background, canvas: hasBounds ? restCanvas : undefined };
      },
      options
    );
  }

onRebaseline(listener: (prev: DesignDocument, next: DesignDocument) => void): () => void {
    this.rebaselineListeners.add(listener);
    return () => this.rebaselineListeners.delete(listener);
  }

resolveBaseline(doc: DesignDocument): DesignDocument {
    let cur = doc;
    while (this.rebaselined.has(cur)) {
      cur = this.rebaselined.get(cur)!;
    }
    return cur;
  }

  rebaselineInitialLayout(): boolean {
    if (this.writesRefused()) return false;
    if (this.canUndo() || this.canRedo() || this.gestureInitialDoc) return false;
    const page = getActivePage(this.doc);
    const elements = relayoutDocumentTree(page.children || [], instanceSizeResolver(this.doc));
if (deepEqual(page.children, elements)) return false;
    const prev = this.doc;
    this.doc = updateActivePageElements(this.doc, elements);
    this.rebaselined.set(prev, this.doc);
    this.publishChildSizeResolver();
    for (const listener of this.rebaselineListeners) listener(prev, this.doc);
    this.notifyView();
    return true;
  }

recordMeasuredTextBounds(
    id: string,
    box: { x: number; y: number; width: number; height: number }
  ): boolean {
    if (this.writesRefused()) return false;
    const prev = this.doc;
    const page = getActivePage(prev);
    let changed = false;
    const nextChildren = mapElements(page.children || [], (el) => {
      if (el.id !== id) return el;
      if (
        Math.abs(box.x - el.x) <= 0.5 &&
        Math.abs(box.y - el.y) <= 0.5 &&
        Math.abs(box.width - el.width) <= 0.5 &&
        Math.abs(box.height - el.height) <= 0.5
      ) {
        return el;
      }
      changed = true;
      return { ...el, ...box };
    });
    if (!changed) return false;
    this.doc = updateActivePageElements(prev, nextChildren);
    this.rebaselined.set(prev, this.doc);
    this.publishChildSizeResolver();
    for (const listener of this.rebaselineListeners) listener(prev, this.doc);
    this.notifyView();
    return true;
  }

  undo(): boolean {
if (this.writesRefused()) return false;
    if (this.past.length === 0) return false;
    const previous = this.past.pop()!;
    this.future.push(this.doc);
    this.doc = previous;
this.publishChildSizeResolver();
    this.notify();
    return true;
  }

  redo(): boolean {
    if (this.writesRefused()) return false;
    if (this.future.length === 0) return false;
    const next = this.future.pop()!;
    this.past.push(this.doc);
    this.doc = next;
    this.publishChildSizeResolver();
    this.notify();
    return true;
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  getPastCount(): number {
    return this.past.length;
  }

  private stepWeight(
    doc: DesignDocument,
    liveAssets: ReadonlySet<AssetRef>,
    liveModules: ReadonlySet<CodeModuleDef>,
    seenAssets?: Set<AssetRef>,
    seenModules?: Set<CodeModuleDef>
  ): { stepChars: number; delta: number } {
    const stepAssets = new Set<AssetRef>();
    const stepModules = new Set<CodeModuleDef>();
    let stepChars = 0;
    let delta = 0;
    for (const asset of doc.assets ?? []) {
      if (!asset.uri || liveAssets.has(asset) || stepAssets.has(asset)) continue;
      stepAssets.add(asset);
      stepChars += asset.uri.length;
      if (seenAssets && !seenAssets.has(asset)) {
        seenAssets.add(asset);
        delta += asset.uri.length;
      }
    }
    for (const mod of doc.codeModules ?? []) {
      if (liveModules.has(mod) || stepModules.has(mod)) continue;
      stepModules.add(mod);
      const len = (mod.source?.length ?? 0) + (mod.compiledJs?.length ?? 0) + (mod.compiledCss?.length ?? 0);
      stepChars += len;
      if (seenModules && !seenModules.has(mod)) {
        seenModules.add(mod);
        delta += len;
      }
    }
    return { stepChars, delta };
  }

  private trimHistory(): void {
    if (this.past.length > this.historyLimit) {
      this.past.splice(0, this.past.length - this.historyLimit);
    }
    if (this.past.length <= HEAVY_HISTORY_FLOOR_MIN) return;

    const liveAssets = new Set<AssetRef>(this.doc.assets ?? []);
    const liveSources = new Set<CodeModuleDef>(this.doc.codeModules ?? []);
    const seenAssets = new Set<AssetRef>();
    const seenSources = new Set<CodeModuleDef>();
    let total = 0;
    let single = 0;

    for (const doc of this.future) {
      const w = this.stepWeight(doc, liveAssets, liveSources, seenAssets, seenSources);
      total += w.delta;
      if (w.stepChars > single) single = w.stepChars;
    }
    for (const doc of this.past) {
      const w = this.stepWeight(doc, liveAssets, liveSources);
      if (w.stepChars > single) single = w.stepChars;
    }

    const floor = single > this.heavyHistoryChars ? HEAVY_HISTORY_FLOOR_MIN : HEAVY_HISTORY_FLOOR;
    if (this.past.length <= floor) return;

    const keepFrom = this.past.length - floor;
    for (let i = this.past.length - 1; i >= keepFrom; i--) {
      total += this.stepWeight(this.past[i], liveAssets, liveSources, seenAssets, seenSources).delta;
    }

    let dropCount = 0;
    for (let i = keepFrom - 1; i >= 0; i--) {
      const w = this.stepWeight(this.past[i], liveAssets, liveSources, seenAssets, seenSources);
      total += w.delta;
      if (total > this.heavyHistoryChars) {
        dropCount = i + 1;
        break;
      }
    }
    if (dropCount > 0) this.past.splice(0, dropCount);
  }

  getFutureCount(): number {
    return this.future.length;
  }
}
