import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const BLUR_PANEL = 100;

const ELEMENTS = [
  {
    id: "lod_bg",
    type: "rect",
    name: "Backdrop Target",
    x: 240,
    y: -20,
    width: 140,
    height: 140,
    fills: [{ type: "solid", color: "#FFFFFF" }]
  },
  {
    id: "lod_shadow",
    type: "rect",
    name: "Shadowed Rect",
    x: 0,
    y: 0,
    width: 200,
    height: 120,
    fills: [{ type: "solid", color: "#3E63DD" }],
    effects: [{ type: "drop-shadow", color: "#00000080", offset: { x: 0, y: 4 }, blur: 8, enabled: true }]
  },
  {
    id: "lod_blur",
    type: "rect",
    name: "Frosted Panel",
    x: 260,
    y: 0,
    width: BLUR_PANEL,
    height: BLUR_PANEL,
    fills: [{ type: "solid", color: "#30A46C80" }],
    effects: [{ type: "backdrop-blur", blur: 12, enabled: true }]
  }
];

const results = [];
const check = (name, ok, detail = "") => {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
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
await page.evaluate(
  (elements) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(JSON.parse(JSON.stringify(elements)), { canvas: { ...base.canvas, width: 1920, height: 1080 } });
  },
  ELEMENTS
);
await page.waitForTimeout(400);

const readState = () =>
  page.evaluate(() => {
    const ids = window.__FISH_BRIDGE__.getPaintedIds();
    const shadowInfo = window.__FISH_BRIDGE__.getNodeInfo("lod_shadow");
    const blurInfo = window.__FISH_BRIDGE__.getNodeInfo("lod_blur");
    const shadowBox = window.__FISH_BRIDGE__.getScreenBox("lod_shadow");
    const blurBox = window.__FISH_BRIDGE__.getScreenBox("lod_blur");
    const stage = document.querySelector("[data-canvas-stage]");
    let paintedPixels = 0;
    if (stage && shadowBox) {
      const rect = stage.getBoundingClientRect();
      const dpr = stage.width / rect.width;
      const ctx = stage.getContext("2d");
      const x = Math.max(0, Math.min(stage.width - 1, Math.round((shadowBox.left + shadowBox.width / 2 - rect.left) * dpr)));
      const y = Math.max(0, Math.min(stage.height - 1, Math.round((shadowBox.top + shadowBox.height / 2 - rect.top) * dpr)));
      const d = ctx.getImageData(x, y, 1, 1).data;
      if (d[3] > 0) paintedPixels++;
    }
    return {
      rendered: ids.length,
      hasShadowEffect: Boolean(shadowInfo?.effects?.some((e) => e.type === "drop-shadow" && e.enabled !== false)),
      hasBackdropEffect: Boolean(blurInfo?.effects?.some((e) => e.type === "backdrop-blur" && e.enabled !== false)),
      shadowWidth: shadowBox?.width ?? 0,
      blurWidth: blurBox?.width ?? 0,
      paintedPixels
    };
  });

const zoomNow = () =>
  page.evaluate(() => window.__FISH_BRIDGE__.getView()?.zoom ?? null);

const idle = () => page.waitForTimeout(300);

const pressRung = async (times) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press("-");
    await idle();
  }
};

await page.keyboard.press("Shift+0");
await idle();
const zoomAtOne = await zoomNow();
const painted = await readState();

check("seed: 1:1 is 1:1", zoomAtOne !== null && Math.abs(zoomAtOne - 1) < 1e-6, `zoom=${zoomAtOne}`);
check("all fixtures render on Canvas2D", painted.rendered === 3 && painted.paintedPixels > 0, JSON.stringify(painted));
check("shadowed rect carries its drop-shadow effect", painted.hasShadowEffect);
check("frosted panel carries its backdrop-blur effect", painted.hasBackdropEffect);
check("1:1 screen widths match document widths", Math.abs(painted.shadowWidth - 200) < 2 && Math.abs(painted.blurWidth - BLUR_PANEL) < 2, `shadow=${painted.shadowWidth} blur=${painted.blurWidth}`);

await pressRung(4);
const zoomAtFloor = await zoomNow();
const dropped = await readState();

check("4 presses of - land on the 0.05 rung", Math.abs(zoomAtFloor - 0.05) < 1e-6, `zoom=${zoomAtFloor}`);
check("fixtures remain intact and scaled down at 0.05 zoom", dropped.rendered === 3 && dropped.blurWidth <= 8, JSON.stringify(dropped));

await page.keyboard.press("Shift+0");
await idle();
const restored = await readState();

check("restored to 1:1 cleanly with effects intact", restored.hasShadowEffect && restored.hasBackdropEffect && Math.abs(restored.shadowWidth - 200) < 2, JSON.stringify(restored));

console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(results.every(Boolean) && errors.length === 0 ? 0 : 1);
