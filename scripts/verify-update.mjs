#!/usr/bin/env node

import { chromium } from "playwright";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PORT = Number(process.env.UPDATE_VERIFY_PORT || 8791);
const SHELL = path.resolve(process.cwd(), "dist/index.html");
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `\n      ${detail}` : ""}`);
};
const same = (name, actual, expected) =>
  check(name, actual === expected, `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);

const work = mkdtempSync(path.join(tmpdir(), "fish-update-verify-"));
const originalShell = existsSync(SHELL) ? readFileSync(SHELL) : null;
const buildShell = (env) => {
  const mergedEnv = { ...process.env, ...env };
  execFileSync("npx", ["vite", "build"], { stdio: "pipe", env: mergedEnv });
  execFileSync("node", ["scripts/compress-shell.mjs"], { stdio: "pipe", env: mergedEnv });
};

let server;
try {
  const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"));
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const privateJwk = pair.privateKey.export({ format: "jwk" });
  const publicKey = JSON.stringify(pair.publicKey.export({ format: "jwk" }));

  console.log(`building a throwaway release around v${pkg.version}…`);
  buildShell({
    FISH_UPDATE_MANIFEST_URL: `http://127.0.0.1:${PORT}/manifest.json`,
    FISH_UPDATE_PUBLIC_KEY: publicKey
  });

  const shell = readFileSync(SHELL);
  const [major, minor, patch] = pkg.version.split(".").map(Number);
  const newer = `${major}.${minor}.${patch + 1}`;
  const payload = JSON.stringify(
    {
      app: "fish",
      version: newer,
      url: `http://127.0.0.1:${PORT}/index.html`,
      sha256: createHash("sha256").update(shell).digest("hex")
    },
    null,
    2
  );
  const signature = sign("sha256", Buffer.from(payload, "utf8"), {
    key: createPrivateKey({ key: privateJwk, format: "jwk" }),
    dsaEncoding: "ieee-p1363"
  }).toString("base64");

  const files = {
    "/index.html": ["text/html; charset=utf-8", shell],
    "/manifest.json": ["application/json", Buffer.from(JSON.stringify({ payload, sig: signature }))]
  };
  server = createServer((req, res) => {
    const hit = files[req.url.split("?")[0]];
    if (!hit) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": hit[0] });
    res.end(hit[1]);
  });
  await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.waitForFunction(() => !!window.__FISH_BRIDGE__);
  await page.evaluate(() => {
    const bridge = window.__FISH_BRIDGE__;
    bridge.applyDoc({ ...bridge.getDoc(), name: "Update Verify Document" });
  });

  const badged = await page
    .waitForSelector("[data-update-badge]", { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  check("the launch check found the release and badged the entry", badged);
  if (!badged) {
    await page.evaluate(() => document.querySelector("[data-update-button]").click());
    await page.waitForTimeout(400);
    const said = await page.evaluate(
      () => document.querySelector("[data-update-status]")?.textContent?.trim() ?? "(no panel)"
    );
    throw new Error(`the panel says: ${said}${errors.length ? ` | ${errors.join(" | ")}` : ""}`);
  }

  await page.evaluate(() => document.querySelector("[data-update-button]").click());
  await page.waitForSelector("[data-update-apply]");
  same("the panel names the newer version", (await page.textContent("[data-update-status]")).trim(),
    `Version ${newer} is available.`);
  check(
    "the apply row admits it has to ask where to save",
    /Update this file…/.test(await page.textContent("[data-update-apply]"))
  );

  await page.evaluate(() => {
    delete window.showSaveFilePicker;
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.evaluate(() => document.querySelector("[data-update-apply]").click())
  ]);
  const saved = path.join(work, "saved.html");
  await download.saveAs(saved);
  const written = readFileSync(saved, "utf8");

  check("the written file is a shell", written.includes('id="fish-rt"'));
  check("it carries the document across untouched", written.includes("Update Verify Document"));
  same("one document block, not two", written.match(/id="design-doc"/g).length, 1);
  check(
    "it says honestly that this tab is still the old runtime",
    /keeps running/.test(await page.textContent("[data-update-status]"))
  );
  check("no console errors", errors.length === 0, errors.join("\n      "));
  await browser.close();
} catch (e) {
  check(`rehearsal ran to the end (${e instanceof Error ? e.message : String(e)})`, false);
} finally {
  server?.close();
  rmSync(work, { recursive: true, force: true });
  if (originalShell) {
    console.log("\nrestoring previous dist/index.html…");
    writeFileSync(SHELL, originalShell);
  } else {
    rmSync(SHELL, { force: true });
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);