export type StoreName = "recovery" | "assets" | "handles" | "meta" | "versions" | "backups";

export interface KVBackend {
  put(store: StoreName, value: unknown): Promise<void>;
  get(store: StoreName, key: string): Promise<unknown | undefined>;
  getAll(store: StoreName): Promise<unknown[]>;
  delete(store: StoreName, key: string): Promise<void>;
  clearStore(store: StoreName): Promise<void>;
  getAllBy?(store: StoreName, index: string, key: string): Promise<unknown[]>;
  putMany?(store: StoreName, values: unknown[]): Promise<void>;
  deleteMany?(store: StoreName, keys: string[]): Promise<void>;
}

const DB_NAME = "fish-autosave";
const DB_VERSION = 4;

export const VERSIONS_BY_DOC = "docKey";
export const BY_FILE = "fileId";

let activeDb: IDBDatabase | null = null;
let pendingOpen: Promise<IDBDatabase> | null = null;
let blockedError: Error | null = null;

function bindDb(db: IDBDatabase): IDBDatabase {
  activeDb = db;
  blockedError = null;
  pendingOpen = null;
  db.onversionchange = () => {
    db.close();
    if (activeDb === db) activeDb = null;
  };
  db.onclose = () => {
    if (activeDb === db) activeDb = null;
  };
  return db;
}

function openExistingVersion(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME);
    req.onsuccess = () => resolve(bindDb(req.result));
    req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
  });
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("indexedDB unavailable in this environment"));
  }
  if (activeDb) return Promise.resolve(activeDb);
  if (blockedError) return Promise.reject(blockedError);
  if (pendingOpen) return pendingOpen;
  pendingOpen = new Promise((resolve, reject) => {
    let settled = false;
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onblocked = () => {
      const err = new Error(`indexedDB upgrade to v${DB_VERSION} is blocked by another tab`);
      blockedError = err;
      pendingOpen = null;
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ["recovery", "assets", "handles", "meta", "versions", "backups"] as StoreName[]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "key" });
      }
      const versions = req.transaction!.objectStore("versions");
      if (!versions.indexNames.contains(VERSIONS_BY_DOC)) {
        versions.createIndex(VERSIONS_BY_DOC, VERSIONS_BY_DOC, { unique: false });
      }
      for (const name of ["recovery", "versions"] as StoreName[]) {
        const os = req.transaction!.objectStore(name);
        if (!os.indexNames.contains(BY_FILE)) os.createIndex(BY_FILE, BY_FILE, { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = bindDb(req.result);
      if (!settled) {
        settled = true;
        resolve(db);
      }
    };
    req.onerror = () => {
      const err = req.error ?? new Error("indexedDB open failed");
      blockedError = null;
      pendingOpen = null;
      if (!settled) {
        settled = true;
        if (err.name === "VersionError") {
          openExistingVersion().then(resolve, reject);
        } else {
          reject(err);
        }
      }
    };
  });
  return pendingOpen;
}

export function resetIdbStateForTests(): void {
  activeDb?.close();
  activeDb = null;
  pendingOpen = null;
  blockedError = null;
}

function tx(db: IDBDatabase, store: StoreName, mode: IDBTransactionMode): IDBObjectStore {
  return db.transaction(store, mode).objectStore(store);
}

export class IdbBackend implements KVBackend {
  async put(store: StoreName, value: unknown): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const os = tx(db, store, "readwrite");
      os.put(value);
      os.transaction.oncomplete = () => resolve();
      os.transaction.onerror = () => reject(os.transaction.error);
    });
  }

  async get(store: StoreName, key: string): Promise<unknown | undefined> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const os = tx(db, store, "readonly");
      const req = os.get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async getAll(store: StoreName): Promise<unknown[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const os = tx(db, store, "readonly");
      const req = os.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async delete(store: StoreName, key: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const os = tx(db, store, "readwrite");
      os.delete(key);
      os.transaction.oncomplete = () => resolve();
      os.transaction.onerror = () => reject(os.transaction.error);
    });
  }

  async clearStore(store: StoreName): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const os = tx(db, store, "readwrite");
      os.clear();
      os.transaction.oncomplete = () => resolve();
      os.transaction.onerror = () => reject(os.transaction.error);
    });
  }

  async getAllBy(store: StoreName, index: string, key: string): Promise<unknown[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const os = tx(db, store, "readonly");
      if (!os.indexNames.contains(index)) {
        const req = os.getAll();
        req.onsuccess = () =>
          resolve((req.result || []).filter((row) => (row as Record<string, unknown>)?.[index] === key));
        req.onerror = () => reject(req.error);
        return;
      }
      const req = os.index(index).getAll(key);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async putMany(store: StoreName, values: unknown[]): Promise<void> {
    if (values.length === 0) return;
    await this.batch(store, values, []);
  }

  async deleteMany(store: StoreName, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.batch(store, [], keys);
  }

  private async batch(store: StoreName, puts: unknown[], deletes: string[]): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(store, "readwrite");
      const os = transaction.objectStore(store);
      for (const row of puts) os.put(row);
      for (const key of deletes) os.delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }
}

export class MemoryBackend implements KVBackend {
  private maps: Record<StoreName, Map<string, unknown>> = {
    recovery: new Map(),
    assets: new Map(),
    handles: new Map(),
    meta: new Map(),
    versions: new Map(),
    backups: new Map()
  };

  async put(store: StoreName, value: unknown): Promise<void> {
    const key = (value as { key: string }).key;
    this.maps[store].set(key, value);
  }

  async get(store: StoreName, key: string): Promise<unknown | undefined> {
    return this.maps[store].get(key);
  }

  async getAll(store: StoreName): Promise<unknown[]> {
    return [...this.maps[store].values()];
  }

  async delete(store: StoreName, key: string): Promise<void> {
    this.maps[store].delete(key);
  }

  async clearStore(store: StoreName): Promise<void> {
    this.maps[store].clear();
  }

  async getAllBy(store: StoreName, index: string, key: string): Promise<unknown[]> {
    return [...this.maps[store].values()].filter(
      (row) => (row as Record<string, unknown>)?.[index] === key
    );
  }

  async putMany(store: StoreName, values: unknown[]): Promise<void> {
    for (const value of values) this.maps[store].set((value as { key: string }).key, value);
  }

  async deleteMany(store: StoreName, keys: string[]): Promise<void> {
    for (const key of keys) this.maps[store].delete(key);
  }
}

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}
