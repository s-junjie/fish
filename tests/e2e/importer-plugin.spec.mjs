import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const manifest = JSON.parse(fs.readFileSync(path.resolve("src/plugins/importer/plugin.json"), "utf8"));
const pluginPath = path.resolve("dist-plugins", manifest.id, manifest.version, "plugin.js");
if (!fs.existsSync(pluginPath)) {
  console.error(`missing ${pluginPath} — run npm run plugin:build`);
  process.exit(1);
}

const results = [];
const errors = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-importer-e2e-"));
const assetsDir = path.join(tmpDir, "assets-folder");
fs.mkdirSync(assetsDir, { recursive: true });
fs.writeFileSync(
  path.join(assetsDir, "local-chip.png"),
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAIAQMAAAD+wSzIAAAABlBMVEX///+/v7+jQ3Y5AAAADklEQVQI12P4AIX8EAgALgAD/aNpbtEAAAAASUVORK5CYII=",
    "base64"
  )
);
const htmlWithMissing = path.join(tmpDir, "missing-img.html");
fs.writeFileSync(
  htmlWithMissing,
  `<!doctype html><html><body style="margin:0"><div style="width:200px;padding:12px;background:#ffffff"><img src="./local-chip.png" width="32" height="32"/><p>Card text</p></div></body></html>`
);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__);
await page.waitForSelector('[data-toggle-right-inspector="true"]', { timeout: 5000 }).catch(() => {});
await page.evaluate(() => {
  const btn = document.querySelector('[data-toggle-right-inspector="true"]');
  const bar = btn?.closest('[data-ui-panel="top"]');
  if (btn && bar && getComputedStyle(bar).pointerEvents !== "none" && !document.querySelector('[data-ui-panel="right"]')) btn.click();
});
await page.waitForTimeout(80);
await page.evaluate(() => {
  const panel = document.querySelector('[data-ui-panel="right"]');
  if (panel?.getAttribute("data-panel-placement") === "floating") document.querySelector('[data-right-dock-toggle="true"]')?.click();
});
await page.waitForTimeout(60);
await page.evaluate(() => {
  const t = document.querySelector('[data-contextual-toggle="true"]');
  if (t && t.getAttribute("aria-pressed") === "true") t.click();
});
await page.waitForTimeout(60);

// 1. Before installing fish.importer, pasting a clip warns cleanly without crashing.
const clipPayload = JSON.stringify({
  format: "fish-html-clip",
  version: "0.1",
  title: "Clip Card",
  mode: "element",
  html: `<div style="width:160px;height:60px;background:#0D6EFD;color:#FFFFFF;padding:12px">Clipped</div>`
});
await page.evaluate((text) => {
  const dt = new DataTransfer();
  dt.setData("text/plain", text);
  window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
}, clipPayload);
await page.waitForSelector("[data-hint]", { timeout: 5000 });
const hintText = await page.locator("[data-hint]").innerText();
check(
  "uninstalled importer prompts user to install Import plugin on paste",
  /Install the Import plugin/i.test(hintText),
  hintText
);

// 2. Install fish.importer via Resources.
await page.click('[data-tool="resources"]');
await page.waitForSelector('input[name="resource-search"]');
await page.setInputFiles('input[type="file"][name="resource-file"]', pluginPath);
await page.waitForSelector('[data-fish-plugin="fish.importer"]', { timeout: 15000 });

// 3. Canvas paste handoff while plugin is installed imports the HTML clip.
await page.evaluate((text) => {
  const dt = new DataTransfer();
  dt.setData("text/plain", text);
  window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
}, clipPayload);
await page.waitForFunction(
  () => JSON.stringify(window.__FISH_BRIDGE__.getElements()).includes("Clipped"),
  null,
  { timeout: 15000 }
);
check("installed importer handles fish-html-clip paste handoff", true);

// 4. Undo removes the imported clip; Redo brings it back.
await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
await page.waitForFunction(
  () => !JSON.stringify(window.__FISH_BRIDGE__.getElements()).includes("Clipped"),
  null,
  { timeout: 5000 }
);
check("undo reverts imported elements", true);
await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+z" : "Control+Shift+z");
await page.waitForFunction(
  () => JSON.stringify(window.__FISH_BRIDGE__.getElements()).includes("Clipped"),
  null,
  { timeout: 5000 }
);
check("redo restores imported elements", true);

// 5. Importing HTML with missing local image shows MissingAssetsBar and resolves via folder pick.
await page.setInputFiles('[data-fish-plugin="fish.importer"] input[name="importer-file"]', htmlWithMissing);
await page.waitForSelector('[data-fish-plugin="fish.importer"] [data-asset-notice="true"]', { timeout: 15000 });
check("missing local image renders MissingAssetsBar inside plugin panel", true);

await page.setInputFiles('[data-fish-plugin="fish.importer"] input[name="importer-asset-directory"]', assetsDir);
await page.waitForFunction(
  () => !document.querySelector('[data-fish-plugin="fish.importer"] [data-asset-notice="true"]'),
  null,
  { timeout: 10000 }
);
const assetCount = await page.evaluate(() => (window.__FISH_BRIDGE__.getDoc().assets || []).length);
check("selecting asset folder attaches missing image and dismisses bar", assetCount > 0, `assets=${assetCount}`);

await browser.close();
fs.rmSync(tmpDir, { recursive: true, force: true });

check("no page errors", errors.length === 0, errors.join(" | "));
if (results.some((r) => !r)) process.exit(1);
console.log(`\n${results.length}/${results.length} passed`);
