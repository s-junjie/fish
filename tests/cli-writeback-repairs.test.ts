import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assetsCommand, compactCommand } from "../src/core/cli/fish-assets";
import { apply } from "../src/core/cli/fish-apply";

/**
 * A write-back command must not report success when normalization changed the
 * document on the way in: the repaired file is what lands on disk.
 */

const DATA =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const documentWith = (extra: Record<string, unknown>): string =>
  JSON.stringify({
    version: "0.1",
    id: "d",
    name: "d",
    createdAt: "",
    updatedAt: "",
    canvas: { width: 100, height: 100 },
    pages: [
      {
        id: "page_1",
        name: "Page 1",
        canvas: { width: 100, height: 100 },
        children: [
          {
            id: "hero",
            type: "rect",
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            fills: [{ type: "solid", color: "#ffffff" }],
            ...extra
          }
        ]
      }
    ],
    activePageId: "page_1",
    assets: [{ id: "asset_orphan", name: "orphan", uri: DATA, width: 1, height: 1 }]
  });

const dirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function writeDoc(contents: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-writeback-"));
  dirs.push(dir);
  const file = path.join(dir, "design.json");
  fs.writeFileSync(file, contents);
  return file;
}

const quiet = () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  return vi.spyOn(console, "error").mockImplementation(() => {});
};

const stderr = (spy: { mock: { calls: unknown[][] } }): string =>
  spy.mock.calls.map((call) => call.join(" ")).join("\n");

describe("CLI write-back reports normalization repairs", () => {
  it("prune exits non-zero and names the property it dropped", async () => {
    const file = writeDoc(documentWith({ cornerRadius: 12 }));
    const errors = quiet();

    expect(await assetsCommand(["prune", file], { json: false })).toBe(1);
    expect(stderr(errors)).toContain("cornerRadius");
    expect(stderr(errors)).toContain("repair(s) changed the document");

    const written = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(written.pages[0].children[0].cornerRadius).toBeUndefined();
  });

  it("compact exits non-zero on a lossy document", () => {
    const file = writeDoc(documentWith({ cornerRadius: 12 }));
    const errors = quiet();
    const out = path.join(path.dirname(file), "compact.json");

    expect(compactCommand(file, { out })).toBe(1);
    expect(stderr(errors)).toContain("cornerRadius");
  });

  it("apply reports the input repair and sets ok false", () => {
    const file = writeDoc(documentWith({ cornerRadius: 12 }));
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => logs.push(args.join(" ")));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const code = apply(
      JSON.stringify([{ op: "patch", targetId: "hero", props: { opacity: 0.5 } }]),
      file,
      { json: true }
    );

    expect(code).toBe(1);
    const report = JSON.parse(logs.find((line) => line.trimStart().startsWith("{")) ?? "{}");
    expect(report.ok).toBe(false);
    expect(report.repairs.some((r: { message: string }) => r.message.includes("cornerRadius"))).toBe(true);
  });

  it("stays zero when the source normalizes cleanly", async () => {
    const file = writeDoc(documentWith({}));
    quiet();

    expect(await assetsCommand(["prune", file], { json: false })).toBe(0);
    expect(compactCommand(file, { out: path.join(path.dirname(file), "c.json") })).toBe(0);
    expect(
      apply(JSON.stringify([{ op: "patch", targetId: "hero", props: { opacity: 0.5 } }]), file, { json: false })
    ).toBe(0);
  });
});
