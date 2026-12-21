import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";

// Two stops may legally share an offset, so two marks can sit on one pixel and
// only the top one is reachable by pointer. Pressing the selected twin again
// cycles to the other one — and from that press on, the keyboard has to follow:
// the panel shows the twin, so the arrows must move the twin. When focus stayed
// on the mark that was pressed, the key fell through to the editor instead and
// nudged the layer by a pixel while the ramp did nothing.
const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");

const RECT = {
  id: "tw_rect",
  type: "rect",
  name: "Twin Stops",
  x: 200,
  y: 200,
  width: 240,
  height: 160,
  fills: [
    {
      type: "linear-gradient",
      from: "#FF0000",
      to: "#0000FF",
      angle: 90,
      stops: [
        { color: "#FF0000", offset: 0 },
        { color: "#00FF00", offset: 0.5 },
        { color: "#0000FF", offset: 0.5 }
      ]
    }
  ]
};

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
await page.evaluate((rect) => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  bridge.setElements([JSON.parse(JSON.stringify(rect))], { canvas: { ...base.canvas, width: 2000, height: 1400 } });
}, RECT);
await page.waitForTimeout(700);

const settle = () => page.waitForTimeout(250);
const rectOf = () =>
  page.evaluate(() => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    return doc.pages.find((p) => p.id === doc.activePageId).children.find((e) => e.id === "tw_rect");
  });
const offsets = async () => (await rectOf()).fills[0].stops.map((s) => s.offset);

/** The stop the panel is showing: the one mark wearing the active ring. */
const selected = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-stop-index]")]
      .filter((mark) => {
        const ring = mark.firstElementChild;
        return ring && getComputedStyle(ring).borderColor !== "rgb(255, 255, 255)";
      })
      .map((mark) => Number(mark.dataset.stopIndex))
  );

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("tw_rect"));
await settle();
await page.locator("[data-paint-swatch]").last().click();
await settle();

const bar = await page.locator("[data-gradient-bar]").boundingBox();
const twins = { x: Math.round(bar.x + bar.width * 0.5), y: Math.round(bar.y + bar.height * 0.5) };

const cycleTo = async (wanted) => {
  for (let press = 0; press < 4; press++) {
    await page.mouse.click(twins.x, twins.y);
    await settle();
    if ((await selected()).join() === String(wanted)) return true;
  }
  return false;
};

check("the two coincident stops are one target on the ramp", await cycleTo(1), JSON.stringify(await selected()));

const before = await offsets();
const boxBefore = await rectOf();
await page.keyboard.press("ArrowLeft");
await settle();
const after = await offsets();
const boxAfter = await rectOf();

check(
  "an arrow key moves the stop the panel selected, not the mark under the pointer",
  after[1] === 0.49 && after[0] === before[0] && after[2] === before[2],
  `${JSON.stringify(before)} -> ${JSON.stringify(after)}`
);
check(
  "and the key never reaches the editor underneath",
  boxAfter.x === boxBefore.x && boxAfter.y === boxBefore.y,
  `box ${boxBefore.x},${boxBefore.y} -> ${boxAfter.x},${boxAfter.y}`
);

// The press that cycles also cancels the browser's own focus step, so it has to
// still start a drag on the twin it moved to. That needs the pair coincident
// again — the arrow above separated them.
await page.evaluate((rect) => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  bridge.setElements([JSON.parse(JSON.stringify(rect))], { canvas: { ...base.canvas, width: 2000, height: 1400 } });
  bridge.selectElement("tw_rect");
}, RECT);
await settle();
if ((await page.locator("[data-color-panel]").count()) === 0) {
  await page.locator("[data-paint-swatch]").last().click();
  await settle();
}
await cycleTo(1);
const beforeDrag = await offsets();
await page.mouse.move(twins.x, twins.y);
await page.mouse.down();
await page.mouse.move(twins.x + 40, twins.y, { steps: 6 });
await page.mouse.up();
await settle();
const dragged = await offsets();
check(
  "a press that cycles still drags the twin it moved to",
  dragged[2] > 0.55 && dragged[1] === beforeDrag[1],
  `${JSON.stringify(beforeDrag)} -> ${JSON.stringify(dragged)}`
);

check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
