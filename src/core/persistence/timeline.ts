import type { KVBackend } from "./backend";
import { BY_FILE, VERSIONS_BY_DOC } from "./backend";
import type { AssetStore, SnapshotDoc } from "./assets";

export type VersionKind = "auto" | "named" | "pre-restore" | "restored";

export interface VersionRecord {
  id: string;
  docKey: string;
  forkId: string;
  fileId: string;
  label?: string;
  kind: VersionKind;
  named: boolean;
  createdAt: string;
  docVersion?: string;
  appVersion?: string;
  groupStartedAt?: string;
  doc: SnapshotDoc;
  assetHashes: string[];
  sizeBytes: number;
}

export interface TimelineStore {
  list(docKey: string): Promise<VersionRecord[]>;
  all(): Promise<VersionRecord[]>;
  allForFile(fileId: string): Promise<VersionRecord[]>;
  get(id: string): Promise<VersionRecord | undefined>;
  put(rec: VersionRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

class KVTimelineStore implements TimelineStore {
  constructor(private backend: KVBackend) {}

  async put(rec: VersionRecord): Promise<void> {
    await this.backend.put("versions", { ...rec, key: rec.id });
  }

  async all(): Promise<VersionRecord[]> {
    return (await this.backend.getAll("versions")) as VersionRecord[];
  }

  async allForFile(fileId: string): Promise<VersionRecord[]> {
    if (!this.backend.getAllBy) {
      return (await this.all()).filter((row) => row.fileId === fileId);
    }
    return (await this.backend.getAllBy("versions", BY_FILE, fileId)) as VersionRecord[];
  }

  async get(id: string): Promise<VersionRecord | undefined> {
    return (await this.backend.get("versions", id)) as VersionRecord | undefined;
  }

  async delete(id: string): Promise<void> {
    await this.backend.delete("versions", id);
  }

  async list(docKey: string): Promise<VersionRecord[]> {
    const rows = this.backend.getAllBy
      ? await this.backend.getAllBy("versions", VERSIONS_BY_DOC, docKey)
      : (await this.backend.getAll("versions")).filter((v) => (v as VersionRecord).docKey === docKey);
    return (rows as VersionRecord[])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }
}

export function createTimelineStore(backend: KVBackend): TimelineStore {
  return new KVTimelineStore(backend);
}
export interface RetentionPolicy {
  keepRecent: number;
  maxVersions: number;
  maxBytes: number;
  thinMs: number;
}

export const DEFAULT_RETENTION: RetentionPolicy = {
  keepRecent: 30,
  maxVersions: 200,
  maxBytes: 8 * 1024 * 1024,
  thinMs: 24 * 60 * 60 * 1000
};

function bucketOf(createdAt: string, thinMs: number): string {
  return Math.floor(Date.parse(createdAt) / thinMs).toString();
}

export async function applyRetention(
  timeline: TimelineStore,
  assets: AssetStore,
  docKey: string,
  policy: RetentionPolicy = DEFAULT_RETENTION,
  versions?: VersionRecord[]
): Promise<string[]> {
  const all = versions ?? (await timeline.list(docKey));
  const named = all.filter((v) => v.named);
  const unnamed = all.filter((v) => !v.named);

  const keep = new Set<string>(named.map((v) => v.id));
  unnamed.forEach((v, i) => {
    if (i < policy.keepRecent) keep.add(v.id);
  });
  const seenBucket = new Set<string>();
  unnamed.forEach((v, i) => {
    if (i < policy.keepRecent) return;
    const b = bucketOf(v.createdAt, policy.thinMs);
    if (!seenBucket.has(b)) {
      seenBucket.add(b);
      keep.add(v.id);
    }
  });

  let retained = all.filter((v) => keep.has(v.id));
  const byAgeAsc = [...retained].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  while (retained.length > policy.maxVersions) {
    const target = byAgeAsc.find((v) => keep.has(v.id) && !v.named);
    if (!target) break;
    keep.delete(target.id);
    retained = retained.filter((r) => r.id !== target.id);
  }
  let totalBytes = retained.reduce((s, v) => s + v.sizeBytes, 0);
  for (const v of byAgeAsc) {
    if (totalBytes <= policy.maxBytes || retained.length <= 1) break;
    if (keep.has(v.id) && !v.named) {
      keep.delete(v.id);
      retained = retained.filter((r) => r.id !== v.id);
      totalBytes -= v.sizeBytes;
    }
  }

  const removed = all.filter((v) => !keep.has(v.id));
  for (const v of removed) {
    await timeline.delete(v.id);
    await assets.release(v.assetHashes);
  }
  return removed.map((v) => v.id);
}

export function estimateSize(rec: Omit<VersionRecord, "sizeBytes">): number {
  return new TextEncoder().encode(JSON.stringify(rec)).length;
}
