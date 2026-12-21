import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push(!!ok);
};

const DOC = {
  version: "0.1",
  canvas: { width: 1200, height: 800 },
  pages: [
    {
      id: "p1",
      name: "Page 1",
      children: [
        {
          id: "l_rot",
          type: "line",
          name: "RotatedLine",
          x: 100,
          y: 120,
          dx: 125,
          dy: 0,
          width: 125,
          height: 0,
          rotation: 30,
          strokes: [{ color: "#FFFFFF", width: 2 }]
        },
        {
          id: "a_diag",
          type: "arrow",
          name: "LegacyArrow",
          x: 300,
          y: 120,
          dx: 30,
          dy: 40,
          width: 30,
          height: 40,
          strokes: [{ color: "#FFFFFF", width: 2 }]
        }
      ]
    }
  ]
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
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

await page.evaluate(async (doc) => {
  const bridge = window.__FISH_BRIDGE__;
  bridge.applyDoc(window.__fish.normalize(doc).document);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 90))));
}, DOC);

const select = async (id) => {
  await page.evaluate((elId) => window.__FISH_BRIDGE__.selectElement(elId), id);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
};

await select("l_rot");
const lineFields = await page.evaluate(() => {
  const size = document.querySelector('[data-inspector-section="size"]');
  const w = size?.querySelector('input[data-scrub-field="W"]');
  const h = size?.querySelector('input[data-scrub-field="H"]');
  const lock = size?.querySelector('button[data-aspect-lock]');
  return {
    wVal: w?.value,
    wDisabled: w?.disabled,
    hVal: h?.value,
    hDisabled: h?.disabled,
    lockDisabled: lock?.disabled
  };
});

check("line W shows 125 and is enabled", lineFields.wVal === "125" && !lineFields.wDisabled, JSON.stringify(lineFields));
check("line H shows 0 and is locked (disabled)", lineFields.hVal === "0" && lineFields.hDisabled === true, JSON.stringify(lineFields));
check("line aspect lock button is disabled", lineFields.lockDisabled === true, JSON.stringify(lineFields));

const wInput = page.locator('[data-inspector-section="size"] input[data-scrub-field="W"]');
await wInput.click();
await wInput.fill("200");
await wInput.press("Enter");
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const afterLineEdit = await page.evaluate(() => {
  const el = window.__FISH_BRIDGE__.getDoc().pages[0].children.find((c) => c.id === "l_rot");
  return { dx: el?.dx, dy: el?.dy, width: el?.width, height: el?.height, rotation: el?.rotation };
});
check(
  "editing W on rotated line changes length along angle and keeps H=0",
  afterLineEdit.dx === 200 &&
    afterLineEdit.dy === 0 &&
    afterLineEdit.width === 200 &&
    afterLineEdit.height === 0 &&
    afterLineEdit.rotation === 30,
  JSON.stringify(afterLineEdit)
);

await select("a_diag");
const arrowFields = await page.evaluate(() => {
  const size = document.querySelector('[data-inspector-section="size"]');
  const w = size?.querySelector('input[data-scrub-field="W"]');
  const h = size?.querySelector('input[data-scrub-field="H"]');
  return {
    wVal: w?.value,
    hVal: h?.value,
    hDisabled: h?.disabled
  };
});
check("legacy diagonal arrow (30,40) displays length W=50", arrowFields.wVal === "50", JSON.stringify(arrowFields));
check("legacy diagonal arrow displays H=0 and disabled", arrowFields.hVal === "0" && arrowFields.hDisabled === true, JSON.stringify(arrowFields));

await wInput.click();
await wInput.fill("100");
await wInput.press("Enter");
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const afterArrowEdit = await page.evaluate(() => {
  const el = window.__FISH_BRIDGE__.getDoc().pages[0].children.find((c) => c.id === "a_diag");
  return { dx: el?.dx, dy: el?.dy, width: el?.width, height: el?.height, rotation: el?.rotation };
});
check(
  "editing W on legacy diagonal arrow canonicalizes to dx=100, dy=0, H=0 and angle in rotation",
  afterArrowEdit.dx === 100 &&
    afterArrowEdit.dy === 0 &&
    afterArrowEdit.width === 100 &&
    afterArrowEdit.height === 0 &&
    Math.abs((afterArrowEdit.rotation ?? 0) - 53.13) < 0.05,
  JSON.stringify(afterArrowEdit)
);

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
