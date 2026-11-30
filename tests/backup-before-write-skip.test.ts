import { describe, expect, it } from "vitest";
import { markDiskSnapshotKnown, readFileBackup, writeFileSafely } from "../src/core/persistence/save-in-place";
import { FILE_CHANGED_REASON, setFileStamp } from "../src/core/persistence/file-stamp";
import { stubDocument } from "./helpers/fake-document";
import type { DesignDocument } from "../src/core/dsl/types";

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

function stubShell(fileId: string) {
  return stubDocument({
    querySelector: (selector: string) =>
      selector.includes("fish:fileId")
        ? { getAttribute: () => fileId, setAttribute: () => undefined }
        : null,
    head: { appendChild: () => undefined }
  });
}

function fakeDisk(html: string, mtime: number) {
  const state = { html, mtime, reads: 0, chunks: 0 };
  const handle = {
    name: "deck.fish.html",
    state,
    getFile: async () => {
      const captured = state.html;
      const file = new Blob([captured], { type: "text/html" });
      Object.defineProperty(file, "lastModified", { value: state.mtime });
      Object.defineProperty(file, "text", {
        value: async () => {
          state.reads += 1;
          return captured;
        }
      });
      Object.defineProperty(file, "slice", {
        value: (start?: number, end?: number) => {
          state.chunks += 1;
          return new Blob([captured.slice(start, end)]);
        }
      });
      return file;
    },
    createWritable: async () => {
      let pending = "";
      return {
        write: async (chunk: string | Blob) => {
          pending = typeof chunk === "string" ? chunk : await chunk.text();
        },
        truncate: async () => undefined,
        close: async () => {
          state.html = pending;
          state.mtime += 1;
        },
        abort: async () => undefined
      };
    }
  };
  return handle;
}

describe("what a write-back reads and backs up", () => {
  it("never re-reads a file this session wrote", async () => {
    const restore = stubShell("file_written");
    setFileStamp(undefined);
    try {
      const disk = fakeDisk("<html><!--original--></html>", 1000);
      await writeFileSafely(makeDoc("A"), disk, undefined, { requireUnchanged: false });
      expect(disk.state.reads).toBe(0);
      expect(disk.state.chunks).toBe(1);

      await writeFileSafely(makeDoc("B"), disk, undefined, { requireUnchanged: true });
      await writeFileSafely(makeDoc("C"), disk, undefined, { requireUnchanged: true });

      expect(disk.state.reads).toBe(0);
      expect(disk.state.chunks).toBe(1);
      expect(await readFileBackup("file_written")).toContain("original");
    } finally {
      restore();
    }
  });

  it("backs up an external version before replacing it", async () => {
    const restore = stubShell("file_external");
    setFileStamp(undefined);
    try {
      const disk = fakeDisk("<html><!--mine--></html>", 1000);
      await writeFileSafely(makeDoc("A"), disk, undefined, { requireUnchanged: false });

      disk.state.html = "<html><!--agent--></html>";
      disk.state.mtime = 2000;
      await writeFileSafely(makeDoc("B"), disk, undefined, { requireUnchanged: false });

      expect(await readFileBackup("file_external")).toContain("agent");
    } finally {
      restore();
    }
  });

  it("still refuses to overwrite a version it has not read", async () => {
    const restore = stubShell("file_conflict");
    setFileStamp(undefined);
    try {
      const disk = fakeDisk("<html><!--mine--></html>", 1000);
      await writeFileSafely(makeDoc("A"), disk, undefined, { requireUnchanged: false });

      disk.state.html = "<html><!--agent--></html>";
      disk.state.mtime = 2000;
      const res = await writeFileSafely(makeDoc("B"), disk, undefined, { requireUnchanged: true });

      expect(res.ok).toBe(false);
      expect(res.reason).toBe(FILE_CHANGED_REASON);
      expect(disk.state.mtime).toBe(2000);
    } finally {
      restore();
    }
  });

  it("skips the read it was told the disk already matches", async () => {
    const restore = stubShell("file_verified");
    setFileStamp(undefined);
    try {
      const disk = fakeDisk("<html><!--opened--></html>", 1000);
      setFileStamp(1000);
      markDiskSnapshotKnown("file_verified", 1000);

      await writeFileSafely(makeDoc("A"), disk, undefined, { requireUnchanged: true });

      expect(disk.state.reads).toBe(0);
      expect(disk.state.mtime).toBe(1001);
    } finally {
      restore();
    }
  });
});
