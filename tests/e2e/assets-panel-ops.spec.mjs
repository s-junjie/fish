import { chromium } from "playwright";
import { pathToFileURL } from "url";
import fs from "node:fs";
import os from "node:os";
import path from "path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, actual, expected) =>
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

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

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const DOC = {
  version: "0.1",
  canvas: { width: 1200, height: 800 },
  pages: [
    {
      id: "p1",
      name: "Page 1",
      canvas: { width: 1200, height: 800 },
      children: [
        {
          id: "photo",
          type: "rect",
          name: "Photo",
          x: 100,
          y: 100,
          width: 200,
          height: 140,
          fills: [{ type: "image", assetId: "asset_used" }]
        },
        {
          id: "badge_master",
          type: "component",
          name: "Badge",
          x: 400,
          y: 100,
          width: 80,
          height: 32,
          fills: [{ type: "solid", color: "#F97316" }],
          children: []
        }
      ]
    }
  ],
  activePageId: "p1",
  assets: [
    { id: "asset_used", name: "hero.png", uri: PNG, width: 640, height: 480 },
    { id: "asset_unused", name: "orphan.png", uri: PNG, width: 320, height: 240 }
  ]
};

const IMPORTED = {
  version: "0.1",
  canvas: { width: 100, height: 100 },
  pages: [
    {
      id: "p1",
      name: "Page 1",
      children: [
        {
          id: "foreign_chip",
          type: "component",
          name: "Imported Chip",
          x: 0,
          y: 0,
          width: 60,
          height: 24,
          fills: [{ type: "solid", color: "#22C55E" }],
          children: []
        }
      ]
    }
  ],
  activePageId: "p1"
};

const fishHtml = `<html><body>\n<script id="design-doc" type="application/json">\n${JSON.stringify(IMPORTED, null, 2)}\n</script>\n</body></html>`;
const importPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fish-import-")), "components.fish.html");
fs.writeFileSync(importPath, fishHtml, "utf8");

await page.evaluate((doc) => window.__FISH_BRIDGE__.applyDoc(JSON.parse(JSON.stringify(doc))), DOC);
await page.waitForTimeout(250);

const docState = () =>
  page.evaluate(() => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    return {
      assets: (doc.assets || []).map((a) => a.id),
      componentNames: window.__FISH_BRIDGE__
        .getElements()
        .filter((e) => e.type === "component")
        .map((e) => e.name),
      photoFill: window.__FISH_BRIDGE__.getElements().find((e) => e.id === "photo")?.fills?.[0]?.assetId ?? null
    };
  });

const openAssets = async () => {
  await page.click('[data-toggle-left-assets="true"]');
  await page.waitForSelector('[data-asset-page="__doc__"]');
  await page.waitForTimeout(250);
};
const switchTo = async (label) => {
  await page.evaluate((l) => {
    const tab = [...document.querySelectorAll('[data-asset-doctabs="true"] button')].find(
      (b) => b.textContent?.trim() === l
    );
    tab?.click();
  }, label);
  await page.waitForTimeout(250);
};
const usageOf = (id) => page.innerText(`[data-asset-usage="${id}"]`);

await openAssets();
check("an asset the page paints reports one use", await usageOf("asset_used"), "1");
check("an asset nothing paints reports zero", await usageOf("asset_unused"), "0");
check("the page counts with an unused one", await page.locator('[data-testid="assets-clean-unused"]').count(), 1);
check(
  "and says how many it would remove",
  (await page.innerText('[data-testid="assets-clean-unused"]')).includes("1"),
  true
);

await page.click('[data-testid="assets-clean-unused"]');
await page.waitForTimeout(300);
const cleaned = await docState();
check("cleaning drops the unreferenced asset", cleaned.assets, ["asset_used"]);
check("and leaves the fill that uses the other one alone", cleaned.photoFill, "asset_used");
check("the button goes away once nothing is unused", await page.locator('[data-testid="assets-clean-unused"]').count(), 0);
check("the painted asset still counts as used", await usageOf("asset_used"), "1");

await switchTo("Components");
check("the document's component is listed", await page.locator('[data-asset-component="badge_master"]').count(), 1);
await page.hover('[data-asset-component="badge_master"]');
await page.waitForTimeout(150);
await page.click('[data-asset-locate="badge_master"]');
await page.waitForTimeout(250);
check(
  "locating a component selects its master",
  await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds()),
  ["badge_master"]
);

await page.setInputFiles('input[name="asset-file"]', importPath);
await page.waitForTimeout(700);
const imported = await docState();
check("importing a file adds the components it carries", imported.componentNames.sort(), ["Badge", "Imported Chip"]);
check(
  "and the list shows the new one",
  (await page.locator("[data-asset-component]").count()) >= 1 &&
    (await page.innerText("[data-asset-scroll]")).includes("Imported Chip"),
  true
);

await switchTo("Images");
check("the grid view is the one that was restored", await page.getAttribute("[data-asset-scroll]", "data-asset-view"), "grid");
await page.click('[data-asset-view-toggle] button[title="List view"]');
await page.waitForTimeout(200);
check("the toggle switches to a list", await page.getAttribute("[data-asset-scroll]", "data-asset-view"), "list");

await page.click('[data-toggle-left-layers="true"]');
await page.waitForTimeout(200);
await openAssets();
check("the chosen view survives closing the panel", await page.getAttribute("[data-asset-scroll]", "data-asset-view"), "list");

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  -> ${JSON.stringify(r.actual)} (expected ${JSON.stringify(r.expected)})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
