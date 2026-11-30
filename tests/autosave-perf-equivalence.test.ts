import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import {
  documentFromHtml,
  serializeSelf,
  serializeSelfParts,
  payloadTextFromHtml,
  payloadHashFromHtml,
  writeFileSafely,
  readFileBackup,
  getFileId
} from "../src/core/data-bridge";
import { toDocumentText, toDocumentTextParts } from "../src/core/document-json";
import { stableHash, stableHashPartsAsync, stableHashTrimmed } from "../src/core/persistence/hash";
import { computeContentHash, computePayloadHash } from "../src/core/persistence/recovery";
import { createAssetStore, toSnapshotAssets } from "../src/core/persistence/assets";
import { MemoryBackend } from "../src/core/persistence/backend";
import { stubDocument } from "./helpers/fake-document";

const DECK_PATH = path.resolve(process.cwd(), "scratch/deck.html");
const hasDeck = fs.existsSync(DECK_PATH);

const realDocument = (globalThis as any).document;
afterEach(() => {
  (globalThis as any).document = realDocument;
});

describe("autosave Phase 1+2 equivalence and fast paths", () => {
  it("stableHashTrimmed matches stableHash(text.trim()) without copying the text", () => {
    const cases = [
      "\n  {\"a\":1}\n  ",
      "{\"s\":\"  keep  \"}",
      "\t\n{\"big\":\"" + "y".repeat(300_000) + "\"}\r\n",
      "   ",
      ""
    ];
    for (const text of cases) {
      expect(stableHashTrimmed(text)).toBe(stableHash(text.trim()));
    }
  });

  it("the payload hash ignores the block's padding but not a changed byte", () => {
    const body = '{"name":"FISH 中文","pages":[]}';
    expect(computePayloadHash(`\n  ${body}\n  `)).toBe(computePayloadHash(body));
    expect(computePayloadHash(`\n  ${body} \n`)).not.toBe(computePayloadHash(body.replace("FISH", "FiSH")));
  });

  it("stableHashPartsAsync matches stableHash(parts.join('').trim()) across chunk boundaries", async () => {
    const parts = [
      "\n  ",
      "{\"name\":\"FISH </script> 中文 🚀\"",
      ",\"pages\":[",
      "x".repeat(600_000),
      "]}",
      "  \n"
    ];
    const expected = stableHash(parts.join("").trim());
    const actual = await stableHashPartsAsync(parts, 100_000);
    expect(actual).toBe(expected);
  });

  it("toDocumentTextParts produces identical escaped JSON to toDocumentText when htmlSources exist", () => {
    const doc = {
      docId: "doc_parts",
      id: "doc_parts",
      version: "0.1",
      name: "Test </script> Parts",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#fff" } },
      pages: [
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#fff" } },
          children: [{ id: "h1", type: "html", x: 0, y: 0, width: 100, height: 100, srcdoc: "fish-html:hkey1" }]
        }
      ],
      activePageId: "p1",
      htmlSources: {
        hkey1: { text: "<html><body><script>alert(1)</script>中文</body></html>" },
        hkey2: { text: "<div>second</div>" }
      }
    } as any;

    const full = toDocumentText(doc, { pretty: true, assets: "external" });
    const parts = toDocumentTextParts(doc, { pretty: true, assets: "external" });

    expect(parts.jsonParts.join("")).toBe(full.json.replace(/<\//g, "\\u003c/"));
    expect(parts.assetUris).toEqual(full.assetUris);

    // Second call with mutated page but identical htmlSources reuses cached entry string references
    const doc2 = {
      ...doc,
      name: "Edited",
      pages: [{ ...doc.pages[0], name: "Page 1 Edited" }]
    };
    const parts2 = toDocumentTextParts(doc2, { pretty: true, assets: "external" });
    expect(parts2.jsonParts[2]).toBe(parts.jsonParts[2]);
    expect(parts2.jsonParts[4]).toBe(parts.jsonParts[4]);
  });

  it("keeps only the newest asset block, so undo history cannot pin older ones", () => {
    (globalThis as any).document = { querySelector: () => null };
    const RealBlob = globalThis.Blob;
    let assetBlocksBuilt = 0;
    class CountingBlob extends RealBlob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        const first = parts?.[0];
        if (typeof first === "string" && first.includes('id="fish-assets"')) assetBlocksBuilt++;
      }
    }
    (globalThis as any).Blob = CountingBlob;

    const shell = "<html><head></head><body></body></html>";
    const doc = {
      docId: "doc_slot",
      id: "doc_slot",
      version: "0.1",
      name: "Slot",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      canvas: { width: 100, height: 100, unit: "px" },
      pages: [{ id: "p1", name: "P1", canvas: { width: 100, height: 100 }, children: [] }],
      activePageId: "p1"
    } as any;
    const assetsA = [{ id: "a1", uri: "data:image/png;base64,AAA" }] as any;
    const assetsB = [{ id: "a1", uri: "data:image/png;base64,BBB" }] as any;

    try {
      serializeSelfParts({ ...doc, assets: assetsA }, shell);
      serializeSelfParts({ ...doc, assets: assetsA }, shell);
      expect(assetBlocksBuilt).toBe(1);

      serializeSelfParts({ ...doc, assets: assetsB }, shell);
      expect(assetBlocksBuilt).toBe(2);

      serializeSelfParts({ ...doc, assets: assetsA }, shell);
      expect(assetBlocksBuilt).toBe(3);
    } finally {
      (globalThis as any).Blob = RealBlob;
    }
  });

  it("toSnapshotAssets reuses AssetRef identity so repeated snapshots skip re-hashing htmlSources", async () => {
    const assets = createAssetStore(new MemoryBackend());
    const doc = {
      docId: "doc_snap",
      id: "doc_snap",
      version: "0.1",
      name: "Snap",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      canvas: { width: 100, height: 100, unit: "px" },
      pages: [{ id: "p1", name: "P1", canvas: { width: 100, height: 100 }, children: [] }],
      activePageId: "p1",
      htmlSources: {
        k1: { text: "<html>" + "a".repeat(100_000) + "</html>" }
      }
    } as any;

    const first = await toSnapshotAssets(doc, assets);
    const second = await toSnapshotAssets({ ...doc, name: "Snap 2" }, assets);
    expect(first.hashes).toEqual(second.hashes);
    expect(first.hashes.length).toBe(1);
  });

  it("writeFileSafely skips re-reading the file via file.text() when mtime matches our last write", async () => {
    stubDocument({ querySelector: () => null });
    let textReads = 0;
    let mtime = 1000;
    let diskContent = "<html><head></head><body>INITIAL</body></html>";
    const handle = {
      name: "fast-mtime.fish.html",
      getFile: async () => {
        const snapshot = diskContent;
        return Object.assign(new Blob([snapshot], { type: "text/html" }), {
          lastModified: mtime,
          text: async () => {
            textReads++;
            return snapshot;
          }
        });
      },
      createWritable: async () => ({
        write: async (data: string | Blob) => {
          diskContent = typeof data === "string" ? data : await data.text();
          mtime += 10;
        },
        truncate: async () => undefined,
        close: async () => undefined
      })
    };

    const doc = {
      docId: "doc_m",
      id: "doc_m",
      version: "0.1",
      name: "M1",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      canvas: { width: 100, height: 100, unit: "px" },
      pages: [{ id: "p1", name: "P1", canvas: { width: 100, height: 100 }, children: [] }],
      activePageId: "p1"
    } as any;

    const r1 = await writeFileSafely(doc, handle, "<html><head></head><body></body></html>");
    expect(r1.ok).toBe(true);
    expect(textReads, "the container is read in slices, never as one text").toBe(0);

    // Second save while file on disk was NOT modified externally: reads nothing at all
    const r2 = await writeFileSafely({ ...doc, name: "M2" }, handle);
    expect(r2.ok).toBe(true);
    expect(textReads).toBe(0);
    // The row keeps the disk as it was before this session overwrote it, not
    // our own last output: re-storing our own bytes every 8 s was the cost.
    expect(await readFileBackup(getFileId())).toContain("INITIAL");

    // External modification bumps mtime: must NOT skip and must detect conflict
    mtime += 999;
    const r3 = await writeFileSafely({ ...doc, name: "M3" }, handle);
    expect(r3.ok).toBe(false);
    expect(r3.reason).toBe("file-changed-on-disk");
  });

  it.skipIf(!hasDeck)(
    "serializeSelfParts is byte-identical to serializeSelf on scratch/deck.html",
    async () => {
      const html = fs.readFileSync(DECK_PATH, "utf8");
      const doc = documentFromHtml(html)!;
      expect(doc).toBeDefined();

      // Fix fileId meta in DOM so both calls stamp the exact same id
      (globalThis as any).document = {
        querySelector: (sel: string) =>
          sel.includes("fish:fileId") ? { getAttribute: () => "file_deck_test" } : null
      };

      const legacyHtml = serializeSelf(doc, html);
      const partsRes = serializeSelfParts(doc, html);
      const partsHtml = await partsRes.blob.text();

      expect(partsHtml).toBe(legacyHtml);

      const asyncHash = await stableHashPartsAsync(partsRes.docJsonParts);
      expect(asyncHash).toBe(payloadHashFromHtml(legacyHtml));
      expect(asyncHash).toBe(computePayloadHash(payloadTextFromHtml(legacyHtml)!));

      const roundTrip = documentFromHtml(partsHtml)!;
      expect(computeContentHash(roundTrip)).toBe(computeContentHash(doc));
    },
    30000
  );
});
