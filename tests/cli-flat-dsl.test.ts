import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEmptyDocument } from "../src/core/data-bridge";
import { commandSpec, parseArgs } from "../src/core/cli/command-spec";
import { applyAsync } from "../src/core/cli/fish-apply";
import { dumpCommand, inspect } from "../src/core/cli/fish-inspect";

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-cli-dsl-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 4 CLI Flat DSL support", () => {
  it("parses --dsl, --partial, --depth flags on apply/inspect/dump", () => {
    const applyParsed = parseArgs(["design.fish", "doc.json", "--dsl", "--partial"], commandSpec("apply")!);
    expect(applyParsed.ok).toBe(true);
    const inspectParsed = parseArgs(["hero", "doc.json", "--dsl", "--depth", "2"], commandSpec("inspect")!);
    expect(inspectParsed.ok).toBe(true);
    const dumpParsed = parseArgs(["doc.json", "--page", "Page 2", "--depth", "3"], commandSpec("dump")!);
    expect(dumpParsed.ok).toBe(true);
  });

  it("applies .fish file atomically by default (rolls back on error) and supports --partial", async () => {
    const dir = makeTempDir();
    const docPath = path.join(dir, "doc.json");
    const dslPath = path.join(dir, "design.fish");
    const initial = createEmptyDocument();
    fs.writeFileSync(docPath, JSON.stringify(initial, null, 2));
    fs.writeFileSync(
      dslPath,
      [
        '#ok_box frame "OK Box" { width: 120px; height: 80px; background: #112233; }',
        '#bad_box frame "Bad Box" { width: 120px; height: 80px; bogus-prop: 1; }',
        '#child text "Skipped Child" in #bad_box { content: "Skip"; }'
      ].join("\n")
    );

    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: unknown) => {
      logs.push(String(msg));
    });

    const atomicCode = await applyAsync(dslPath, docPath, { json: true });
    expect(atomicCode).toBe(1);
    const afterAtomic = JSON.parse(fs.readFileSync(docPath, "utf8"));
    expect(afterAtomic.pages[0].children).toHaveLength(0);

    logs.length = 0;
    const partialCode = await applyAsync(dslPath, docPath, { json: true, partial: true });
    expect(partialCode).toBe(1);
    const parsedOut = JSON.parse(logs.join("\n"));
    expect(parsedOut.written).toBe(true);
    expect(parsedOut.appliedCount).toBe(1);
    expect(parsedOut.failedCount).toBe(1);
    expect(parsedOut.skippedCount).toBe(1);
    const afterPartial = JSON.parse(fs.readFileSync(docPath, "utf8"));
    expect(afterPartial.pages[0].children.map((e: { id: string }) => e.id)).toEqual(["ok_box"]);
  });

  it("supports @page targeting, inspect --dsl, and dump", async () => {
    const dir = makeTempDir();
    const docPath = path.join(dir, "doc.json");
    const doc = createEmptyDocument();
    doc.pages.push({ id: "page_2", name: "Page 2", canvas: { ...doc.canvas }, children: [] });
    fs.writeFileSync(docPath, JSON.stringify(doc, null, 2));

    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: unknown) => {
      logs.push(String(msg));
    });

    const dslText = `
      @page "Page 2";
      #p2_hero frame "P2 Hero" {
        width: 300px;
        height: 160px;
        background: #223344;
        children: #p2_title;
      }
      #p2_title text "Heading" {
        content: "Second page";
        font-size: 20px;
        color: #FFFFFF;
      }
    `;
    const code = await applyAsync(dslText, docPath, { json: true, dsl: true });
    expect(code).toBe(0);
    const saved = JSON.parse(fs.readFileSync(docPath, "utf8"));
    expect(saved.activePageId).toBe(doc.activePageId);
    expect(saved.pages[1].children.map((e: { id: string }) => e.id)).toEqual(["p2_hero"]);

    logs.length = 0;
    const dumpCode = dumpCommand(docPath, { page: "Page 2", depth: 2 });
    expect(dumpCode).toBe(0);
    const dumped = logs.join("\n");
    expect(dumped).toContain('@page "Page 2";');
    expect(dumped).toContain('#p2_hero frame "P2 Hero"');
    expect(dumped).toContain('#p2_title text "Heading"');

    logs.length = 0;
    const doc1 = createEmptyDocument();
    doc1.pages[0].children = saved.pages[1].children;
    fs.writeFileSync(docPath, JSON.stringify(doc1, null, 2));
    const inspCode = inspect(docPath, "p2_hero", { json: false, dsl: true, depth: 1 });
    expect(inspCode).toBe(0);
    expect(logs.join("\n")).toContain('#p2_hero frame "P2 Hero"');
  });

  it("auto-detects new at-rules such as @ops from raw stdin text without --dsl", async () => {
    const dir = makeTempDir();
    const docPath = path.join(dir, "doc.json");
    fs.writeFileSync(docPath, JSON.stringify(createEmptyDocument(), null, 2));
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: unknown) => {
      logs.push(String(msg));
    });
    const raw = '@ops [{"op":"insert","element":{"id":"auto_rect","type":"rect","width":10,"height":10}}];';
    const code = await applyAsync(raw, docPath, { json: true });
    expect(code).toBe(0);
    const saved = JSON.parse(fs.readFileSync(docPath, "utf8"));
    expect(saved.pages[0].children.map((e: { id: string }) => e.id)).toEqual(["auto_rect"]);
  });

  it("documents --partial and Flat DSL defaults in the command spec", () => {
    const spec = commandSpec("apply")!;
    expect(spec.desc).toContain("Flat DSL");
    expect(spec.desc).toContain("--partial");
    expect(commandSpec("schema")!.desc).toContain("--topic syntax");
  });

  it("enforces --check --strict on Flat DSL apply and blocks write on new errors", async () => {
    const dir = makeTempDir();
    const docPath = path.join(dir, "doc.json");
    const dslPath = path.join(dir, "overflow.fish");
    fs.writeFileSync(docPath, JSON.stringify(createEmptyDocument(), null, 2));
    fs.writeFileSync(
      dslPath,
      [
        '#zero frame "Zero" { width: 0px; height: 0px; background: #FF0000; children: #c; }',
        '#c rect "C" { width: 20px; height: 20px; background: #00FF00; }'
      ].join("\n")
    );

    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: unknown) => {
      logs.push(String(msg));
    });

    const code = await applyAsync(dslPath, docPath, { json: true, check: true, strict: true });
    expect(code).toBe(1);
    const out = JSON.parse(logs.join("\n"));
    expect(out.written).toBe(false);
    expect(out.check).toBeDefined();
    expect(out.check.ok).toBe(false);
    const saved = JSON.parse(fs.readFileSync(docPath, "utf8"));
    expect(saved.pages[0].children).toHaveLength(0);
  });
});
