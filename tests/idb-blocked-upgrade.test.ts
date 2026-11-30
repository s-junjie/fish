import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignDocument } from "../src/core/dsl/types";
import { IdbBackend, resetIdbStateForTests, type KVBackend } from "../src/core/persistence/backend";
import { AutosaveController, type AutosaveStatus } from "../src/core/persistence/autosave-controller";
import { createRecoveryStore } from "../src/core/persistence/recovery";
import { createAssetStore } from "../src/core/persistence/assets";
import { clearFileHandle, setFileHandle } from "../src/core/data-bridge";
import { stubDocument } from "./helpers/fake-document";

function makeDoc(name: string): DesignDocument {
  return {
    docId: "fish_test",
    id: "doc_x",
    version: "0.1",
    name,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    canvas: { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#000" } },
    pages: [
      {
        id: "page_1",
        name: "Page 1",
        canvas: { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#000" } },
        children: [{ id: "r1", type: "rect", x: 0, y: 0, width: 10, height: 10 }]
      }
    ],
    activePageId: "page_1",
    assets: []
  } as unknown as DesignDocument;
}

function makeFakeDb(stored: Map<string, unknown>) {
  let closed = false;
  const db: any = {
    objectStoreNames: { contains: () => true },
    onversionchange: null as ((ev: Event) => void) | null,
    onclose: null as ((ev: Event) => void) | null,
    get isClosed() {
      return closed;
    },
    close: () => {
      closed = true;
    },
    transaction: (_store: string, _mode: string) => {
      const tx: any = {
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        error: null,
        objectStore: () => ({
          transaction: tx,
          put: (value: { key: string }) => {
            stored.set(value.key, value);
            queueMicrotask(() => tx.oncomplete?.());
          },
          get: (key: string) => {
            const req: any = {
              result: stored.get(key),
              error: null,
              onsuccess: null as (() => void) | null,
              onerror: null as (() => void) | null
            };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          }
        })
      };
      return tx;
    }
  };
  return db;
}

describe("IdbBackend blocked upgrade & versionchange lifecycle", () => {
  const realIndexedDb = (globalThis as any).indexedDB;

  beforeEach(() => {
    resetIdbStateForTests();
  });

  afterEach(() => {
    resetIdbStateForTests();
    (globalThis as any).indexedDB = realIndexedDb;
  });

  it("closes and drops the cached DB on versionchange so subsequent ops reopen", async () => {
    const stored = new Map<string, unknown>([["k1", { key: "k1", value: 1 }]]);
    const openedDbs: any[] = [];
    (globalThis as any).indexedDB = {
      open: vi.fn(() => {
        const db = makeFakeDb(stored);
        openedDbs.push(db);
        const req: any = {
          result: db,
          error: null,
          onblocked: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      })
    };

    const backend = new IdbBackend();
    expect(await backend.get("handles", "k1")).toEqual({ key: "k1", value: 1 });
    expect(openedDbs).toHaveLength(1);

    openedDbs[0].onversionchange?.(new Event("versionchange"));
    expect(openedDbs[0].isClosed).toBe(true);

    expect(await backend.get("handles", "k1")).toEqual({ key: "k1", value: 1 });
    expect(openedDbs).toHaveLength(2);
  });

  it("rejects immediately while blocked without queuing another open(), then recovers on onsuccess", async () => {
    const stored = new Map<string, unknown>();
    const openCalls: Array<{ name: string; version?: number }> = [];
    let pendingReq: any = null;
    const db = makeFakeDb(stored);

    (globalThis as any).indexedDB = {
      open: vi.fn((name: string, version?: number) => {
        openCalls.push({ name, version });
        const req: any = {
          result: db,
          error: null,
          onblocked: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null
        };
        pendingReq = req;
        queueMicrotask(() => req.onblocked?.());
        return req;
      })
    };

    const backend = new IdbBackend();
    await expect(backend.get("handles", "k1")).rejects.toThrow("blocked by another tab");
    await expect(backend.put("handles", { key: "k1", v: 2 })).rejects.toThrow("blocked by another tab");
    expect(openCalls).toHaveLength(1);

    pendingReq.onsuccess?.();
    await expect(backend.put("handles", { key: "k1", v: 2 })).resolves.toBeUndefined();
    expect(await backend.get("handles", "k1")).toEqual({ key: "k1", v: 2 });
    expect(openCalls).toHaveLength(1);
  });

  it("falls back to opening the existing version when VersionError occurs", async () => {
    const stored = new Map<string, unknown>([["k1", { key: "k1", ok: true }]]);
    const openCalls: Array<{ name: string; version?: number }> = [];
    const db = makeFakeDb(stored);

    (globalThis as any).indexedDB = {
      open: vi.fn((name: string, version?: number) => {
        openCalls.push({ name, version });
        const req: any = {
          result: db,
          error: version !== undefined ? Object.assign(new Error("version too low"), { name: "VersionError" }) : null,
          onblocked: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null
        };
        queueMicrotask(() => {
          if (version !== undefined) req.onerror?.();
          else req.onsuccess?.();
        });
        return req;
      })
    };

    const backend = new IdbBackend();
    expect(await backend.get("handles", "k1")).toEqual({ key: "k1", ok: true });
    expect(openCalls).toEqual([
      { name: "fish-autosave", version: 4 },
      { name: "fish-autosave", version: undefined }
    ]);
  });
});

describe("AutosaveController resilience when local backend fails", () => {
  const failingBackend: KVBackend = {
    put: async () => {
      throw new Error("indexedDB upgrade to v4 is blocked by another tab");
    },
    get: async () => {
      throw new Error("indexedDB upgrade to v4 is blocked by another tab");
    },
    getAll: async () => {
      throw new Error("indexedDB upgrade to v4 is blocked by another tab");
    },
    delete: async () => {
      throw new Error("indexedDB upgrade to v4 is blocked by another tab");
    },
    clearStore: async () => {
      throw new Error("indexedDB upgrade to v4 is blocked by another tab");
    }
  };

  let restoreDocument: () => void;

  beforeEach(() => {
    restoreDocument = stubDocument();
    clearFileHandle();
  });

  afterEach(() => {
    clearFileHandle();
    restoreDocument();
  });

  function fakeGrantedHandle(onWrite: () => void) {
    return {
      name: "design.fish.html",
      queryPermission: async () => "granted" as const,
      requestPermission: async () => "granted" as const,
      getFile: async () => ({ text: async () => "" }),
      createWritable: async () => ({
        write: async () => {
          onWrite();
        },
        truncate: async () => undefined,
        close: async () => undefined
      })
    };
  }

  it("writes to the file and emits file-saved with writebackEnabled: true even when recovery backend throws", async () => {
    let writes = 0;
    setFileHandle(fakeGrantedHandle(() => writes++));
    const statuses: AutosaveStatus[] = [];
    const doc = makeDoc("A");

    const controller = new AutosaveController({
      getDoc: () => doc,
      subscribe: () => () => undefined,
      recovery: createRecoveryStore(failingBackend),
      assets: createAssetStore(failingBackend),
      fileId: () => "fish_test",
      writebackEnabled: true,
      onStatus: (s) => statuses.push(s)
    });

    await controller.flushNow();

    expect(writes).toBe(1);
    expect(statuses.some((s) => s.kind === "file-saved")).toBe(true);
    expect(statuses.some((s) => s.kind === "error")).toBe(false);
  });

  it("still emits error on flushNow when writebackEnabled is false and recovery backend throws", async () => {
    const statuses: AutosaveStatus[] = [];
    const doc = makeDoc("A");

    const controller = new AutosaveController({
      getDoc: () => doc,
      subscribe: () => () => undefined,
      recovery: createRecoveryStore(failingBackend),
      assets: createAssetStore(failingBackend),
      fileId: () => "fish_test",
      writebackEnabled: false,
      onStatus: (s) => statuses.push(s)
    });

    await controller.flushNow();

    expect(statuses.some((s) => s.kind === "error")).toBe(true);
  });

  it("records lastWrittenDoc in noteFileSaved even when recovery backend throws", async () => {
    let writes = 0;
    setFileHandle(fakeGrantedHandle(() => writes++));
    const doc = makeDoc("A");

    const controller = new AutosaveController({
      getDoc: () => doc,
      subscribe: () => () => undefined,
      recovery: createRecoveryStore(failingBackend),
      assets: createAssetStore(failingBackend),
      fileId: () => "fish_test",
      writebackEnabled: true
    });

    await expect(controller.noteFileSaved(doc, "hash-of-A")).rejects.toThrow("blocked by another tab");
    await controller.flushNow();
    expect(writes).toBe(0);
  });

  it("suppresses error emission on background commitVersion when writebackEnabled is true", async () => {
    const { createTimelineStore } = await import("../src/core/persistence/timeline");
    const statuses: AutosaveStatus[] = [];
    const doc = makeDoc("A");

    const controller = new AutosaveController({
      getDoc: () => doc,
      subscribe: () => () => undefined,
      recovery: createRecoveryStore(failingBackend),
      assets: createAssetStore(failingBackend),
      timeline: createTimelineStore(failingBackend),
      fileId: () => "fish_test",
      writebackEnabled: true,
      onStatus: (s) => statuses.push(s)
    });

    await controller.commitVersion();
    expect(statuses.some((s) => s.kind === "error")).toBe(false);
  });
});

describe("restoreWritebackOnBoot when loadHandle rejects", () => {
  const realIndexedDb = (globalThis as any).indexedDB;

  afterEach(() => {
    vi.resetModules();
    (globalThis as any).indexedDB = realIndexedDb;
  });

  it("still enables the controller and shows Grant Access when IDB is blocked on boot", async () => {
    vi.resetModules();
    (globalThis as any).indexedDB = {
      open: vi.fn(() => {
        const req: any = {
          onblocked: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null
        };
        queueMicrotask(() => req.onblocked?.());
        return req;
      })
    };

    const { restoreWritebackOnBoot } = await import("../src/ui/hooks/file-writeback-boot");
    const enable = vi.fn();
    const setShowActivateAutosave = vi.fn();
    const setWritebackTarget = vi.fn();
    const doc = makeDoc("A");

    restoreWritebackOnBoot({
      store: { getDoc: () => doc } as any,
      controller: { enable, isWritebackEnabled: () => false } as any,
      openedDocName: undefined,
      commentsLoaded: undefined,
      hasComments: false,
      latestBaseline: (d) => d,
      armWriteback: () => true,
      setRecoveredComments: vi.fn(),
      setPendingRecovery: vi.fn(),
      setLoadFailed: vi.fn(),
      setAutosaveStatus: vi.fn(),
      setShowActivateAutosave,
      setWritebackTarget
    });

    await vi.waitFor(() => {
      expect(enable).toHaveBeenCalledTimes(1);
      expect(setShowActivateAutosave).toHaveBeenCalledWith(true);
    });
    expect(setWritebackTarget).toHaveBeenCalled();
  });

  it("does not show Grant Access when writeback was already enabled before boot settled", async () => {
    vi.resetModules();
    const { restoreWritebackOnBoot } = await import("../src/ui/hooks/file-writeback-boot");
    const setShowActivateAutosave = vi.fn();
    const doc = makeDoc("A");

    restoreWritebackOnBoot({
      store: { getDoc: () => doc } as any,
      controller: {
        ready: async () => undefined,
        reclaimAbandonedForks: async () => 0,
        enable: vi.fn(),
        checkRecovery: async () => undefined,
        recoveryComments: async () => undefined,
        isWritebackEnabled: () => true
      } as any,
      openedDocName: undefined,
      commentsLoaded: undefined,
      hasComments: false,
      latestBaseline: (d) => d,
      armWriteback: () => true,
      setRecoveredComments: vi.fn(),
      setPendingRecovery: vi.fn(),
      setLoadFailed: vi.fn(),
      setAutosaveStatus: vi.fn(),
      setShowActivateAutosave,
      setWritebackTarget: vi.fn()
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(setShowActivateAutosave).not.toHaveBeenCalled();
  });
});
