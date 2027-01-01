import type { AssetRef, CodeModuleDef, DesignDocument, Page } from "../dsl/types";
import type { KVBackend } from "./backend";
import { objectHash } from "./hash";
import { materializeRef } from "../assets/asset-source";

export type SnapshotDoc = Omit<DesignDocument, "assets" | "codeModules"> & {
  assets?: string[];
  codeModules?: CodeModuleDef[];
  pages: Page[];
};

export const CODE_REF_PREFIX = "fish-code:";
const CODE_BLOB_FIELDS = ["source", "compiledJs", "compiledCss"] as const;

export interface AssetStore {
  put(ref: AssetRef): Promise<string>;
  getMany(hashes: string[]): Promise<(AssetRef | undefined)[]>;
  acquire(hashes: string[]): Promise<void>;
  release(hashes: string[]): Promise<void>;
}

export function hashAsset(ref: AssetRef): string {
  return "a" + objectHash(ref, ref.uri || ref.id || "");
}

interface AssetRow {
  key: string;
  ref: AssetRef;
  refCount: number;
}

interface ResidentRow {
  refCount: number;
  ref: WeakRef<AssetRef>;
}

class KVAssetStore implements AssetStore {
  private resident = new Map<string, ResidentRow | null>();

  constructor(private backend: KVBackend) {}

  private async known(hash: string): Promise<AssetRow | undefined> {
    const cached = this.resident.get(hash);
    if (cached === null) return undefined;
    if (cached) {
      const ref = cached.ref.deref();
      if (ref) return { key: hash, ref, refCount: cached.refCount };
    }
    const row = (await this.backend.get("assets", hash)) as AssetRow | undefined;
    this.remember(hash, row);
    return row;
  }

  private remember(hash: string, row: AssetRow | undefined): void {
    this.resident.set(hash, row ? { refCount: row.refCount, ref: new WeakRef(row.ref) } : null);
  }

  private async write(hash: string, row: AssetRow): Promise<void> {
    this.remember(hash, row);
    await this.backend.put("assets", row);
  }

  async put(ref: AssetRef): Promise<string> {
    const hash = hashAsset(ref);
    const existing = await this.known(hash);
    if (existing && sameStoredRef(existing.ref, ref)) return hash;
    await this.write(hash, { key: hash, ref, refCount: existing ? existing.refCount : 0 });
    return hash;
  }

  async getMany(hashes: string[]): Promise<(AssetRef | undefined)[]> {
    const rows = await Promise.all(
      hashes.map((h) => this.backend.get("assets", h) as Promise<AssetRow | undefined>)
    );
    return rows.map((r) => r?.ref);
  }

  private async flush(puts: AssetRow[], deletes: string[]): Promise<void> {
    if (puts.length === 0 && deletes.length === 0) return;
    if (this.backend.putMany && this.backend.deleteMany) {
      await this.backend.putMany("assets", puts);
      await this.backend.deleteMany("assets", deletes);
      return;
    }
    for (const row of puts) await this.backend.put("assets", row);
    for (const key of deletes) await this.backend.delete("assets", key);
  }

  async acquire(hashes: string[]): Promise<void> {
    const rows = new Map<string, AssetRow>();
    for (const hash of hashes) {
      const existing = rows.get(hash) ?? (await this.known(hash));
      if (!existing) continue;
      const row = { ...existing, refCount: existing.refCount + 1 };
      rows.set(hash, row);
      this.remember(hash, row);
    }
    await this.flush([...rows.values()], []);
  }

  async release(hashes: string[]): Promise<void> {
    const rows = new Map<string, AssetRow>();
    const deleted = new Set<string>();
    for (const hash of hashes) {
      if (deleted.has(hash)) continue;
      const existing = rows.get(hash) ?? (await this.known(hash));
      if (!existing) continue;
      const next = existing.refCount - 1;
      if (next <= 0) {
        rows.delete(hash);
        deleted.add(hash);
        this.resident.delete(hash);
      } else {
        const row = { ...existing, refCount: next };
        rows.set(hash, row);
        this.remember(hash, row);
      }
    }
    await this.flush([...rows.values()], [...deleted]);
  }
}

function sameStoredRef(a: AssetRef, b: AssetRef): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.uri === b.uri &&
      a.name === b.name &&
      a.width === b.width &&
      a.height === b.height &&
      a.duration === b.duration &&
      a.credit?.name === b.credit?.name &&
      a.credit?.url === b.credit?.url)
  );
}

export function createAssetStore(backend: KVBackend): AssetStore {
  return new KVAssetStore(backend);
}

export async function toSnapshotAssets(
  doc: DesignDocument,
  assets: AssetStore
): Promise<{ doc: SnapshotDoc; hashes: string[] }> {
  const bitmapHashes: string[] = [];
  for (const ref of doc.assets ?? []) bitmapHashes.push(await assets.put(await materializeRef(ref)));

  const docs = new Map<string, string>();
  const codeModuleTable: CodeModuleDef[] = [];
  const codeHashes: string[] = [];
  for (const mod of doc.codeModules ?? []) {
    let nextMod = mod;
    for (const field of CODE_BLOB_FIELDS) {
      const text = mod[field];
      if (typeof text !== "string" || !text) continue;
      if (text.startsWith(CODE_REF_PREFIX)) {
        codeHashes.push(text.slice(CODE_REF_PREFIX.length));
        continue;
      }
      let hash = docs.get(text);
      if (!hash) {
        hash = await assets.put({ id: "code", name: `Code ${field}`, uri: text });
        docs.set(text, hash);
      }
      codeHashes.push(hash);
      nextMod = { ...nextMod, [field]: CODE_REF_PREFIX + hash };
    }
    codeModuleTable.push(nextMod);
  }

  return {
    doc: {
      ...doc,
      assets: bitmapHashes,
      ...(codeModuleTable.length > 0 ? { codeModules: codeModuleTable } : {})
    },
    hashes: [...bitmapHashes, ...codeHashes]
  };
}

export async function fromSnapshotAssets(
  doc: SnapshotDoc,
  assets: AssetStore
): Promise<DesignDocument> {
  const bitmapHashes = doc.assets ?? [];
  const rawCodeModules: CodeModuleDef[] = Array.isArray(doc.codeModules)
    ? (doc.codeModules as CodeModuleDef[])
    : [];
  const codeRefStrings: string[] = [];
  for (const mod of rawCodeModules) {
    for (const field of CODE_BLOB_FIELDS) {
      const v = mod[field];
      if (typeof v === "string" && v.startsWith(CODE_REF_PREFIX)) codeRefStrings.push(v);
    }
  }
  const locatorHashes = [
    ...new Set(codeRefStrings.map((s) => s.slice(CODE_REF_PREFIX.length)))
  ];
  const resolved = await assets.getMany([...bitmapHashes, ...locatorHashes]);
  const restored: AssetRef[] = resolved
    .slice(0, bitmapHashes.length)
    .map((r, i) => r ?? { id: `missing_${i}`, name: "Missing asset", uri: "" });

  const docs = new Map<string, string>();
  locatorHashes.forEach((hash, i) => {
    const uri = resolved[bitmapHashes.length + i]?.uri;
    if (uri !== undefined) docs.set(hash, uri);
  });
  const codeModules = rawCodeModules.length
    ? rawCodeModules.map((mod) => {
        let nextMod = mod;
        for (const field of CODE_BLOB_FIELDS) {
          const v = mod[field];
          if (typeof v === "string" && v.startsWith(CODE_REF_PREFIX)) {
            nextMod = { ...nextMod, [field]: docs.get(v.slice(CODE_REF_PREFIX.length)) ?? v };
          }
        }
        return nextMod;
      })
    : undefined;
  return {
    ...doc,
    assets: restored,
    ...(codeModules ? { codeModules } : {})
  } as unknown as DesignDocument;
}

export function hasMissingAssets(doc: DesignDocument): boolean {
  if ((doc.assets ?? []).some((a) => !a.uri)) return true;
  return (doc.codeModules ?? []).some((m) =>
    CODE_BLOB_FIELDS.some((f) => typeof m[f] === "string" && (m[f] as string).startsWith(CODE_REF_PREFIX))
  );
}
