import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { writeDemoFixture } from "./helpers/demo-fixture";
import { exportDocument, type ExportOptions } from "../src/core/cli/fish-export";

const root = path.resolve(__dirname, "..");
const shell = path.join(root, "dist/index.html");
const shellBuilt = fs.existsSync(shell);
const doc = shellBuilt ? writeDemoFixture(fs.readFileSync(shell, "utf-8")) : "";

function writeFakeBrowser(dir: string, name: string, body: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

function runExport(file: string, opts: ExportOptions, browser?: string) {
  const prevBrowser = process.env.FISH_BROWSER;
  if (browser !== undefined) process.env.FISH_BROWSER = browser;
  const chunks: string[] = [];
  const logSpy = vi.spyOn(console, "log").mockImplementation((...args) => {
    chunks.push(args.map(String).join(" "));
  });
  const errSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
    chunks.push(args.map(String).join(" "));
  });
  try {
    const code = exportDocument(file, opts);
    return { code, out: chunks.join("\n") };
  } finally {
    logSpy.mockRestore();
    errSpy.mockRestore();
    if (prevBrowser === undefined) delete process.env.FISH_BROWSER;
    else process.env.FISH_BROWSER = prevBrowser;
  }
}

describe("fish export", () => {
  let tmp: string;
  let argLog: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fish-cli-export-"));
    argLog = path.join(tmp, "argv.log");
  });

  afterEach(() => {
    fs.rmSync(argLog, { force: true });
  });

  (shellBuilt ? it : it.skip)("refuses a format it does not write, without starting a browser", () => {
    const res = runExport(doc, { format: "svg", out: path.join(tmp, "x.png") }, "/nonexistent/browser");
    expect(res.code).toBe(2);
    expect(res.out).toMatch(/PNG only|writes PNG only/);
  });

  (shellBuilt ? it : it.skip)("refuses a non-.png output path", () => {
    const res = runExport(doc, { out: path.join(tmp, "x.svg") }, "/nonexistent/browser");
    expect(res.code).toBe(2);
    expect(res.out).toMatch(/not a \.png path/);
  });

  (shellBuilt ? it : it.skip)("reports the browser's own exit status and stderr", () => {
    const fake = writeFakeBrowser(
      tmp,
      "failing-browser.sh",
      'echo "Could not create a sandbox: Operation not permitted" >&2\nexit 133\n'
    );
    const res = runExport(doc, { out: path.join(tmp, "never.png") }, fake);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/exit=133/);
    expect(res.out).toMatch(/Could not create a sandbox/);
  });

  (shellBuilt ? it : it.skip)("fails on an element the page says it cannot find", () => {
    const fake = writeFakeBrowser(
      tmp,
      "report-false.sh",
      'echo \'<html><body><script id="fish-report" type="application/json">{"ok":false,"error":"no element with id \\"nope\\" in this document"}</script></body></html>\''
    );
    const res = runExport(doc, { element: "nope", out: path.join(tmp, "never.png") }, fake);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/cannot crop to "nope"/);
    expect(res.out).toMatch(/no element with id/);
  });

  (shellBuilt ? it : it.skip)("refuses to crop when the shell publishes no report channel", () => {
    const fake = writeFakeBrowser(tmp, "no-report.sh", 'echo "<html><body>nothing to report</body></html>"');
    const res = runExport(doc, { element: "anything", out: path.join(tmp, "never.png") }, fake);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/no \?report channel/);
  });

  (shellBuilt && process.platform === "darwin" ? it : it.skip)("retries a sandbox-denied launch with --no-sandbox", () => {
    const fake = writeFakeBrowser(
      tmp,
      "sandbox-then-ok.sh",
      [
        'printf "%s\\n" "$*" >> "' + argLog + '"',
        'if [ ! -f "' + argLog + '.sent" ]; then',
        '  touch "' + argLog + '.sent"',
        '  echo "sandbox initialization failed: Operation not permitted" >&2',
        "  exit 133",
        "fi",
        "exit 0"
      ].join("\n")
    );
    runExport(doc, { out: path.join(tmp, "never.png") }, fake);

    const calls = fs.readFileSync(argLog, "utf8").split("\n").filter(Boolean);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls[calls.length - 1]).toContain("--no-sandbox");
    fs.rmSync(`${argLog}.sent`, { force: true });
  });

  (shellBuilt ? it : it.skip)("passes --page to both browser passes and fails when the page is missing", () => {
    const outPng = path.join(tmp, "page-2.png");
    const fake = writeFakeBrowser(
      tmp,
      "page-browser.sh",
      [
        'printf "%s\\n" "$*" >> "' + argLog + '"',
        'for arg in "$@"; do',
        '  case "$arg" in',
        '    --screenshot=*) printf "PNG" > "${arg#--screenshot=}" ;;',
        "  esac",
        "done",
        'case "$*" in',
        '  *"page=missing"*) echo \'<html><body><script id="fish-report" type="application/json">{"ok":false,"error":"no page matching \\"missing\\" in this document"}</script></body></html>\' ;;',
        '  *) echo \'<html><body><script id="fish-report" type="application/json">{"ok":true,"window":"400x300","expected":"400x300"}</script></body></html>\' ;;',
        "esac"
      ].join("\n")
    );

    const ok = runExport(doc, { page: "p2", out: outPng }, fake);
    expect(ok.code).toBe(0);
    const calls = fs.readFileSync(argLog, "utf8").split("\n").filter(Boolean);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("view=canvas&report=1&scale=1&page=p2");
    expect(calls[1]).toContain("view=canvas&page=p2");

    const bad = runExport(doc, { page: "missing", out: outPng }, fake);
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('no page matching "missing"');
    fs.rmSync(outPng, { force: true });
  });
});

describe("fish export --pages", () => {
  let tmp: string;
  let argLog: string;
  let deck: string;
  let fake: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fish-cli-export-batch-"));
    argLog = path.join(tmp, "argv.log");
    if (!shellBuilt) return;

    const canvas = { width: 400, height: 300, unit: "px", background: { type: "solid", color: "#FFFFFF" } };
    const custom = {
      version: "0.1",
      name: "Deck",
      canvas,
      activePageId: "page_cover",
      pages: [
        { id: "page_cover", name: "Cover", canvas, children: [] },
        { id: "page_feature", name: "Feature", canvas, children: [] },
        { id: "page_kit", name: "Components", canvas, children: [] }
      ]
    };
    const html = fs.readFileSync(doc, "utf8");
    deck = path.join(tmp, "deck.fish.html");
    fs.writeFileSync(
      deck,
      html.replace(
        /<script\s+id=["']design-doc["'][^>]*>[\s\S]*?<\/script>/i,
        `<script id="design-doc" type="application/json">${JSON.stringify(custom)}</script>`
      )
    );

    fake = writeFakeBrowser(
      tmp,
      "batch-browser.sh",
      [
        'printf "%s\\n" "$*" >> "' + argLog + '"',
        'for arg in "$@"; do',
        '  case "$arg" in',
        '    --screenshot=*) printf "PNG" > "${arg#--screenshot=}" ;;',
        "  esac",
        "done",
        'echo \'<html><body><script id="fish-report" type="application/json">{"ok":true,"window":"400x300","expected":"400x300"}</script></body></html>\''
      ].join("\n")
    );
  });

  afterEach(() => {
    fs.rmSync(argLog, { force: true });
  });

  (shellBuilt ? it : it.skip)("writes one id-named file per named page", () => {
    const outDir = path.join(tmp, "shots-named");
    const res = runExport(deck, { pages: "Cover,page_feature", outDir }, fake);
    expect(res.code).toBe(0);
    expect(fs.existsSync(path.join(outDir, "deck--page_cover.png"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "deck--page_feature.png"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "deck--page_kit.png"))).toBe(false);

    const calls = fs.readFileSync(argLog, "utf8").split("\n").filter(Boolean);
    expect(calls).toHaveLength(4);
    expect(calls[0]).toContain("page=page_cover");
    expect(calls[2]).toContain("page=page_feature");
  });

  (shellBuilt ? it : it.skip)("exports every page but the excluded one", () => {
    const outDir = path.join(tmp, "shots-all");
    const res = runExport(deck, { allPages: true, exclude: "Components", outDir }, fake);
    expect(res.code).toBe(0);
    expect(fs.readdirSync(outDir).sort()).toEqual(["deck--page_cover.png", "deck--page_feature.png"]);
  });

  (shellBuilt ? it : it.skip)("refuses a page name it cannot resolve, before launching a browser", () => {
    const res = runExport(deck, { pages: "page_cover,missing", outDir: path.join(tmp, "shots-bad") }, "/nonexistent/browser");
    expect(res.code).toBe(2);
    expect(res.out).toContain('no page matching "missing"');
  });

  (shellBuilt ? it : it.skip)("refuses --out for a batch instead of overwriting one file", () => {
    const res = runExport(deck, { pages: "page_cover", out: path.join(tmp, "one.png") }, "/nonexistent/browser");
    expect(res.code).toBe(2);
    expect(res.out).toContain("use --out-dir");
  });
});
