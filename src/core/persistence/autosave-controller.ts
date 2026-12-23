import type { DesignDocument } from "../dsl/types";
import type { RecoveryStore } from "./recovery";
import { computeContentHash, resolveFork, type ForkResolution, type RecoveryRecord } from "./recovery";
import type { AssetStore } from "./assets";
import { toSnapshotAssets, fromSnapshotAssets, hasMissingAssets, type SnapshotDoc } from "./assets";
import { writeBackFile, saveDocAsNewFile, type WritebackPermission } from "./writeback";
import { FILE_CHANGED_REASON } from "./file-stamp";
import {
  applyRetention,
  estimateSize,
  type RetentionPolicy,
  type TimelineStore,
  type VersionKind,
  type VersionRecord
} from "./timeline";
import { DEFAULT_RETENTION } from "./timeline";
import { APP_VERSION } from "../version";
import { normalizeRuntimeDocument } from "../dsl/normalize/runtime-document";
import { t } from "../../i18n";

export type AutosaveStatus =
  | { kind: "local-saving" }
  | { kind: "local-saved"; at: string }
  | { kind: "file-writing" }
  | { kind: "file-saved"; at: string; doc: DesignDocument }
  | { kind: "file-unavailable"; reason: string }
  | { kind: "file-conflict" }
  | { kind: "error"; message: string };

export interface VersionSummary {
  id: string;
  createdAt: string;
  label?: string;
  kind: VersionKind;
  named: boolean;
  sizeBytes: number;
}

export interface AutosaveControllerOptions {
  getDoc: () => DesignDocument;
  subscribe: (cb: (doc: DesignDocument) => void) => () => void;
  recovery: RecoveryStore;
  assets: AssetStore;
  fileId: () => string;
  getFilePayloadHash?: () => string | undefined;
  onStatus?: (status: AutosaveStatus) => void;
  idleMs?: number;
  writebackIdleMs?: number;
  maxWaitMs?: number;
  writebackEnabled?: boolean;
  timeline?: TimelineStore;
  getWritebackDoc?: () => DesignDocument;
  historySubscribe?: (cb: (doc: DesignDocument) => void) => () => void;
  applyDoc?: (doc: DesignDocument) => void;
  retention?: Partial<RetentionPolicy>;
  mergeWindowMs?: number;
  onTimeline?: (versions: VersionSummary[]) => void;
  getComments?: () => unknown;
  isBusy?: () => boolean;
}

export type AutosaveControllerOptionsInput = Partial<AutosaveControllerOptions>;

export class AutosaveController {
  private idleMs: number;
  private writebackIdleMs: number;
  private maxWaitMs: number;
  private writebackEnabled: boolean;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private writebackTimer: ReturnType<typeof setTimeout> | null = null;
  private maxTimer: ReturnType<typeof setTimeout> | null = null;
  private versionTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingRestoreKind = false;
  private unsubscribe: (() => void) | null = null;
  private historyUnsub: (() => void) | null = null;
  private flushing = false;
  private flushQueued = false;
  private writebackQueued = false;
  private lastLocalDoc: DesignDocument | null = null;
  private lastWrittenDoc: DesignDocument | null = null;
  private sidecarRev = 0;
  private localSidecarRev = 0;
  private fileSidecarRev = 0;
  private lastSnapshotAt: string | null = null;
  private queueTail: Promise<void> = Promise.resolve();
  private disposed = false;
  private timeline?: TimelineStore;
  private policy: RetentionPolicy;
  private mergeWindowMs: number;
  private versionSeq = Date.now();
  private versionGate: { docKey: string; auto: boolean; groupStart: number } | null = null;
  private identity: ForkResolution | null = null;
  private identityDocId = "";

  constructor(private opts: AutosaveControllerOptions) {
    this.idleMs = opts.idleMs ?? 2000;
    this.writebackIdleMs = opts.writebackIdleMs ?? 8000;
    this.maxWaitMs = opts.maxWaitMs ?? 30000;
    this.writebackEnabled = opts.writebackEnabled ?? false;
    this.timeline = opts.timeline;
    this.policy = { ...DEFAULT_RETENTION, ...(opts.retention ?? {}) };
    this.mergeWindowMs = opts.mergeWindowMs ?? 5 * 60 * 1000;
  }

  private emit(status: AutosaveStatus) {
    this.opts.onStatus?.(status);
  }

  private runQueued<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queueTail.then(task, task);
    this.queueTail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async ensureIdentity(): Promise<ForkResolution> {
    const fileId = this.opts.fileId();
    if (this.identity && this.identityDocId === fileId) return this.identity;
    const resolved = await resolveFork(
      fileId,
      this.opts.getDoc(),
      this.opts.recovery,
      this.opts.getFilePayloadHash?.()
    );
    this.identity = resolved;
    this.identityDocId = fileId;
    return resolved;
  }

  async ready(): Promise<void> {
    await this.ensureIdentity();
  }

  async noteFileSaved(doc: DesignDocument, payloadHash?: string): Promise<void> {
    this.clearTimers();
    this.writebackQueued = false;
    if (payloadHash) {
      this.lastWrittenDoc = doc;
      this.fileSidecarRev = this.sidecarRev;
    }
    await this.runQueued(async () => {
      await this.persistRecovery(doc);
      this.lastLocalDoc = doc;
      this.localSidecarRev = this.sidecarRev;
      if (payloadHash) {
        await this.anchorToFile(payloadHash);
      }
    });
  }

  private async anchorToFile(payloadHash: string): Promise<void> {
    await this.opts.recovery.setFileContentHash(this.opts.fileId(), payloadHash);
    if (this.identity) this.identity = { ...this.identity, fileContentHash: payloadHash };
  }

  enable(): void {
    if (this.unsubscribe) return;
    this.disposed = false;
    this.unsubscribe = this.opts.subscribe(() => this.schedule());
    if (this.opts.historySubscribe && this.timeline) {
      this.historyUnsub = this.opts.historySubscribe(() => this.scheduleVersion());
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", this.onUnload);
      document.addEventListener("visibilitychange", this.onVisibility);
    }
  }

  disable(): void {
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.historyUnsub?.();
    this.historyUnsub = null;
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", this.onUnload);
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    this.clearTimers();
    this.clearVersionTimer();
    this.writebackQueued = false;
  }

  setWritebackEnabled(enabled: boolean, opts: { flush?: boolean } = {}): void {
    this.writebackEnabled = enabled;
    if (enabled && opts.flush !== false) void this.flush("full");
  }

  async suspendWriteback(): Promise<void> {
    this.writebackEnabled = false;
    await this.flush("full");
  }

  markDirty(): void {
    this.sidecarRev++;
  }

  hasPendingWork(): boolean {
    if (this.flushing || this.flushQueued) return true;
    if (this.idleTimer !== null || this.writebackTimer !== null || this.maxTimer !== null) return true;
    if (this.sidecarRev !== this.localSidecarRev) return true;
    if (!this.writebackEnabled || this.lastWrittenDoc === null) return false;
    return this.lastWrittenDoc !== this.opts.getDoc() || this.sidecarRev !== this.fileSidecarRev;
  }

  isWritebackEnabled(): boolean {
    return this.writebackEnabled;
  }

  private onUnload = (): void => {
    if (!this.hasPendingWork()) return;
    void this.flush("full");
  };

  private onVisibility = (): void => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      if (!this.hasPendingWork()) return;
      void this.flush("full");
      return;
    }
    this.versionGate = null;
  };

  private schedule(): void {
    if (this.disposed) return;
    const doc = this.opts.getDoc();
    if (doc === this.lastLocalDoc && this.sidecarRev === this.localSidecarRev) return;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.onIdleLocalTimer(), this.idleMs);
    if (this.writebackEnabled) {
      if (this.writebackTimer) clearTimeout(this.writebackTimer);
      this.writebackTimer = setTimeout(() => void this.flush("full"), this.writebackIdleMs);
    }
    if (!this.maxTimer) this.maxTimer = setTimeout(() => void this.flush("full"), this.maxWaitMs);
  }

  private onIdleLocalTimer(): void {
    this.idleTimer = null;
    if (this.disposed) return;
    if (this.opts.isBusy?.()) {
      this.idleTimer = setTimeout(() => this.onIdleLocalTimer(), Math.min(this.idleMs, 500));
      return;
    }
    void this.flush("local");
  }

  private clearTimers(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.writebackTimer) clearTimeout(this.writebackTimer);
    if (this.maxTimer) clearTimeout(this.maxTimer);
    this.idleTimer = null;
    this.writebackTimer = null;
    this.maxTimer = null;
  }

  private clearVersionTimer(): void {
    if (this.versionTimer) clearTimeout(this.versionTimer);
    this.versionTimer = null;
  }

  async flushNow(): Promise<void> {
    await this.flush("full");
  }

  private async persistRecovery(doc: DesignDocument): Promise<string> {
    const { docKey, forkId } = await this.ensureIdentity();
    const previous = await this.opts.recovery.load(docKey);
    const { doc: snapshotDoc, hashes } = await toSnapshotAssets(doc, this.opts.assets);
    const record: RecoveryRecord = {
      key: docKey,
      docKey,
      fileId: this.opts.fileId(),
      forkId,
      updatedAt: new Date().toISOString(),
      doc: snapshotDoc,
      assetHashes: hashes,
      docVersion: doc.version,
      appVersion: APP_VERSION,
      contentHash: computeContentHash(doc),
      comments: this.opts.getComments?.()
    };
    await this.opts.recovery.save(record);
    if (!sameHashSet(previous?.assetHashes, hashes)) {
      await this.opts.assets.acquire(hashes);
      if (previous?.assetHashes) await this.opts.assets.release(previous.assetHashes);
    }
    return record.updatedAt;
  }

  private flush(mode: "local" | "full"): Promise<void> {
    if (this.disposed) return this.queueTail;
    if (mode === "full") {
      this.clearTimers();
      this.writebackQueued = true;
    } else if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.flushQueued) return this.queueTail;
    this.flushQueued = true;
    return this.runQueued(async () => {
      this.flushQueued = false;
      const writeback = this.writebackQueued;
      this.writebackQueued = false;
      await this.runFlush(writeback);
    });
  }

  private async runFlush(writeback: boolean): Promise<void> {
    if (this.flushing || this.disposed) return;
    this.flushing = true;
    try {
      const doc = this.opts.getDoc();
      const rev = this.sidecarRev;
      const localStale = doc !== this.lastLocalDoc || rev !== this.localSidecarRev;
      const fileStale = doc !== this.lastWrittenDoc || rev !== this.fileSidecarRev;

      let at = this.lastSnapshotAt;
      const fileOwed = this.writebackEnabled && fileStale;
      if (localStale) {
        if (!fileOwed) this.emit({ kind: "local-saving" });
        try {
          at = await this.persistRecovery(doc);
          this.lastLocalDoc = doc;
          this.localSidecarRev = rev;
          this.lastSnapshotAt = at;
          if (!fileOwed) this.emit({ kind: "local-saved", at });
        } catch (e) {
          if (!fileOwed) throw e;
        }
      }

      const stamp = at ?? new Date().toISOString();

      if (writeback && !this.disposed && this.writebackEnabled && fileStale) {
        this.emit({ kind: "file-writing" });
        const res = await writeBackFile(this.opts.getWritebackDoc?.() ?? doc);
        if (res.ok) {
          if (res.payloadHash) await this.anchorToFile(res.payloadHash).catch(() => undefined);
          this.lastWrittenDoc = doc;
          this.fileSidecarRev = rev;
          this.emit({ kind: "file-saved", at: stamp, doc });
        } else if (res.reason === FILE_CHANGED_REASON) {
          this.writebackEnabled = false;
          this.emit({ kind: "file-conflict" });
        } else {
          this.emit({ kind: "file-unavailable", reason: res.reason ?? "unknown" });
        }
      }
    } catch (e) {
      this.emit({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    } finally {
      this.flushing = false;
    }
  }

  private async rehydrate(snapshot: SnapshotDoc): Promise<DesignDocument> {
    const withAssets = await fromSnapshotAssets(snapshot, this.opts.assets);
    return normalizeRuntimeDocument(withAssets, { preserveUnknown: true }).document;
  }

  async recoveryComments(): Promise<unknown> {
    const { docKey } = await this.ensureIdentity();
    const rec = await this.opts.recovery.load(docKey);
    return rec?.comments;
  }

  async checkRecovery(loadedDoc: DesignDocument): Promise<DesignDocument | undefined> {
    const { docKey } = await this.ensureIdentity();
    const rec = await this.opts.recovery.load(docKey);
    if (!rec) return undefined;
    if (rec.contentHash !== undefined && rec.contentHash === computeContentHash(loadedDoc)) return undefined;
    const restored = await this.rehydrate(rec.doc);
    if (hasMissingAssets(restored) && !hasMissingAssets(loadedDoc)) return undefined;
    if (computeContentHash(restored) === computeContentHash(loadedDoc)) return undefined;
    return restored;
  }

  async discardRecovery(): Promise<void> {
    await this.runQueued(async () => {
      const { docKey } = await this.ensureIdentity();
      const rec = await this.opts.recovery.load(docKey);
      if (rec?.assetHashes) await this.opts.assets.release(rec.assetHashes);
      await this.opts.recovery.clear(docKey);
      this.lastLocalDoc = null;
      this.lastSnapshotAt = null;
    });
  }

  private scheduleVersion(): void {
    if (this.disposed || !this.timeline) return;
    if (this.versionTimer) clearTimeout(this.versionTimer);
    this.versionTimer = setTimeout(() => this.onVersionTimer(), 800);
  }

  private onVersionTimer(): void {
    this.versionTimer = null;
    if (this.disposed || !this.timeline) return;
    if (this.opts.isBusy?.()) {
      this.versionTimer = setTimeout(() => this.onVersionTimer(), 500);
      return;
    }
    void this.commitVersion();
  }

  private takeRestoreKind(): VersionKind {
    if (!this.pendingRestoreKind) return "auto";
    this.pendingRestoreKind = false;
    return "restored";
  }

  commitVersion(opts?: { label?: string; named?: boolean; kind?: VersionKind }): Promise<void> {
    if (!this.timeline || (this.disposed && !opts?.named && !opts?.kind)) return Promise.resolve();
    return this.runQueued(() => this.commitVersionNow(opts));
  }

  private async commitVersionNow(opts?: { label?: string; named?: boolean; kind?: VersionKind }): Promise<void> {
    if (!this.timeline || (this.disposed && !opts?.named && !opts?.kind)) return;
    try {
      const { docKey, forkId } = await this.ensureIdentity();
      const kind: VersionKind = opts?.kind ?? (opts?.named ? "named" : this.takeRestoreKind());
      const named = kind === "named";
      const now = new Date();
      const gate = this.versionGate;
      if (
        kind === "auto" &&
        gate !== null &&
        gate.docKey === docKey &&
        gate.auto &&
        now.getTime() - gate.groupStart < this.mergeWindowMs
      ) {
        return;
      }
      const versions = await this.timeline.list(docKey);
      const last = versions[0];
      const groupStart = last ? Date.parse(last.groupStartedAt ?? last.createdAt) : 0;
      if (
        kind === "auto" &&
        last &&
        last.kind === "auto" &&
        now.getTime() - groupStart < this.mergeWindowMs
      ) {
        this.versionGate = { docKey, auto: true, groupStart };
        return;
      }
      const doc = this.opts.getDoc();
      const { doc: snapDoc, hashes } = await toSnapshotAssets(doc, this.opts.assets);
      const id = `${docKey}#${(this.versionSeq++).toString(36).padStart(8, "0")}`;
      const rec: VersionRecord = {
        id,
        docKey,
        forkId,
        fileId: this.opts.fileId(),
        label: opts?.label,
        kind,
        named,
        createdAt: now.toISOString(),
        groupStartedAt: now.toISOString(),
        doc: snapDoc,
        assetHashes: hashes,
        sizeBytes: 0,
        docVersion: doc.version,
        appVersion: APP_VERSION
      };
      rec.sizeBytes = estimateSize(rec);
      await this.opts.assets.acquire(hashes);
      await this.timeline.put(rec);
      const withNew = [rec, ...versions];
      const removed = await applyRetention(this.timeline, this.opts.assets, docKey, this.policy, withNew);
      const dropped = new Set(removed);
      if (!dropped.has(rec.id)) this.rememberGate(docKey, rec);
      this.notifyVersions(withNew.filter((v) => !dropped.has(v.id)));
    } catch (e) {
      if (this.writebackEnabled && !opts?.named && !opts?.kind) {
        console.warn("FISH: background version snapshot failed:", e);
        return;
      }
      this.emit({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  reclaimAbandonedForks(): Promise<number> {
    return this.runQueued(async () => {
      const { docKey, forkId } = await this.ensureIdentity();
      const fileId = this.opts.fileId();
      const belongsToFile = (key: string) => key === fileId || key.startsWith(`${fileId}#`);
      let removed = 0;

      for (const rec of await this.opts.recovery.allForFile(fileId)) {
        if (rec.docKey === docKey) continue;
        if (!belongsToFile(rec.docKey)) continue;
        if (rec.assetHashes) await this.opts.assets.release(rec.assetHashes);
        await this.opts.recovery.clear(rec.docKey);
        removed++;
      }

      if (this.timeline) {
        for (const v of await this.timeline.allForFile(fileId)) {
          if (v.docKey === docKey) continue;
          if (!belongsToFile(v.docKey)) continue;
          if (v.named) {
            await this.timeline.put({ ...v, docKey, forkId });
            continue;
          }
          await this.timeline.delete(v.id);
          await this.opts.assets.release(v.assetHashes);
          removed++;
        }
      }
      this.versionGate = null;
      return removed;
    });
  }

  async listVersions(): Promise<VersionSummary[]> {
    if (!this.timeline) return [];
    const { docKey } = await this.ensureIdentity();
    const versions = await this.timeline.list(docKey);
    this.rememberGate(docKey, versions[0]);
    return versions.map(toSummary);
  }

  private rememberGate(docKey: string, newest: VersionRecord | undefined): void {
    this.versionGate = newest
      ? {
          docKey,
          auto: newest.kind === "auto",
          groupStart: Date.parse(newest.groupStartedAt ?? newest.createdAt)
        }
      : null;
  }

  restoreVersion(id: string): Promise<boolean> {
    if (!this.timeline || !this.opts.applyDoc) return Promise.resolve(false);
    return this.runQueued(async () => {
      if (!this.timeline || !this.opts.applyDoc) return false;
      const rec = await this.timeline.get(id);
      if (!rec) return false;
      const restored = await this.rehydrate(rec.doc);
      if (hasMissingAssets(restored)) {
        this.emit({ kind: "error", message: t("history.missingAssets") });
        return false;
      }
      await this.commitVersionNow({ label: t("history.beforeRestore"), kind: "pre-restore" });
      this.pendingRestoreKind = true;
      this.opts.applyDoc(restored);
      return true;
    });
  }

  async previewVersion(id: string): Promise<DesignDocument | null> {
    if (!this.timeline) return null;
    const rec = await this.timeline.get(id);
    if (!rec) return null;
    const doc = await this.rehydrate(rec.doc);
    if (hasMissingAssets(doc)) {
      this.emit({ kind: "error", message: t("history.missingAssets") });
      return null;
    }
    return doc;
  }

  nameVersion(id: string, label: string): Promise<void> {
    if (!this.timeline) return Promise.resolve();
    return this.runQueued(async () => {
      if (!this.timeline) return;
      const rec = await this.timeline.get(id);
      if (!rec) return;
      await this.timeline.put({ ...rec, kind: "named", named: true, label });
      await this.notifyTimeline(rec.docKey);
    });
  }

  deleteVersion(id: string): Promise<void> {
    if (!this.timeline) return Promise.resolve();
    return this.runQueued(async () => {
      if (!this.timeline) return;
      const rec = await this.timeline.get(id);
      if (!rec || rec.named) return;
      await this.timeline.delete(id);
      await this.opts.assets.release(rec.assetHashes);
      await this.notifyTimeline(rec.docKey);
    });
  }

  async exportVersion(id: string): Promise<{ ok: boolean; reason?: string }> {
    if (!this.timeline) return { ok: false, reason: "no-timeline" };
    const rec = await this.timeline.get(id);
    if (!rec) return { ok: false, reason: "not-found" };
    const doc = await this.rehydrate(rec.doc);
    const name = rec.label ? `${rec.label}.fish.html` : `version-${rec.createdAt.slice(0, 10)}.fish.html`;
    return saveDocAsNewFile(doc, name, undefined, { freshFileId: true });
  }

  private notifyVersions(versions: VersionRecord[]): void {
    this.opts.onTimeline?.(versions.map(toSummary));
  }

  private async notifyTimeline(docKey: string): Promise<void> {
    const versions = await this.timeline?.list(docKey);
    if (!versions) return;
    this.rememberGate(docKey, versions[0]);
    if (this.opts.onTimeline) this.notifyVersions(versions);
  }
}

function toSummary(v: VersionRecord): VersionSummary {
  return {
    id: v.id,
    createdAt: v.createdAt,
    label: v.label,
    kind: v.kind,
    named: v.named,
    sizeBytes: v.sizeBytes
  };
}

function sameHashSet(a: string[] | undefined, b: string[]): boolean {
  if (!a || a.length !== b.length) return false;
  const sorted = [...b].sort();
  const prev = [...a].sort();
  for (let i = 0; i < sorted.length; i++) if (prev[i] !== sorted[i]) return false;
  return true;
}

export type { WritebackPermission };
