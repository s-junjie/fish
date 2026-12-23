/**
 * The command table is the only place a flag can be declared, so these tests read
 * the table rather than restating it: a flag added to a form and forgotten in the
 * usage line fails here, and so does the reverse.
 */

import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { COMMANDS, commandSpec, formLine, parseArgs, renderUsage } from "../src/core/cli/command-spec";
import type { ParsedArgs } from "../src/core/cli/command-spec";
import { schemaCommand } from "../src/core/cli/fish-schema";
import { check } from "../src/core/cli/fish-check";

function parse(command: string, rest: string[]): ParsedArgs {
  const spec = commandSpec(command);
  if (!spec) throw new Error(`no such command: ${command}`);
  const result = parseArgs(rest, spec);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

function refusal(command: string, rest: string[]): string {
  const spec = commandSpec(command);
  if (!spec) throw new Error(`no such command: ${command}`);
  const result = parseArgs(rest, spec);
  if (result.ok) throw new Error(`expected a refusal, got ${JSON.stringify([...result.value.values])}`);
  return result.message;
}

function captureOutput(fn: () => number): { code: number; out: string } {
  const chunks: string[] = [];
  const logSpy = vi.spyOn(console, "log").mockImplementation((...args) => {
    chunks.push(args.map(String).join(" "));
  });
  const errSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
    chunks.push(args.map(String).join(" "));
  });
  try {
    const code = fn();
    return { code, out: chunks.join("\n") };
  } finally {
    logSpy.mockRestore();
    errSpy.mockRestore();
  }
}

describe("the flag table", () => {
  it("declares and renders the same flags for every form", () => {
    const usage = renderUsage();
    for (const spec of COMMANDS) {
      for (const form of spec.forms) {
        const line = formLine(form);
        expect(usage).toContain(line);
        expect(new Set(line.match(/--[a-z-]+/g) ?? [])).toEqual(new Set(form.flags.map((flag) => flag.name)));
      }
    }
  });

  it("gives every command a one-line description", () => {
    const usage = renderUsage();
    for (const spec of COMMANDS) {
      expect(spec.desc.length).toBeGreaterThan(0);
      expect(usage).toContain(spec.desc.split("\n")[0]);
    }
  });
});

describe("parsing a command's own flags", () => {
  it("keeps a flag's value out of the positionals", () => {
    expect(parse("export", ["doc.fish.html", "--scale", "2", "--out", "out.png"])).toEqual({
      values: new Map<string, string | true>([
        ["--scale", "2"],
        ["--out", "out.png"]
      ]),
      positionals: ["doc.fish.html"]
    });
  });

  it("answers to the short spelling under the canonical name", () => {
    expect(parse("compact", ["doc.fish.html", "-o", "out.html"]).values.get("--out")).toBe("out.html");
  });

  it("reads a bare dash as stdin, not a flag", () => {
    expect(parse("compose", ["-", "templates/blank.fish.html"]).positionals).toEqual([
      "-",
      "templates/blank.fish.html"
    ]);
  });

  it("refuses a flag the command does not declare", () => {
    expect(refusal("check", ["doc.fish.html", "--format", "svg"])).toBe('unknown option "--format" for check');
  });

  it("refuses a misspelled flag instead of eating its value", () => {
    expect(refusal("check", ["doc.fish.html", "--scael", "3"])).toBe('unknown option "--scael" for check');
  });

  it("refuses a declared flag that needs a value and did not get one", () => {
    expect(refusal("export", ["doc.fish.html", "--format"])).toBe("--format needs a value");
  });

  it("parses the single-key contract lookup", () => {
    expect(parse("schema", ["fit", "--json"])).toEqual({
      values: new Map<string, string | true>([["--json", true]]),
      positionals: ["fit"]
    });
  });
});

describe("sub-actions declare their own flags", () => {
  it("keeps an embed flag out of the listing form", () => {
    expect(refusal("assets", ["doc.fish.html", "--id", "asset_1"])).toBe(
      'option "--id" is not accepted by "fish assets <doc.fish.html | doc.json>"'
    );
  });

  it("keeps an embed flag out of the search form", () => {
    expect(refusal("assets", ["search", "coffee", "--id", "asset_1"])).toBe(
      'option "--id" is not accepted by "fish assets search <query>"'
    );
  });

  it("accepts it on the form that owns it", () => {
    expect(parse("assets", ["embed", "doc.fish.html", "--id", "asset_1"]).values.get("--id")).toBe("asset_1");
  });

  it("keeps a reply flag out of the listing form", () => {
    expect(refusal("comments", ["list", "doc.fish.html", "--text", "hi"])).toBe(
      'option "--text" is not accepted by "fish comments list|pending <doc.fish.html>"'
    );
  });
});

describe("the internal CLI modules answer the same way", () => {
  it("prints the usage line the table renders", () => {
    const usage = renderUsage();
    expect(usage).toContain(formLine(commandSpec("export")!.forms[0]));
  });

  it("answers one key without dumping the whole contract", () => {
    const res = captureOutput(() => schemaCommand("fit", { json: true }));
    expect(res.code).toBe(0);
    const report = JSON.parse(res.out);
    const owners = report.matches.map((match: { definition: string }) => match.definition);
    expect(owners).toContain("Paint");
    expect(res.out.length).toBeLessThan(4000);
  });

  it("publishes one spelling and resolves aliases to it", () => {
    const published = captureOutput(() => schemaCommand("border-radius", { json: true }));
    expect(published.code).toBe(0);
    const direct = JSON.parse(published.out);
    expect(direct.alias).toBe(false);
    expect(direct.published).toBe("border-radius");
    expect(direct.matches.every((match: { key: string }) => match.key === "border-radius")).toBe(true);

    const alias = captureOutput(() => schemaCommand("borderRadius", { json: true }));
    expect(alias.code).toBe(0);
    const resolved = JSON.parse(alias.out);
    expect(resolved.alias).toBe(true);
    expect(resolved.published).toBe("border-radius");
    expect(resolved.matches.length).toBeGreaterThan(0);
  });

  it("refuses an unknown key", () => {
    expect(captureOutput(() => schemaCommand("no-such-key-xyz", { json: false })).code).toBe(1);
  });

  it("lists compact definitions and keys without prior knowledge", () => {
    const bare = captureOutput(() => schemaCommand("", { json: false }));
    expect(bare.code).toBe(0);
    expect(bare.out.length).toBeLessThan(7000);
    expect(bare.out).toContain("DesignDocument:");
    expect(bare.out).toContain("Paint:");
    expect(bare.out).toContain("DesignToken:");
    expect(bare.out).toContain("BlendMode [enum]:");

    const listed = captureOutput(() => schemaCommand("", { json: true, list: true }));
    expect(listed.code).toBe(0);
    const catalog = JSON.parse(listed.out);
    const names = catalog.definitions.map((entry: { name: string }) => entry.name);
    expect(names).toContain("DesignDocument");
    expect(names).toContain("DesignElement");
    expect(names).toContain("Tear");
  });

  it("looks up non-element, oneOf, nested, definition, and colliding keys", () => {
    for (const [key, expectedDef] of [
      ["tokens", "DesignDocument"],
      ["transition", "SlideSpec"],
      ["category", "DesignToken"],
      ["preserveAspectRatio", "DesignElement.constraints"],
      ["presentBackground", "DesignDocument.canvas"],
      ["paint", "Stroke"]
    ] as const) {
      const res = captureOutput(() => schemaCommand(key, { json: true }));
      expect(res.code).toBe(0);
      const report = JSON.parse(res.out);
      expect(report.published).toBe(key);
      expect(report.alias).toBe(false);
      expect(report.matches.map((m: { definition: string }) => m.definition)).toContain(expectedDef);
    }

    const defRes = captureOutput(() => schemaCommand("Paint", { json: true }));
    expect(defRes.code).toBe(0);
    const defReport = JSON.parse(defRes.out);
    expect(defReport.definition).toBe("Paint");
    expect(defReport.matches.map((m: { key: string }) => m.key)).toContain("focalPoint");

    const focal = captureOutput(() => schemaCommand("focalPoint", { json: true }));
    expect(focal.code).toBe(0);
    const focalReport = JSON.parse(focal.out);
    expect(focalReport.absorbed).toBe(false);
    expect(focalReport.matches.map((m: { definition: string }) => m.definition)).toContain("Paint");

    const gridArea = captureOutput(() => schemaCommand("grid-area", { json: true }));
    expect(gridArea.code).toBe(0);
    const gridAreaReport = JSON.parse(gridArea.out);
    expect(gridAreaReport.absorbed).toBe(true);
    expect(gridAreaReport.published).toBeNull();

    const fontSize = captureOutput(() => schemaCommand("fontSize", { json: true }));
    expect(fontSize.code).toBe(0);
    const fontReport = JSON.parse(fontSize.out);
    expect(fontReport.alias).toBe(true);
    expect(fontReport.published).toBe("font-size");
    const fontOwners = fontReport.matches.map((m: { definition: string; key: string }) => `${m.definition}.${m.key}`);
    expect(fontOwners).toContain("TextStyle.fontSize");
    expect(fontOwners).toContain("DesignElement.font-size");
  });

  it("searches schema descriptions, keys, and enums with --find", () => {
    const res = captureOutput(() => schemaCommand("", { json: true, find: "gradient" }));
    expect(res.code).toBe(0);
    const report = JSON.parse(res.out);
    expect(report.matches.length).toBeGreaterThan(0);
    expect(report.matches.some((m: { definition: string }) => m.definition === "Paint")).toBe(true);
    expect(captureOutput(() => schemaCommand("", { json: false, find: "no-such-term-xyz" })).code).toBe(1);
  });

  it("loads dsl.md topics from src/plugins/_shared/agent-core/dsl.md", () => {
    const res = captureOutput(() => schemaCommand("", { json: true, topic: "syntax" }));
    expect(res.code).toBe(0);
    const report = JSON.parse(res.out);
    expect(report.ok).toBe(true);
    expect(report.topic).toBe("syntax");
    expect(report.content).toContain("## Flat DSL");
  });

  it("supports --page and --all-pages on check", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fish-check-pages-"));
    try {
      const docPath = path.join(tmp, "multi.json");
      fs.writeFileSync(
        docPath,
        JSON.stringify({
          version: "0.1",
          activePageId: "p1",
          pages: [
            {
              id: "p1",
              name: "Cover",
              canvas: { width: 400, height: 400 },
              children: [{ id: "ok_box", type: "rect", x: 0, y: 0, width: 40, height: 40 }]
            },
            {
              id: "p2",
              name: "Second",
              canvas: { width: 400, height: 400 },
              children: [
                {
                  id: "parent_box",
                  type: "frame",
                  x: 0,
                  y: 0,
                  width: 50,
                  height: 50,
                  display: "flex",
                  children: [{ id: "tall_child", type: "rect", width: 80, height: 80 }]
                }
              ]
            }
          ]
        })
      );

      const baseOpts = { json: true, strict: false, geometry: true, strictAssets: false, audit: false };

      const p1 = captureOutput(() => check(docPath, baseOpts));
      expect(p1.code).toBe(0);
      expect(JSON.parse(p1.out).geometry).toEqual([]);

      const p2 = captureOutput(() => check(docPath, { ...baseOpts, page: "p2" }));
      expect(p2.code).toBe(0);
      const p2Json = JSON.parse(p2.out);
      expect(p2Json.page).toEqual({ id: "p2", name: "Second" });
      expect(p2Json.geometry.length).toBeGreaterThan(0);

      const all = captureOutput(() => check(docPath, { ...baseOpts, allPages: true }));
      expect(all.code).toBe(0);
      const allJson = JSON.parse(all.out);
      expect(allJson.pages.map((p: any) => p.id)).toEqual(["p1", "p2"]);
      expect(allJson.geometry.length).toBeGreaterThan(0);

      const skipped = captureOutput(() =>
        check(docPath, { ...baseOpts, allPages: true, skipPage: "Second" })
      );
      expect(skipped.code).toBe(0);
      const skippedJson = JSON.parse(skipped.out);
      expect(skippedJson.pages.map((p: any) => p.id)).toEqual(["p1"]);
      expect(skippedJson.geometry).toEqual([]);
      expect(skippedJson.skippedPages).toEqual([{ id: "p2", name: "Second" }]);

      const missing = captureOutput(() => check(docPath, { ...baseOpts, json: false, page: "missing_page" }));
      expect(missing.code).toBe(2);

      const unknownSkip = captureOutput(() => check(docPath, { ...baseOpts, json: false, skipPage: "missing_page" }));
      expect(unknownSkip.code).toBe(2);
      expect(unknownSkip.out).toContain("to skip");

      const conflict = captureOutput(() =>
        check(docPath, { ...baseOpts, json: false, page: "p1", allPages: true })
      );
      expect(conflict.code).toBe(2);

      const skipConflict = captureOutput(() =>
        check(docPath, { ...baseOpts, json: false, page: "p2", skipPage: "p2" })
      );
      expect(skipConflict.code).toBe(2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
