import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const CURRENT = "Viaoda Libre";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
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

await page.evaluate(async (family) => {
  const doc = window.__fish.normalize({
    version: "0.1",
    name: "Font picker current",
    canvas: { width: 800, height: 600 },
    pages: [{
      id: "p1",
      name: "Page 1",
      children: [{
        id: "a",
        type: "text",
        name: "Headline",
        content: "Set in a family near the end of the list",
        x: 40,
        y: 40,
        width: 300,
        height: 40,
        style: { fontFamily: family, fontSize: 24 }
      }]
    }]
  }).document;
  window.__FISH_BRIDGE__.applyDoc(doc);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120))));
  window.__FISH_BRIDGE__.selectElement("a");
}, CURRENT);
await page.waitForTimeout(150);

const trigger = page.locator("[data-font-trigger]").first();
await trigger.waitFor({ timeout: 5000 });
check("the trigger shows the current family", (await trigger.innerText()).trim() === CURRENT, await trigger.innerText());

const state = () => page.evaluate(() => {
  const panel = document.querySelector("[data-font-panel]");
  const rows = [...(panel?.querySelectorAll("[data-font-row]") ?? [])];
  const active = rows.find((r) => r.className.split(/\s+/).includes("bg-raised"));
  return {
    active: active?.getAttribute("data-font-family") ?? null,
    checked: rows.filter((r) => r.querySelector("svg")).map((r) => r.getAttribute("data-font-family")),
    scrollTop: rows[0]?.parentElement?.scrollTop ?? 0
  };
});

await trigger.click();
await page.waitForSelector("[data-font-panel]");
await page.waitForTimeout(250);
const opened = await state();
check("the current family is highlighted on open", opened.active === CURRENT, String(opened.active));
check("the current family carries the check mark", opened.checked.includes(CURRENT), JSON.stringify(opened.checked));
check("the list is scrolled to the current family", opened.scrollTop > 0, String(opened.scrollTop));

await page.locator('[data-font-panel] input[name="font-search"]').fill("Poppins");
await page.waitForTimeout(100);
const searched = await state();
check("typing a query moves the highlight to the first result", searched.active === "Poppins", String(searched.active));

await page.keyboard.press("Escape");
await page.waitForTimeout(80);
await trigger.click();
await page.waitForSelector("[data-font-panel]");
await page.waitForTimeout(250);
const reopened = await state();
check("reopening restores the current family", reopened.active === CURRENT, String(reopened.active));

check("no page errors", errors.length === 0, errors.join(" | "));

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
