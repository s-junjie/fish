import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push({ name, ok: !!ok });
};

const POPOVER = '[data-transform-more-popover="true"]';
const OFFSET_HINT = '[data-transform-hint="offset"]';
const OFFSET_OPEN = '[data-transform-hint-open="offset"]';
const OFFSET_RESET = '[data-transform-hint-reset="offset"]';
const SCALE_HINT = '[data-transform-hint="scale"]';
const SCALE_OPEN = '[data-transform-hint-open="scale"]';
const SCALE_RESET = '[data-transform-hint-reset="scale"]';

const DOC = {
  version: "0.1",
  canvas: { width: 1600, height: 1000 },
  pages: [
    {
      id: "p1",
      name: "Page 1",
      children: [
        {
          id: "plain",
          type: "rect",
          name: "Plain",
          x: 40,
          y: 40,
          width: 349,
          height: 620,
          fills: [{ type: "solid", color: "#30A46C" }]
        },
        {
          id: "scaled",
          type: "rect",
          name: "Scaled",
          x: 500,
          y: 40,
          width: 439,
          height: 620,
          scaleX: 1.3,
          scaleY: 1.3,
          fills: [{ type: "solid", color: "#3E63DD" }]
        },
        {
          id: "offsetted",
          type: "rect",
          name: "Offsetted",
          x: 100,
          y: 200,
          width: 160,
          height: 100,
          offsetX: 12,
          offsetY: -4,
          fills: [{ type: "solid", color: "#E5484D" }]
        },
        {
          id: "hover_offset",
          type: "rect",
          name: "HoverOffset",
          x: 1050,
          y: 40,
          width: 120,
          height: 80,
          fills: [{ type: "solid", color: "#F76B15" }],
          hover: {
            offsetX: 10
          }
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

const selectAndWait = async (ids) => {
  await page.evaluate(async (list) => {
    const bridge = window.__FISH_BRIDGE__;
    if (list.length === 1) bridge.selectElement(list[0]);
    else bridge.selectElements(list);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 90))));
  }, ids);
};

await selectAndWait(["plain"]);
const plainState = await page.evaluate(({ offsetHint, scaleHint }) => ({
  offsetCount: document.querySelectorAll(offsetHint).length,
  scaleCount: document.querySelectorAll(scaleHint).length
}), { offsetHint: OFFSET_HINT, scaleHint: SCALE_HINT });
check(
  "default element renders no offset or scale hint",
  plainState.offsetCount === 0 && plainState.scaleCount === 0,
  JSON.stringify(plainState)
);

await selectAndWait(["scaled"]);
const scaledState = await page.evaluate(({ scaleHint, scaleOpen }) => {
  const hint = document.querySelector(scaleHint);
  const btn = document.querySelector(scaleOpen);
  return {
    inSizeSection: !!hint?.closest('[data-inspector-section="size"]'),
    text: btn?.textContent ?? "",
    title: btn?.getAttribute("title") ?? ""
  };
}, { scaleHint: SCALE_HINT, scaleOpen: SCALE_OPEN });
check(
  "scaled element shows ×1.3 hint inside size section with rendered dimensions in title",
  scaledState.inSizeSection && scaledState.text.includes("×1.3") && scaledState.title.includes("570.7 × 806"),
  JSON.stringify(scaledState)
);

await page.click('[data-inspector-header="transform-position"]');
await page.waitForTimeout(100);
await page.click(SCALE_OPEN);
await page.waitForSelector(POPOVER);
check(
  "clicking scale hint opens Transform settings even when Position is collapsed",
  (await page.locator(POPOVER).count()) === 1
);
await page.keyboard.press("Escape");
await page.waitForTimeout(120);
await page.click('[data-inspector-header="transform-position"]');
await page.waitForTimeout(100);

await page.click(SCALE_RESET);
await page.waitForTimeout(140);
const afterScaleReset = await page.evaluate(({ scaleHint }) => {
  const el = window.__FISH_BRIDGE__.getElements().find((item) => item.id === "scaled");
  return {
    scaleX: el?.scaleX,
    scaleY: el?.scaleY,
    width: el?.width,
    height: el?.height,
    hintCount: document.querySelectorAll(scaleHint).length
  };
}, { scaleHint: SCALE_HINT });
check(
  "resetting scale clears scaleX/scaleY, preserves box dimensions, and hides hint",
  afterScaleReset.scaleX === undefined &&
    afterScaleReset.scaleY === undefined &&
    afterScaleReset.width === 439 &&
    afterScaleReset.height === 620 &&
    afterScaleReset.hintCount === 0,
  JSON.stringify(afterScaleReset)
);

await selectAndWait(["offsetted"]);
const offsetState = await page.evaluate(({ offsetOpen }) => {
  const btn = document.querySelector(offsetOpen);
  return {
    text: btn?.textContent ?? "",
    title: btn?.getAttribute("title") ?? ""
  };
}, { offsetOpen: OFFSET_OPEN });
check(
  "offset element shows +12, -4 hint with rendered coordinates in title",
  offsetState.text.includes("+12, -4") && offsetState.title.includes("112, 196"),
  JSON.stringify(offsetState)
);

await page.click(OFFSET_OPEN);
await page.waitForSelector(POPOVER);
check(
  "clicking offset hint opens Transform settings popover",
  (await page.locator(POPOVER).count()) === 1
);
await page.keyboard.press("Escape");
await page.waitForTimeout(120);

await page.click(OFFSET_RESET);
await page.waitForTimeout(140);
const afterOffsetReset = await page.evaluate(({ offsetHint }) => {
  const el = window.__FISH_BRIDGE__.getElements().find((item) => item.id === "offsetted");
  return {
    offsetX: el?.offsetX,
    offsetY: el?.offsetY,
    x: el?.x,
    y: el?.y,
    hintCount: document.querySelectorAll(offsetHint).length
  };
}, { offsetHint: OFFSET_HINT });
check(
  "resetting offset clears offsetX/offsetY, preserves x/y, and hides hint",
  afterOffsetReset.offsetX === undefined &&
    afterOffsetReset.offsetY === undefined &&
    afterOffsetReset.x === 100 &&
    afterOffsetReset.y === 200 &&
    afterOffsetReset.hintCount === 0,
  JSON.stringify(afterOffsetReset)
);

await page.evaluate(async () => {
  const bridge = window.__FISH_BRIDGE__;
  const doc = bridge.getDoc();
  doc.pages[0].children = doc.pages[0].children.map((el) =>
    el.id === "scaled" ? { ...el, scaleX: 1.3, scaleY: 1.3 } : el
  );
  bridge.applyDoc(doc);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 90))));
  bridge.selectElements(["plain", "scaled"]);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 90))));
});

const multiState = await page.evaluate(({ scaleOpen }) => ({
  hValue: document.querySelector('[data-ui-panel="right"] [data-scrub-field="H"]')?.value,
  hintText: document.querySelector(scaleOpen)?.textContent ?? ""
}), { scaleOpen: SCALE_OPEN });
check(
  "multi-selection with mixed scale shows Mixed hint while H displays shared 620",
  multiState.hValue === "620" && multiState.hintText.includes("Mixed"),
  JSON.stringify(multiState)
);

await page.click(SCALE_RESET);
await page.waitForTimeout(140);
const afterMultiReset = await page.evaluate(({ scaleHint }) => {
  const all = window.__FISH_BRIDGE__.getElements();
  const plain = all.find((e) => e.id === "plain");
  const scaled = all.find((e) => e.id === "scaled");
  return {
    plainH: plain?.height,
    scaledH: scaled?.height,
    scaledX: scaled?.scaleX,
    scaledY: scaled?.scaleY,
    hintCount: document.querySelectorAll(scaleHint).length
  };
}, { scaleHint: SCALE_HINT });
check(
  "resetting scale in multi-selection clears scaled member, keeps 620 height on both, and hides hint",
  afterMultiReset.plainH === 620 &&
    afterMultiReset.scaledH === 620 &&
    afterMultiReset.scaledX === undefined &&
    afterMultiReset.scaledY === undefined &&
    afterMultiReset.hintCount === 0,
  JSON.stringify(afterMultiReset)
);

await selectAndWait(["hover_offset"]);
await page.click('[data-element-state-toggle="true"]');
await page.waitForTimeout(140);
const hoverState = await page.evaluate(({ offsetHint }) => ({
  state: document.querySelector('[data-element-state-toggle="true"]')?.getAttribute("data-element-state"),
  offsetHintCount: document.querySelectorAll(offsetHint).length,
  inlineOffsetVisible: !!document.querySelector('[data-scrub-field="ΔX"]')
}), { offsetHint: OFFSET_HINT });
check(
  "hover state hides offset hint because OffsetScaleFields are already inline",
  hoverState.state === "hover" && hoverState.offsetHintCount === 0 && hoverState.inlineOffsetVisible,
  JSON.stringify(hoverState)
);

check("no page errors", errors.length === 0, errors[0] ?? "");

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
