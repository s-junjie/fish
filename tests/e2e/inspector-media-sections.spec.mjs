import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ name, ok, actual, expected });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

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

const DOC = {
  version: "0.1",
  canvas: { width: 1200, height: 800, background: { type: "solid", color: "#FFFFFF" } },
  pages: [
    {
      id: "p1",
      name: "Page 1",
      canvas: { width: 1200, height: 800, background: { type: "solid", color: "#FFFFFF" } },
      children: [
        {
          id: "slideA",
          type: "frame",
          name: "Slide A",
          x: 80,
          y: 80,
          width: 360,
          height: 240,
          fills: [{ type: "solid", color: "#F1F5F9" }],
          children: []
        },
        {
          id: "slideB",
          type: "frame",
          name: "Slide B",
          x: 500,
          y: 80,
          width: 360,
          height: 240,
          fills: [{ type: "solid", color: "#E2E8F0" }],
          children: []
        },
        {
          id: "embed",
          type: "html",
          name: "Embed",
          x: 80,
          y: 400,
          width: 360,
          height: 220,
          src: "https://example.com"
        },
        {
          id: "clip",
          type: "video",
          name: "Clip",
          x: 500,
          y: 400,
          width: 320,
          height: 180,
          assetId: "vid"
        }
      ]
    }
  ],
  activePageId: "p1",
  assets: [
    { id: "vid", name: "clip.mp4", uri: "data:video/mp4;base64,AAAA", width: 1280, height: 720, duration: 3.5 }
  ]
};

await page.evaluate((doc) => window.__FISH_BRIDGE__.applyDoc(JSON.parse(JSON.stringify(doc))), DOC);
await page.waitForTimeout(300);

const element = (id) =>
  page.evaluate((elId) => {
    const find = (list) => {
      for (const el of list) {
        if (el.id === elId) return el;
        const hit = find(el.children || []);
        if (hit) return hit;
      }
      return null;
    };
    return find(window.__FISH_BRIDGE__.getElements());
  }, id);
const pageState = () =>
  page.evaluate(() => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    const active = doc.pages.find((p) => p.id === doc.activePageId);
    return {
      startFrameId: active?.startFrameId ?? null,
      presentBackground: active?.presentBackground ?? active?.canvas?.presentBackground ?? doc.canvas?.presentBackground ?? false
    };
  });
const toggle = async (id) => {
  await page.locator(`label:has([data-check-row="${id}"])`).first().click();
  await page.waitForTimeout(320);
};
const select = async (id) => {
  await page.evaluate((elId) => window.__FISH_BRIDGE__.selectElement(elId), id);
  await page.waitForTimeout(250);
};

await select("embed");
check("an HTML layer gets its own section", await page.locator('[data-inspector-section="html"]').count(), 1);
check("reading the URL it carries", await page.inputValue("[data-html-embed-url]"), "https://example.com");
check("and calling it a URL", (await page.innerText('[data-inspector-section="html"]')).includes("URL"), true);

await page.fill("[data-html-embed-url]", "https://fish.example/landing");
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
check("editing the URL writes it to the layer", (await element("embed")).src, "https://fish.example/landing");

await page.fill("[data-html-embed-url]", "not a web address");
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
check("an unusable address is refused rather than stored", (await element("embed")).src, "https://fish.example/landing");
check(
  "and says so where the field is",
  await page.locator('[data-inspector-section="html"] p.text-measure-coral').count(),
  1
);

await toggle("html-always-live");
check("always-live is a switch that lands on the layer", (await element("embed")).alwaysLive, true);

await select("clip");
check("a video layer gets its own section", await page.locator('[data-inspector-section="video"]').count(), 1);
check("showing the source resolution", (await page.innerText('[data-inspector-section="video"]')).includes("1280 × 720"), true);

await page.click('[aria-label="Loop"]');
await page.waitForTimeout(300);
check("loop starts on and the button turns it off", (await element("clip")).loop, false);
await page.click('[aria-label="Loop"]');
await page.waitForTimeout(300);
check("pressing it again turns it back on", (await element("clip")).loop, true);

await page.click('[aria-label="Muted"]');
await page.waitForTimeout(300);
check("muted toggles the same way", (await element("clip")).muted, false);

await toggle("video-autoplay");
check("autoplay is off until it is asked for", (await element("clip")).autoplay, true);

await toggle("video-controls");
check("showing the native controls is on by default", (await element("clip")).controls, false);

await page.click('[data-testid="inspector-tab-prototype"]');
await page.waitForTimeout(250);
await select("slideA");
check("a slide gets its own section", await page.locator('[data-inspector-section="slide"]').count(), 1);
await toggle("slide-skip");
check("skipping a slide is a switch on the slide", (await element("slideA")).slide?.skip, true);
await toggle("slide-skip");
check("and turning it off removes the flag", (await element("slideA")).slide?.skip ?? null, null);

check("the page offers a start frame", await page.locator("[data-prototype-start-frame]").count(), 1);
check("defaulting to automatic", (await pageState()).startFrameId, null);
await page.selectOption("[data-prototype-start-frame]", "slideB");
await page.waitForTimeout(350);
check("choosing one writes it onto the page", (await pageState()).startFrameId, "slideB");
await page.selectOption("[data-prototype-start-frame]", "");
await page.waitForTimeout(350);
check("and choosing automatic clears it", (await pageState()).startFrameId, null);

check("the prototype tab carries the background section", await page.locator('[data-inspector-section="prototype-background"]').count(), 1);
check("unbound from the canvas by default", (await pageState()).presentBackground ?? false, false);
await toggle("prototype-canvas-background");
check("binding it to the canvas background is one switch", (await pageState()).presentBackground, true);
await toggle("prototype-canvas-background");
check("and one switch back", (await pageState()).presentBackground, false);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
