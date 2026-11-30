import { describe, expect, it } from "vitest";
import type { DesignDocument } from "../src/core/dsl/types";
import { MemoryBackend, type KVBackend, type StoreName } from "../src/core/persistence/backend";
import { createRecoveryStore } from "../src/core/persistence/recovery";
import { createAssetStore } from "../src/core/persistence/assets";
import { createTimelineStore } from "../src/core/persistence/timeline";
import { AutosaveController } from "../src/core/persistence/autosave-controller";

const canvas = { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#000" } } as const;

function makeDoc(name: string): DesignDocument {
  return {
    id: "doc_x",
    version: "0.1",
    name,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas,
    pages: [{ id: "page_1", name: "Page 1", canvas, children: [] }],
    activePageId: "page_1"
  } as unknown as DesignDocument;
}

function controllerFor(backend: KVBackend, fileId: string, doc: DesignDocument) {
  const controller = new AutosaveController({
    getDoc: () => doc,
    subscribe: () => () => undefined,
    recovery: createRecoveryStore(backend),
    assets: createAssetStore(backend),
    timeline: createTimelineStore(backend),
    fileId: () => fileId
  });
  return controller;
}

function counting(inner: KVBackend) {
  const state = { getAll: 0, getAllBy: 0 };
  const backend: KVBackend & { getAllBy: NonNullable<KVBackend["getAllBy"]> } = {
    put: (s, v) => inner.put(s, v),
    get: (s, k) => inner.get(s, k),
    getAll: (s: StoreName) => {
      state.getAll += 1;
      return inner.getAll(s);
    },
    getAllBy: (s, i, k) => {
      state.getAllBy += 1;
      return inner.getAllBy!(s, i, k);
    },
    delete: (s, k) => inner.delete(s, k),
    clearStore: (s) => inner.clearStore(s)
  };
  return { backend, state };
}

async function seed(backend: KVBackend, fileId: string, doc: DesignDocument) {
  const controller = controllerFor(backend, fileId, doc);
  await controller.ready();
  await controller.flushNow();
  await controller.commitVersion({ named: true, label: `keep ${fileId}` });
  return controller;
}

describe("reclaiming abandoned forks", () => {
  it("reads only the rows of the file being opened", async () => {
    const inner = new MemoryBackend();
    await seed(inner, "file_a", makeDoc("A"));
    await seed(inner, "file_b", makeDoc("B"));

    const { backend, state } = counting(inner);
    const reopened = controllerFor(backend, "file_a", makeDoc("A EDITED ELSEWHERE"));
    await reopened.ready();
    state.getAll = 0;
    state.getAllBy = 0;

    await reopened.reclaimAbandonedForks();

    expect(state.getAll, "no store was scanned end to end").toBe(0);
    expect(state.getAllBy).toBeGreaterThan(0);
  });

  it("leaves another file's history alone", async () => {
    const backend = new MemoryBackend();
    await seed(backend, "file_a", makeDoc("A"));
    await seed(backend, "file_b", makeDoc("B"));

    const reopened = controllerFor(backend, "file_a", makeDoc("A EDITED ELSEWHERE"));
    await reopened.ready();
    await reopened.reclaimAbandonedForks();

    const rows = await backend.getAll("versions");
    const files = new Set(rows.map((row) => (row as { fileId: string }).fileId));
    expect(files.has("file_b")).toBe(true);
    const recovery = await createRecoveryStore(backend).all();
    expect(recovery).toHaveLength(1);
    expect(recovery[0].fileId).toBe("file_b");
  });

  it("falls back to filtering when the backend has no index", async () => {
    const inner = new MemoryBackend();
    await seed(inner, "file_a", makeDoc("A"));
    await seed(inner, "file_b", makeDoc("B"));

    const plain: KVBackend = {
      put: (s, v) => inner.put(s, v),
      get: (s, k) => inner.get(s, k),
      getAll: (s) => inner.getAll(s),
      delete: (s, k) => inner.delete(s, k),
      clearStore: (s) => inner.clearStore(s)
    };
    const reopened = controllerFor(plain, "file_a", makeDoc("A EDITED ELSEWHERE"));
    await reopened.ready();
    const removed = await reopened.reclaimAbandonedForks();

    expect(removed).toBeGreaterThan(0);
    const recovery = await inner.getAll("recovery");
    expect(recovery).toHaveLength(1);
    expect((recovery[0] as { fileId: string }).fileId).toBe("file_b");
  });
});
