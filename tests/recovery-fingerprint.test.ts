import { describe, expect, it } from "vitest";
import type { AssetRef, DesignDocument } from "../src/core/dsl/types";
import { MemoryBackend } from "../src/core/persistence/backend";
import { computeContentHash, createRecoveryStore } from "../src/core/persistence/recovery";
import { createAssetStore, fromSnapshotAssets, toSnapshotAssets, type AssetStore } from "../src/core/persistence/assets";
import { AutosaveController } from "../src/core/persistence/autosave-controller";
import { normalizeRuntimeDocument } from "../src/core/dsl/normalize/runtime-document";

const canvas = { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#000" } } as const;

function makeDoc(name: string): DesignDocument {
  return {
    id: "doc_x",
    version: "0.1",
    name,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas,
    pages: [
      { id: "page_1", name: "Page 1", canvas, children: [{ id: "r1", type: "rect", x: 0, y: 0, width: 10, height: 10 }] }
    ],
    activePageId: "page_1",
    assets: [{ id: "a1", name: "img", uri: "data:image/png;base64," + "QUFB".repeat(64) }] as AssetRef[],
    codeModules: [{ id: "cm1", name: "Inline", lang: "html", source: "<p>inline</p>" }]
  } as unknown as DesignDocument;
}

function countingAssets(inner: AssetStore) {
  const state = { getMany: 0 };
  const store: AssetStore = {
    put: (ref) => inner.put(ref),
    getMany: (hashes) => {
      state.getMany += 1;
      return inner.getMany(hashes);
    },
    acquire: (hashes) => inner.acquire(hashes),
    release: (hashes) => inner.release(hashes)
  };
  return { store, state };
}

function harness(doc: DesignDocument) {
  const backend = new MemoryBackend();
  const recovery = createRecoveryStore(backend);
  const { store: assets, state } = countingAssets(createAssetStore(backend));
  const controller = new AutosaveController({
    getDoc: () => doc,
    subscribe: () => () => undefined,
    recovery,
    assets,
    fileId: () => "fish_test"
  });
  return { backend, recovery, assets, state, controller };
}

describe("the recovery fingerprint", () => {
  it("stores the hash of the document the snapshot was taken from", async () => {
    const doc = makeDoc("A");
    const { recovery, controller } = harness(doc);
    await controller.ready();
    await controller.flushNow();

    const rec = await recovery.load("fish_test");
    expect(rec!.contentHash).toBe(computeContentHash(doc));
  });

  it("answers an unchanged file without hydrating a single bitmap", async () => {
    const doc = makeDoc("A");
    const { controller, state } = harness(doc);
    await controller.ready();
    await controller.flushNow();

    state.getMany = 0;
    const reloaded = JSON.parse(JSON.stringify(doc)) as DesignDocument;
    expect(await controller.checkRecovery(reloaded)).toBeUndefined();
    expect(state.getMany, "no assets were read").toBe(0);
  });

  it("still offers a snapshot the file does not hold", async () => {
    const doc = makeDoc("A");
    const { controller, state } = harness(doc);
    await controller.ready();
    await controller.flushNow();

    state.getMany = 0;
    const restored = await controller.checkRecovery(makeDoc("EDITED ELSEWHERE"));

    expect(restored).toBeDefined();
    expect(state.getMany).toBeGreaterThan(0);
    expect((restored!.assets?.[0] as AssetRef).uri).toContain("data:image/png");
  });

  it("keeps working for a record written before the field existed", async () => {
    const doc = makeDoc("A");
    const { backend, recovery, controller } = harness(doc);
    await controller.ready();
    await controller.flushNow();

    const rec = await recovery.load("fish_test");
    const { contentHash: _drop, ...legacy } = rec!;
    await backend.put("recovery", legacy);

    expect(await controller.checkRecovery(JSON.parse(JSON.stringify(doc)) as DesignDocument)).toBeUndefined();
  });

  it("hashes a document the same way after a snapshot round trip", async () => {
    const doc = makeDoc("A");
    const assets = createAssetStore(new MemoryBackend());
    const snap = await toSnapshotAssets(doc, assets);
    const restored = normalizeRuntimeDocument(await fromSnapshotAssets(snap.doc, assets), { preserveUnknown: true });

    expect(computeContentHash(restored.document)).toBe(computeContentHash(doc));
  });

  it("detects edits to design-system and document-level metadata fields", async () => {
    const base: DesignDocument = {
      ...makeDoc("A"),
      pages: [
        { id: "page_1", name: "Page 1", canvas, children: [{ id: "r1", type: "rect", x: 0, y: 0, width: 10, height: 10 }] },
        { id: "page_2", name: "Page 2", canvas, children: [] }
      ],
      modes: [{ id: "light", name: "Light" }],
      numberModes: [{ id: "default", name: "Default" }]
    };
    const baseHash = computeContentHash(base);

    const variants: Array<[string, Partial<DesignDocument>]> = [
      ["tokens", { tokens: [{ id: "tok_1", name: "accent", type: "color", value: "#ff0000" }] as DesignDocument["tokens"] }],
      ["styles", { styles: [{ id: "st_1", name: "Primary", styleType: "paint", paints: [{ type: "solid", color: "#ff0000" }] }] as DesignDocument["styles"] }],
      ["modes", { modes: [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }] }],
      ["activeTheme", { activeTheme: "dark" }],
      ["numberModes", { numberModes: [{ id: "default", name: "Default" }, { id: "compact", name: "Compact" }] }],
      ["activeNumberMode", { activeNumberMode: "compact" }],
      ["fonts", { fonts: [{ family: "Inter", weight: 400 }] }],
      ["variables", { variables: { brand: "#ff0000" } }],
      ["activePageId", { activePageId: "page_2" }],
      ["thumbnailNodeId", { thumbnailNodeId: "r1" }]
    ];

    for (const [label, patch] of variants) {
      const edited = { ...base, ...patch } as DesignDocument;
      expect(computeContentHash(edited), label).not.toBe(baseHash);

      const { controller } = harness(edited);
      await controller.ready();
      await controller.flushNow();
      expect(await controller.checkRecovery(base), label).toBeDefined();
    }
  });
});
