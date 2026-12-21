import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });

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
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const seed = (elements) =>
  page.evaluate((list) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(list, { canvas: { ...base.canvas, width: 4000, height: 3000 } });
  }, elements);

const select = async (id) => {
  await page.evaluate((value) => window.__FISH_BRIDGE__.selectElement(value), id);
  await settle();
};

const pasteImage = async () => {
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 60;
    canvas.height = 40;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 60, 40);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const data = new DataTransfer();
    data.items.add(new File([blob], "pasted.png", { type: "image/png" }));
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await page.waitForFunction(() => (window.__FISH_BRIDGE__.getDoc().assets || []).length > 0, null, { timeout: 5000 });
  await settle();
};

const childOf = (id) =>
  page.evaluate((frameId) => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    const pageEls = (doc.pages.find((p) => p.id === doc.activePageId) || doc).children;
    const find = (list) => {
      for (const el of list) {
        if (el.id === frameId) return el;
        const hit = el.children ? find(el.children) : null;
        if (hit) return hit;
      }
      return null;
    };
    const frame = find(pageEls);
    return {
      frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
      children: (frame.children || []).map((el) => ({ x: el.x, y: el.y, width: el.width, height: el.height }))
    };
  }, id);

const frame = (id, x, y, width, height, children = []) => ({
  id,
  type: "frame",
  name: id,
  x,
  y,
  width,
  height,
  fills: [{ type: "solid", color: "#222222" }],
  children
});

await seed([frame("f", 1000, 500, 300, 200)]);
await select("f");
await pasteImage();
{
  const info = await childOf("f");
  check("a paste into an offset frame uses frame-local coordinates", JSON.stringify(info.children) === '[{"x":120,"y":80,"width":60,"height":40}]', JSON.stringify(info));
  const world = { x: info.frame.x + info.children[0].x + 30, y: info.frame.y + info.children[0].y + 20 };
  check("the pasted image is centred inside the frame in canvas space", world.x === 1150 && world.y === 600, JSON.stringify(world));
}

await seed([frame("f", 200, 1200, 300, 200)]);
await select("f");
await pasteImage();
{
  const info = await childOf("f");
  check("a frame further down does not drag the paste down with it", JSON.stringify(info.children) === '[{"x":120,"y":80,"width":60,"height":40}]', JSON.stringify(info));
}

await seed([frame("outer", 500, 300, 400, 300, [frame("inner", 80, 60, 240, 160)])]);
await select("inner");
await pasteImage();
{
  const info = await childOf("inner");
  check("a nested frame contributes its own local origin only", JSON.stringify(info.children) === '[{"x":90,"y":60,"width":60,"height":40}]', JSON.stringify(info));
}

await seed([frame("f", 1000, 500, 300, 200)]);
await select("f");
await page.evaluate(() => {
  const data = new DataTransfer();
  data.setData("text/plain", "hello");
  window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
});
await settle();
{
  const info = await childOf("f");
  check("pasted plain text uses the same local centre", JSON.stringify(info.children) === '[{"x":30,"y":80,"width":240,"height":40}]', JSON.stringify(info));
}

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  -> ${r.detail ?? ""}`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
