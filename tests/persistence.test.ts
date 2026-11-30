import { describe, it, expect } from "vitest";
import type { DesignDocument, AssetRef, HtmlEmbedElement } from "../src/core/dsl/types";
import { MemoryBackend, type KVBackend, type StoreName } from "../src/core/persistence/backend";
import { createRecoveryStore, resolveFork, computeContentHash } from "../src/core/persistence/recovery";
import {
  createAssetStore,
  toSnapshotAssets,
  fromSnapshotAssets,
  hasMissingAssets,
  SRCDOC_REF_PREFIX,
  type SnapshotDoc
} from "../src/core/persistence/assets";
import { createTimelineStore } from "../src/core/persistence/timeline";
import { AutosaveController, type AutosaveStatus, type AutosaveControllerOptionsInput } from "../src/core/persistence/autosave-controller";
import { clearFileHandle, loadInitialDocument, setFileHandle } from "../src/core/data-bridge";
import { stubDocument } from "./helpers/fake-document";
import { documentToPlainObject, foldHtmlSources } from "../src/core/document-json";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { resolveHtmlSource } from "../src/core/interactions/html-embed-loader";

const asset = { id: "a1", name: "img", uri: "data:image/png;base64,AAAA" } as unknown as AssetRef;

function makeDoc(name: string, withAsset = true): DesignDocument {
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
    assets: withAsset ? [asset] : []
  } as unknown as DesignDocument;
}

function makeHtmlDoc(name: string, html: string, count = 1): DesignDocument {
  const doc = makeDoc(name, false);
  doc.pages[0].children = Array.from({ length: count }, (_, i) => ({
    id: `html_${i}`,
    type: "html",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    srcdoc: html
  })) as unknown as DesignDocument["pages"][number]["children"];
  return doc;
}

function firstSrcdoc(doc: DesignDocument | SnapshotDoc): string | undefined {
  return (doc.pages[0].children[0] as unknown as HtmlEmbedElement).srcdoc;
}

describe("asset content-addressing", () => {
  it("replaces inline assets with hashes and restores them", async () => {
    const backend = new MemoryBackend();
    const assets = createAssetStore(backend);
    const doc = makeDoc("A");

    const { doc: snap } = await toSnapshotAssets(doc, assets);
    expect(Array.isArray(snap.assets)).toBe(true);
    const hashes = snap.assets as unknown as string[];
    expect(typeof hashes[0]).toBe("string");
    expect(hashes[0].startsWith("a")).toBe(true);

    const restored = await fromSnapshotAssets(snap, assets);
    expect((restored.assets?.[0] as AssetRef).uri).toBe("data:image/png;base64,AAAA");
  });

  it("stores each unique asset only once across snapshots (dedup)", async () => {
    const backend = new MemoryBackend();
    const assets = createAssetStore(backend);
    const { doc: snap1 } = await toSnapshotAssets(makeDoc("A"), assets);
    const { doc: snap2 } = await toSnapshotAssets(makeDoc("B"), assets);
    expect((snap1.assets as unknown as string[])[0]).toBe((snap2.assets as unknown as string[])[0]);
    const stored = await backend.getAll("assets");
    expect(stored.length).toBe(1);
  });
});

describe("html srcdoc content-addressing", () => {
  it("keeps the page out of the snapshot and restores it verbatim", async () => {
    const backend = new MemoryBackend();
    const assets = createAssetStore(backend);
    const html = "<!doctype html><p>" + "x".repeat(4096) + "</p>";
    const { doc: snap, hashes } = await toSnapshotAssets(makeHtmlDoc("A", html), assets);

    expect(firstSrcdoc(snap)?.startsWith(SRCDOC_REF_PREFIX)).toBe(true);
    expect(JSON.stringify(snap).length).toBeLessThan(html.length);
    expect(hashes).toHaveLength(1);

    const restored = await fromSnapshotAssets(snap, assets);
    expect(firstSrcdoc(restored)).toBe(html);
    expect(hasMissingAssets(restored)).toBe(false);
  });

  it("shares one row across versions that did not change the embedded page", async () => {
    const backend = new MemoryBackend();
    const assets = createAssetStore(backend);
    const html = "<p>shared</p>";
    const a = await toSnapshotAssets(makeHtmlDoc("A", html), assets);
    const b = await toSnapshotAssets(makeHtmlDoc("B", html), assets);

    expect(firstSrcdoc(a.doc)).toBe(firstSrcdoc(b.doc));
    expect(a.hashes).toEqual(b.hashes);
    expect((await backend.getAll("assets")).length).toBe(1);
  });

  it("claims one ref per layer but writes one row for a shared page", async () => {
    const backend = new MemoryBackend();
    const assets = createAssetStore(backend);
    const html = "<p>shared</p>";
    const { doc: snap, hashes } = await toSnapshotAssets(makeHtmlDoc("A", html, 2), assets);

    expect(hashes).toHaveLength(2);
    expect(hashes[0]).toBe(hashes[1]);
    expect((await backend.getAll("assets")).length).toBe(1);
    const restored = await fromSnapshotAssets(snap, assets);
    expect(firstSrcdoc(restored)).toBe(html);
    expect((restored.pages[0].children[1] as unknown as HtmlEmbedElement).srcdoc).toBe(html);
  });

  it("restores a legacy snapshot whose srcdoc is still literal HTML", async () => {
    const assets = createAssetStore(new MemoryBackend());
    const html = "<p>legacy</p>";
    const legacy = { ...makeHtmlDoc("A", html), assets: [] } as unknown as SnapshotDoc;
    const restored = await fromSnapshotAssets(legacy, assets);

    expect(firstSrcdoc(restored)).toBe(html);
    expect(hasMissingAssets(restored)).toBe(false);
  });

  it("reports an unresolved page instead of restoring a locator as HTML", async () => {
    const backend = new MemoryBackend();
    const assets = createAssetStore(backend);
    const { doc: snap, hashes } = await toSnapshotAssets(makeHtmlDoc("A", "<p>gone</p>"), assets);
    await backend.delete("assets", hashes[0]);

    const restored = await fromSnapshotAssets(snap, assets);
    expect(firstSrcdoc(restored)?.startsWith(SRCDOC_REF_PREFIX)).toBe(true);
    expect(hasMissingAssets(restored)).toBe(true);
  });
});

describe("fork model", () => {
  it("keeps the same fork for identical content", async () => {
    const recovery = createRecoveryStore(new MemoryBackend());
    const a = resolveFork("fish_test", makeDoc("A"), recovery);
    const b = resolveFork("fish_test", makeDoc("A"), recovery);
    expect((await a).forkId).toBe((await b).forkId);
    expect((await a).forked).toBe(false);
  });

  it("opens a new fork when the file was changed by something other than this app", async () => {
    const recovery = createRecoveryStore(new MemoryBackend());
    const first = await resolveFork("fish_test", makeDoc("A"), recovery);
    const diverged = await resolveFork("fish_test", makeDoc("EDITED ELSEWHERE"), recovery);
    expect(diverged.forked).toBe(true);
    expect(diverged.forkId).not.toBe(first.forkId);
    expect(diverged.forkId.startsWith("fish_test#")).toBe(true);
  });

  it("content hash ignores volatile updatedAt", () => {
    const a = makeDoc("A");
    const b = makeDoc("A");
    (b as any).updatedAt = new Date().toISOString();
    expect(computeContentHash(a)).toBe(computeContentHash(b));
  });

  it("content hash ignores a top-level elements array", () => {
    const paged = makeDoc("A");
    const withTopLevel = {
      ...paged,
      elements: paged.pages[0].children
    } as unknown as DesignDocument;
    // The serializer writes `pages[]` only, so a hash that folded in a second
    // array would read every save as a foreign edit.
    expect(computeContentHash(withTopLevel)).toBe(computeContentHash(paged));
  });
});

describe("session identity", () => {
  it("an in-app save moves the fork anchor, so the next boot stays on the same fork", async () => {
    // The regression: the anchor used to be re-derived from the *live* document
    // on every autosave, so any edit forked the history onto a fresh key.
    const backend = new MemoryBackend();
    const recovery = createRecoveryStore(backend);
    const assets = createAssetStore(backend);
    let current = makeDoc("A");
    const controller = new AutosaveController({
      getDoc: () => current,
      subscribe: () => () => undefined,
      recovery,
      assets,
        fileId: () => "fish_test"
    });

    await controller.ready();
    current = makeDoc("B");
    // Cmd+S: the file now holds "B", and the anchor follows the bytes that
    // landed — not the live document, which keeps moving after the save.
    await controller.noteFileSaved(current, "payload-of-B");
    current = makeDoc("C");
    await controller.flushNow(); // an edit made after the save, never written

    const reopened = await resolveFork("fish_test", makeDoc("B"), recovery, "payload-of-B");
    expect(reopened.forked).toBe(false);
    expect(reopened.docKey).toBe("fish_test");
  });

  it("leaves the anchor alone when the save wrote to a different file", async () => {
    // Export writes a new file and never touches the open one, so it has no
    // bytes to anchor to. Moving the anchor to the live document there would
    // make the next boot of the *real* file read as a foreign edit.
    const backend = new MemoryBackend();
    const recovery = createRecoveryStore(backend);
    const controller = new AutosaveController({
      getDoc: () => makeDoc("A"),
      subscribe: () => () => undefined,
      recovery,
      assets: createAssetStore(backend),
      fileId: () => "fish_test",
      getFilePayloadHash: () => "payload-of-A"
    });

    await controller.ready();
    await controller.noteFileSaved(makeDoc("EXPORTED"), undefined);

    const reopened = await resolveFork("fish_test", makeDoc("whatever"), recovery, "payload-of-A");
    expect(reopened.forked).toBe(false);
  });

  it("keeps one fork for a file whose text did not change, whatever the engine makes of it", async () => {
    // The anchor is the file's own text, so a normalizer or layout change that
    // derives a different document from the same file no longer re-identifies
    // it. Deriving the anchor from the document did exactly that, and every
    // existing file forked on the first boot after such a change — taking its
    // history with it.
    const recovery = createRecoveryStore(new MemoryBackend());
    const first = await resolveFork("fish_test", makeDoc("A"), recovery, "payload-of-A");
    const relaided = await resolveFork("fish_test", makeDoc("A LAYOUTED DIFFERENTLY"), recovery, "payload-of-A");
    expect(relaided.forked).toBe(false);
    expect(relaided.forkId).toBe(first.forkId);

    const editedOutside = await resolveFork("fish_test", makeDoc("A"), recovery, "payload-of-B");
    expect(editedOutside.forked).toBe(true);
  });

  it("does not offer recovery for content that was just saved", async () => {
    const backend = new MemoryBackend();
    const recovery = createRecoveryStore(backend);
    const assets = createAssetStore(backend);
    let current = makeDoc("A");
    const controller = new AutosaveController({
      getDoc: () => current,
      subscribe: () => () => undefined,
      recovery,
      assets,
        fileId: () => "fish_test"
    });

    await controller.ready();
    await controller.flushNow();
    current = makeDoc("B");
    await controller.noteFileSaved(current);

    // Without the refreshed snapshot this would hand back the "A" record and
    // silently undo the save the user just made.
    expect(await controller.checkRecovery(makeDoc("B"))).toBeUndefined();
  });
});

function makeController(
  initial: DesignDocument,
  extra: AutosaveControllerOptionsInput = {},
  sharedBackend?: KVBackend
) {
  const backend = sharedBackend ?? new MemoryBackend();
  const recovery = createRecoveryStore(backend);
  const assets = createAssetStore(backend);
  const timeline = createTimelineStore(backend);
  let current = initial;
  let listener: ((d: DesignDocument) => void) | null = null;
  const controller = new AutosaveController({
    getDoc: () => current,
    subscribe: (cb) => {
      listener = cb as (d: DesignDocument) => void;
      return () => {
        listener = null;
      };
    },
    recovery,
    assets,
    timeline,
    fileId: () => "fish_test",
    idleMs: 10,
    maxWaitMs: 1000,
    ...extra
  });
  return {
    backend,
    recovery,
    assets,
    timeline,
    controller,
    /** Mutate the document between calls — see the note on the identity tests. */
    set: (d: DesignDocument) => {
      current = d;
    },
    trigger: () => listener?.(current)
  };
}

describe("autosave controller", () => {
  it("flush persists a deduped snapshot to the recovery store", async () => {
    const doc = makeDoc("A");
    const { recovery, controller } = makeController(doc);
    const statuses: AutosaveStatus[] = [];
    (controller as any).opts.onStatus = (s: AutosaveStatus) => statuses.push(s);

    await controller.flushNow();

    const meta = await recovery.meta("fish_test");
    expect(meta).toBeDefined();
    const rec = await recovery.load(meta!.docKey);
    expect(rec).toBeDefined();
    // assets stored as hashes, not the full inline object
    expect(Array.isArray(rec!.doc.assets)).toBe(true);
    expect(typeof (rec!.doc.assets as unknown as string[])[0]).toBe("string");
    expect(statuses.some((s) => s.kind === "local-saved")).toBe(true);
  });

  it("keeps exactly one recovery row across many edits", async () => {
    // The regression: resolveFork used to run per flush against the live doc, so
    // every edit minted a new docKey and left its own row behind forever.
    const c = makeController(makeDoc("step-0"));
    for (let i = 1; i <= 10; i++) {
      c.set(makeDoc(`step-${i}`));
      await c.controller.flushNow();
    }
    const rows = await c.backend.getAll("recovery");
    expect(rows).toHaveLength(1);
    expect((rows[0] as { key: string }).key).toBe("fish_test");
  });

  it("offers the snapshot only when the file's content differs", async () => {
    const c = makeController(makeDoc("A"));
    await c.controller.flushNow();

    expect(await c.controller.checkRecovery(makeDoc("A"))).toBeUndefined();

    const restored = await c.controller.checkRecovery(makeDoc("B"));
    expect(restored).toBeDefined();
    expect((restored!.assets?.[0] as AssetRef).uri).toBe("data:image/png;base64,AAAA");
  });

  it("carries the comment block in the snapshot and hands it back", async () => {
    // Comments are stored beside the document, so the snapshot has to be given
    // them explicitly: without this a session that only wrote comments recovers
    // the design and silently drops the conversation about it.
    const comments = { version: "0.1", threads: [{ id: "cmt_1", messages: [] }] };
    const c = makeController(makeDoc("A"), { getComments: () => comments });
    await c.controller.flushNow();

    expect(await c.controller.recoveryComments()).toEqual(comments);
  });

  it("reports no comment block for a snapshot written without one", async () => {
    const c = makeController(makeDoc("A"));
    await c.controller.flushNow();
    expect(await c.controller.recoveryComments()).toBeUndefined();
  });

  it("stops offering once the user keeps the file", async () => {
    const c = makeController(makeDoc("A"));
    await c.controller.flushNow();
    await c.controller.discardRecovery();
    expect(await c.controller.checkRecovery(makeDoc("B"))).toBeUndefined();
  });

  it("keeps the snapshot's assets alive across repeated flushes", async () => {
    // The recovery record is overwritten in place, so each flush must re-claim
    // the assets it references — the previous flush released them. Without that
    // claim the second flush takes the shared row's refCount to 0 and deletes
    // it, and the next restore hands the editor a "Missing asset" placeholder,
    // which reads in the UI as an image that suddenly will not display.
    const c = makeController(makeDoc("A"));
    for (let i = 0; i < 4; i++) {
      c.set(makeDoc(`step-${i}`));
      await c.controller.flushNow();
    }

    const meta = await c.recovery.meta("fish_test");
    const rec = await c.recovery.load(meta!.docKey);
    const hashes = rec!.doc.assets as unknown as string[];
    expect((await c.assets.getMany(hashes))[0]).toBeDefined();

    const restored = await fromSnapshotAssets(rec!.doc, c.assets);
    expect((restored.assets?.[0] as AssetRef).uri).toBe("data:image/png;base64,AAAA");
  });

  it("does not delete an asset that a version still owns", async () => {
    // The recovery snapshot and the timeline are two owners of the same asset
    // store; the recovery release must not eat the version's claim.
    const c = makeController(makeDoc("A"));
    await c.controller.commitVersion({ named: true, label: "keep me" });
    for (let i = 0; i < 4; i++) {
      c.set(makeDoc(`step-${i}`));
      await c.controller.flushNow();
    }
    const [version] = await c.timeline.list("fish_test");
    expect((await c.assets.getMany(version.assetHashes))[0]).toBeDefined();
  });

  it("refuses a snapshot whose bitmaps have gone missing", async () => {
    // Reproduces the damage a pre-fix build could leave behind: the recovery
    // record outlives the asset row it points at. Adopting it would blank every
    // image layer AND re-save the placeholders, so the damage would outlive the
    // reload and the file's artwork would be gone for good.
    const c = makeController(makeDoc("A"));
    await c.controller.flushNow();

    const meta = await c.recovery.meta("fish_test");
    const rec = await c.recovery.load(meta!.docKey);
    for (const h of rec!.doc.assets as unknown as string[]) await c.backend.delete("assets", h);

    expect(await c.controller.checkRecovery(makeDoc("B"))).toBeUndefined();
  });

  it("still restores a snapshot for a document that never had bitmaps", async () => {
    // The guard is about protecting a bitmap; with none to protect there is
    // nothing to prefer the file over, so the snapshot keeps winning.
    const c = makeController(makeDoc("A", false));
    await c.controller.flushNow();
    expect(await c.controller.checkRecovery(makeDoc("B", false))).toBeDefined();
  });

  it("refuses to apply a version whose bitmaps have gone missing", async () => {
    const doc = makeDoc("A");
    const applied: DesignDocument[] = [];
    const { backend, controller, timeline } = makeController(doc, {
      applyDoc: (d) => applied.push(d)
    });
    await controller.commitVersion({ label: "v1" });
    const [version] = await timeline.list("fish_test");
    for (const h of version.assetHashes) await backend.delete("assets", h);

    const statuses: AutosaveStatus[] = [];
    (controller as any).opts.onStatus = (s: AutosaveStatus) => statuses.push(s);
    await controller.restoreVersion(version.id);

    expect(applied).toHaveLength(0);
    expect(statuses.some((s) => s.kind === "error")).toBe(true);
    // It bails out before snapshotting, so no "Before restore" entry is added.
    expect(await timeline.list("fish_test")).toHaveLength(1);
  });

  it("reports file-unavailable when writeback is enabled but no handle", async () => {
    const { controller } = makeController(makeDoc("A"), { writebackEnabled: true });
    const statuses: AutosaveStatus[] = [];
    (controller as any).opts.onStatus = (s: AutosaveStatus) => statuses.push(s);
    await controller.flushNow();
    expect(statuses.some((s) => s.kind === "file-unavailable")).toBe(true);
  });

  it("starts a new version once the merge group's window has passed", async () => {
    // The regression: the merge window was measured from `createdAt`, which the
    // merge itself moved forward — so the window slid indefinitely and an entire
    // editing session collapsed into one version. Measuring from the group's
    // start means a long session produces one version per window.
    const c = makeController(makeDoc("s0"), { mergeWindowMs: 600 });
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (let i = 1; i <= 4; i++) {
      c.set(makeDoc(`s${i}`));
      await c.controller.commitVersion();
      await sleep(600);
    }
    const versions = await c.timeline.list("fish_test");
    expect(versions.length).toBeGreaterThanOrEqual(2);
  });

  it("answers the merge window from memory instead of re-reading the history", async () => {
    // The window is decided by the record that opened it, so re-deriving it from
    // the store once per edit read every version of the document — each carrying
    // its whole snapshot — to conclude that nothing should be recorded.
    let versionReads = 0;
    const inner = new MemoryBackend();
    const counting: KVBackend = {
      put: (s2, v) => inner.put(s2, v),
      get: (s2, k) => inner.get(s2, k),
      getAll: (s2) => {
        if (s2 === "versions") versionReads++;
        return inner.getAll(s2);
      },
      getAllBy: (s2, i, k) => {
        if (s2 === "versions") versionReads++;
        return inner.getAllBy!(s2, i, k);
      },
      delete: (s2, k) => inner.delete(s2, k),
      clearStore: (s2) => inner.clearStore(s2)
    };
    const c = makeController(makeDoc("s0"), { mergeWindowMs: 60_000 }, counting);
    await c.controller.commitVersion();
    const afterFirst = versionReads;

    for (let i = 1; i <= 4; i++) {
      c.set(makeDoc(`s${i}`));
      await c.controller.commitVersion();
    }

    expect(versionReads, "the burst never went back to the store").toBe(afterFirst);
    expect(await c.timeline.list("fish_test")).toHaveLength(1);
  });

  it("records again after a named version, inside the same window", async () => {
    // The gate is refreshed by the read a name/delete already performs, and a
    // named record is not one the window may collapse into — so the next edit
    // still gets a record of its own.
    const c = makeController(makeDoc("s0"), { mergeWindowMs: 60_000 });
    await c.controller.commitVersion();
    await c.controller.commitVersion({ named: true, label: "Keeper" });
    c.set(makeDoc("s1"));
    await c.controller.commitVersion();

    const versions = await c.timeline.list("fish_test");
    expect(versions.filter((v) => v.kind === "auto")).toHaveLength(2);
  });

  it("does not postpone the max-wait flush while changes keep arriving", async () => {
    // `maxWait` means "at most this long since the last flush". Re-arming it on
    // every change turned it into "this long since the last change", so a user
    // typing continuously was never persisted.
    const c = makeController(makeDoc("s0"), { idleMs: 5000, maxWaitMs: 100 });
    c.controller.enable();
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (let i = 1; i <= 6; i++) {
      c.set(makeDoc(`s${i}`));
      c.trigger();
      await sleep(40);
    }
    await sleep(50);
    expect(await c.recovery.meta("fish_test")).toBeDefined();
    c.controller.disable();
  });

  it("frees the snapshot's assets when the user keeps the file, across sessions", async () => {
    // The recovery record is what owns the assets; releasing a field that tracks
    // "the last set this session wrote" released nothing at boot, so the refcount
    // ratcheted up once per session and the bitmaps were never reclaimed.
    const backend = new MemoryBackend();
    const first = makeController(makeDoc("A"), {}, backend);
    await first.controller.flushNow();
    expect((await backend.getAll("assets")).length).toBe(1);

    const second = makeController(makeDoc("A"), {}, backend);
    await second.controller.ready();
    await second.controller.discardRecovery();

    expect((await backend.getAll("assets")).length).toBe(0);
    expect(await backend.getAll("recovery")).toHaveLength(0);
  });

  it("keeps auto-saving after a storage failure", async () => {
    // A blocked IndexedDB upgrade left the open request pending forever, so the
    // snapshot await never returned and `flushing` stayed true — every later
    // flush then returned early and auto-saving was over for the session, with
    // nothing on screen to say so. Releasing the flag is what makes the failure
    // survivable, and not caching a failed open is what lets the next edit retry.
    const inner = new MemoryBackend();
    let storageBlocked = false;
    const flaky: KVBackend = {
      put: async (store: StoreName, value: unknown) => {
        if (storageBlocked) throw new Error("indexedDB upgrade is blocked by another tab");
        return inner.put(store, value);
      },
      get: (s2, k) => inner.get(s2, k),
      getAll: (s2) => inner.getAll(s2),
      delete: (s2, k) => inner.delete(s2, k),
      clearStore: (s2) => inner.clearStore(s2)
    };
    const controller = new AutosaveController({
      getDoc: () => makeDoc("A"),
      subscribe: () => () => undefined,
      recovery: createRecoveryStore(flaky),
      assets: createAssetStore(flaky),
      timeline: createTimelineStore(flaky),
      fileId: () => "fish_test"
    });

    await controller.ready();
    storageBlocked = true;
    await controller.flushNow();
    expect(await inner.getAll("recovery"), "the failed flush wrote nothing").toHaveLength(0);

    storageBlocked = false;
    await controller.flushNow();
    expect(await inner.getAll("recovery"), "the next flush retried and landed").toHaveLength(1);
  });

  it("reclaims the rows left behind by abandoned forks", async () => {
    // A fork fires when the file is changed by something other than this app.
    // Its rows are keyed by the new fork, so without this the previous fork's
    // snapshot and versions stay forever — invisible to retention, which only
    // ever looks at the current key, and holding their assets ref-counted.
    const backend = new MemoryBackend();
    const before = makeController(makeDoc("A"), {}, backend);
    await before.controller.ready();
    await before.controller.flushNow();
    await before.controller.commitVersion({ named: false });
    expect(await backend.getAll("recovery")).toHaveLength(1);

    const after = makeController(makeDoc("B"), {}, backend);
    await after.controller.ready();
    const removed = await after.controller.reclaimAbandonedForks();

    expect(removed).toBeGreaterThan(0);
    expect(await backend.getAll("recovery")).toHaveLength(0);
    expect(await backend.getAll("versions")).toHaveLength(0);
    expect((await backend.getAll("assets")).length).toBe(0);
  });

  it("carries a named version across the fork instead of destroying it", async () => {
    // A named version is a deliberate act and the promise is that it is never
    // auto-pruned (`applyRetention`). Deleting it during reclamation broke that
    // promise on every fork — and an engine change alone was enough to fork, so
    // a routine layout tweak used to wipe the user's named versions.
    const backend = new MemoryBackend();
    const before = makeController(makeDoc("A"), {}, backend);
    await before.controller.ready();
    await before.controller.flushNow();
    await before.controller.commitVersion({ named: true, label: "Keeper" });

    const after = makeController(makeDoc("B"), {}, backend);
    await after.controller.ready();
    await after.controller.reclaimAbandonedForks();

    const versions = await backend.getAll("versions");
    expect(versions).toHaveLength(1);
    expect((versions[0] as { label?: string }).label).toBe("Keeper");
    // Reachable from the UI: `listVersions` only ever reads the current fork's
    // key, so a version that shows up here has been re-keyed. Preserved but
    // unreachable would be just as lost.
    expect(await after.controller.listVersions()).toHaveLength(1);
    // Still owns its bitmap: re-keying is a move, not a delete.
    expect((await backend.getAll("assets")).length).toBeGreaterThan(0);
  });

  it("schedules a flush on document change (debounced)", async () => {
    const { recovery, controller, trigger } = makeController(makeDoc("A"));
    controller.enable();
    trigger();
    expect(await recovery.meta("fish_test")).toBeUndefined();
    await new Promise((r) => setTimeout(r, 40));
    expect(await recovery.meta("fish_test")).toBeDefined();
    controller.disable();
  });
});

describe("write-back serialisation", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  function fakeWriteHandle(onWrite: () => void): any {
    return {
      name: "fish_test.fish.html",
      queryPermission: async () => "granted",
      requestPermission: async () => "granted",
      getFile: async () => ({ text: async () => "<html>PREVIOUS</html>" }),
      createWritable: async () => ({
        write: async () => {
          onWrite();
        },
        close: async () => undefined
      })
    };
  }

  it("does not write the file a second time when enabling write-back follows an explicit save", async () => {
    // `noteFileSaved` already refreshed the snapshot; `setWritebackEnabled(true)`
    // used to flush unconditionally, serialising and writing the same bytes
    // again the instant auto-save was armed.
    const restoreDocument = stubDocument();
    let writes = 0;
    setFileHandle(fakeWriteHandle(() => writes++));
    try {
      const c = makeController(makeDoc("A"));
      await c.controller.ready();
      await c.controller.noteFileSaved(makeDoc("A"), "payload-of-A");
      c.controller.setWritebackEnabled(true, { flush: false });
      await sleep(20);
      expect(writes).toBe(0);

      await c.controller.flushNow();
      expect(writes).toBe(1);
    } finally {
      clearFileHandle();
      restoreDocument();
    }
  });

  it("serialises noteFileSaved behind an in-flight flush", async () => {
    // Both paths overwrite one recovery row and ref-count the same asset hashes.
    // Run concurrently they acquired and released the same hashes, leaving the
    // snapshot and the bitmap store disagreeing.
    const inner = new MemoryBackend();
    let activeRecoveryPuts = 0;
    let maxConcurrent = 0;
    const backend: KVBackend = {
      put: async (store: StoreName, value: unknown) => {
        if (store !== "recovery") return inner.put(store, value);
        activeRecoveryPuts++;
        maxConcurrent = Math.max(maxConcurrent, activeRecoveryPuts);
        try {
          await sleep(10);
          return await inner.put(store, value);
        } finally {
          activeRecoveryPuts--;
        }
      },
      get: (store, key) => inner.get(store, key),
      getAll: (store) => inner.getAll(store),
      delete: (store, key) => inner.delete(store, key),
      clearStore: (store) => inner.clearStore(store)
    };
    const controller = new AutosaveController({
      getDoc: () => makeDoc("A"),
      subscribe: () => () => undefined,
      recovery: createRecoveryStore(backend),
      assets: createAssetStore(backend),
      fileId: () => "fish_test"
    });

    await controller.ready();
    await Promise.all([controller.flushNow(), controller.noteFileSaved(makeDoc("A"), "payload-of-A")]);

    expect(maxConcurrent).toBe(1);
    expect(await inner.getAll("recovery")).toHaveLength(1);
  });

  it("suspending write-back persists the pending edit without touching the file", async () => {
    // When another tab takes the file, the pending debounce used to be cancelled
    // outright: the edits made in the last couple of seconds existed nowhere.
    const restoreDocument = stubDocument();
    let writes = 0;
    setFileHandle(fakeWriteHandle(() => writes++));
    try {
      const c = makeController(makeDoc("A"), { writebackEnabled: true });
      await c.controller.ready();
      await c.controller.flushNow();
      expect(writes).toBe(1);

      c.set(makeDoc("B"));
      c.trigger();
      await c.controller.suspendWriteback();

      const rec = await c.recovery.load("fish_test");
      expect(rec).toBeDefined();
      expect((rec!.doc as unknown as DesignDocument).name).toBe("B");
      expect(writes).toBe(1);
    } finally {
      clearFileHandle();
      restoreDocument();
    }
  });

  it("holds the file write until the document has been quiet for the write-back window", async () => {
    // A snapshot is one row; a write-back reads the whole file back for its
    // backup and then replaces the whole file. Running both on the same
    // two-second debounce rewrote a file per couple of words typed.
    const restoreDocument = stubDocument();
    let writes = 0;
    const doc = makeDoc("A");
    setFileHandle(fakeWriteHandle(() => writes++));
    try {
      const c = makeController(doc, { idleMs: 10, writebackIdleMs: 5000, writebackEnabled: true });
      c.controller.enable();
      await c.controller.ready();
      await c.controller.noteFileSaved(doc, "payload-of-A");

      c.set(makeDoc("B"));
      c.trigger();
      await sleep(60);

      expect(await c.recovery.meta("fish_test"), "the snapshot landed").toBeDefined();
      expect(writes, "the file was left alone").toBe(0);
      // …and the file is still owed, so closing now writes it instead of
      // dropping the last edit on the floor.
      expect(c.controller.hasPendingWork()).toBe(true);

      await c.controller.flushNow();
      expect(writes).toBe(1);
      expect(c.controller.hasPendingWork()).toBe(false);
      c.controller.disable();
    } finally {
      clearFileHandle();
      restoreDocument();
    }
  });

  it("writes nothing for a commit that lands the document already stored", async () => {
    // A gesture closes by committing the document it already painted, and the
    // close of a run of typing re-commits what the last frame wrote. Both used
    // to arm a flush that re-serialised bytes the store already held.
    let recoveryPuts = 0;
    const inner = new MemoryBackend();
    const counting: KVBackend = {
      put: async (store, value) => {
        if (store === "recovery") recoveryPuts++;
        return inner.put(store, value);
      },
      get: (s2, k) => inner.get(s2, k),
      getAll: (s2) => inner.getAll(s2),
      delete: (s2, k) => inner.delete(s2, k),
      clearStore: (s2) => inner.clearStore(s2)
    };
    const doc = makeDoc("A");
    const c = makeController(doc, { idleMs: 10 }, counting);
    c.controller.enable();
    await c.controller.flushNow();
    const before = recoveryPuts;

    c.trigger();
    await sleep(40);

    expect(recoveryPuts).toBe(before);
    expect(c.controller.hasPendingWork()).toBe(false);
    c.controller.disable();
  });

  it("writes the file again when only the comment block moved", async () => {
    // Comments sit beside `#design-doc`, so their edit leaves the document
    // object identical — the one change the identity test cannot see.
    const restoreDocument = stubDocument();
    let writes = 0;
    const doc = makeDoc("A");
    setFileHandle(fakeWriteHandle(() => writes++));
    try {
      const c = makeController(doc, { idleMs: 10, writebackIdleMs: 10, writebackEnabled: true });
      c.controller.enable();
      await c.controller.ready();
      await c.controller.noteFileSaved(doc, "payload-of-A");

      c.controller.markDirty();
      c.trigger();
      await sleep(80);

      expect(writes, "the document never changed, the file still had to").toBe(1);
      c.controller.disable();
    } finally {
      clearFileHandle();
      restoreDocument();
    }
  });
});

describe("pooled html in snapshots", () => {
  const html = "<!doctype html><p>pooled</p>";
  const pooledDoc = () =>
    normalizeDesignDocument(
      foldHtmlSources(documentToPlainObject(makeHtmlDoc("A", html))) as never
    ).document;

  it("stores one row across versions and rehydrates the reference", async () => {
    const backend = new MemoryBackend();
    const assets = createAssetStore(backend);
    const doc = pooledDoc();
    const a = await toSnapshotAssets(doc, assets);
    const b = await toSnapshotAssets(doc, assets);

    expect(a.hashes).toEqual(b.hashes);
    expect(JSON.stringify(a.doc)).not.toContain("pooled");
    expect((await backend.getAll("assets")).length).toBe(1);

    const restored = await fromSnapshotAssets(a.doc, assets);
    expect(hasMissingAssets(restored)).toBe(false);
    expect(resolveHtmlSource(restored, firstSrcdoc(restored))).toBe(html);
  });

  it("reports a pooled page whose row is gone instead of restoring a locator", async () => {
    const backend = new MemoryBackend();
    const assets = createAssetStore(backend);
    const { doc: snap, hashes } = await toSnapshotAssets(pooledDoc(), assets);
    await backend.delete("assets", hashes[hashes.length - 1]);

    const restored = await fromSnapshotAssets(snap, assets);
    expect(hasMissingAssets(restored)).toBe(true);
  });
});

function bootDocumentStub(doc: unknown, assets: Record<string, string>) {
  const blocks: Record<string, { textContent: string }> = {
    "design-doc": { textContent: JSON.stringify(doc) },
    "fish-assets": { textContent: JSON.stringify(assets) }
  };
  return { blocks, getElementById: (id: string) => blocks[id] ?? null };
}

describe("boot releases the payload it has read", () => {
  it("empties the payload blocks once the document is live", () => {
    const { blocks, getElementById } = bootDocumentStub(makeDoc("release"), { a1: "data:image/png;base64,CCCC" });
    const previousDoc = (globalThis as any).document;
    const previousWin = (globalThis as any).window;
    (globalThis as any).window = { location: { search: "", pathname: "/deck.html" } };
    (globalThis as any).document = { getElementById };
    try {
      const loaded = loadInitialDocument();
      expect(loaded.name).toBe("release");
      expect(blocks["design-doc"].textContent).toBe("");
      expect(blocks["fish-assets"].textContent).toBe("");
    } finally {
      (globalThis as any).document = previousDoc;
      (globalThis as any).window = previousWin;
    }
  });

  it("keeps them for a report page that reads the authored block", () => {
    const { blocks, getElementById } = bootDocumentStub(makeDoc("report"), {});
    const previousDoc = (globalThis as any).document;
    const previousWin = (globalThis as any).window;
    (globalThis as any).window = { location: { search: "?report=1", pathname: "/deck.html" } };
    (globalThis as any).document = { getElementById };
    try {
      loadInitialDocument();
      expect(blocks["design-doc"].textContent).not.toBe("");
    } finally {
      (globalThis as any).document = previousDoc;
      (globalThis as any).window = previousWin;
    }
  });
});

describe("boot parses the assets block in place", () => {
  it("never serialises the whole document element to find it", () => {
    const doc = makeDoc("boot");
    const designDoc = JSON.stringify({
      ...doc,
      assets: [{ id: "a1", name: "img", width: 10, height: 10 }]
    });
    const assetsBlock = JSON.stringify({ a1: "data:image/png;base64,BBBB" });
    const previous = (globalThis as any).document;
    (globalThis as any).document = {
      documentElement: {
        get outerHTML(): string {
          throw new Error("boot serialised the document element");
        }
      },
      getElementById: (id: string) =>
        id === "design-doc" ? { textContent: designDoc } : id === "fish-assets" ? { textContent: assetsBlock } : null
    };
    try {
      const loaded = loadInitialDocument();
      expect(loaded.assets?.[0].uri).toBe("data:image/png;base64,BBBB");
    } finally {
      (globalThis as any).document = previous;
    }
  });
});

describe("autosave controller lifecycle and serialization", () => {
  it("marks the controller disposed in disable() so flushNow and auto commits stop", async () => {
    const c = makeController(makeDoc("A"));
    c.controller.enable();
    c.controller.disable();

    await c.controller.flushNow();
    await c.controller.commitVersion();
    expect(await c.recovery.load("fish_test")).toBeUndefined();
    expect(await c.timeline.list("fish_test")).toHaveLength(0);
  });

  it("serializes concurrent recovery and version operations so asset refCounts stay accurate", async () => {
    const backend = new MemoryBackend();
    const slowBackend: KVBackend = {
      put: async (store, value) => {
        await new Promise((r) => setTimeout(r, 5));
        return backend.put(store, value);
      },
      get: async (store, key) => {
        await new Promise((r) => setTimeout(r, 5));
        return backend.get(store, key);
      },
      getAll: (store) => backend.getAll(store),
      getAllBy: backend.getAllBy ? (store, idx, key) => backend.getAllBy!(store, idx, key) : undefined,
      delete: (store, key) => backend.delete(store, key),
      clearStore: (store) => backend.clearStore(store)
    };
    const c = makeController(makeDoc("A"), { mergeWindowMs: 0 }, slowBackend);
    await c.controller.ready();

    await Promise.all([
      c.controller.flushNow(),
      c.controller.commitVersion(),
      c.controller.flushNow()
    ]);

    const assetRows = (await backend.getAll("assets")) as Array<{ refCount: number }>;
    expect(assetRows).toHaveLength(1);
    expect(assetRows[0].refCount).toBe(2);

    const [v] = await c.timeline.list("fish_test");
    await Promise.all([c.controller.deleteVersion(v.id), c.controller.discardRecovery()]);
    expect(await backend.getAll("assets")).toHaveLength(0);
  });

  it("refreshes versionGate in nameVersion even without an onTimeline listener", async () => {
    const c = makeController(makeDoc("s0"), { mergeWindowMs: 60_000 });
    await c.controller.commitVersion();
    const [first] = await c.timeline.list("fish_test");
    expect(first.kind).toBe("auto");

    await c.controller.nameVersion(first.id, "Checkpoint");
    c.set(makeDoc("s1"));
    await c.controller.commitVersion();

    const versions = await c.timeline.list("fish_test");
    expect(versions).toHaveLength(2);
    expect(versions.some((v) => v.kind === "auto")).toBe(true);
    expect(versions.some((v) => v.kind === "named" && v.label === "Checkpoint")).toBe(true);
  });
});
