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

const seed = () =>
  page.evaluate(() => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(
      [
        {
          id: "STACK",
          type: "frame",
          name: "Stack",
          x: 600,
          y: 400,
          width: 400,
          height: 200,
          fills: [{ type: "solid", color: "#FFFFFF" }],
          display: "flex",
          "flex-direction": "row",
          gap: 16,
          padding: [20, 30, 40, 50],
          "justify-content": "flex-start",
          "align-items": "flex-start",
          children: [
            { id: "k1", type: "rect", name: "k1", x: 50, y: 20, width: 80, height: 100, fills: [{ type: "solid", color: "#111111" }] },
            { id: "k2", type: "rect", name: "k2", x: 146, y: 20, width: 80, height: 100, fills: [{ type: "solid", color: "#222222" }] }
          ]
        },
        {
          id: "GRID",
          type: "frame",
          name: "Grid",
          x: 600,
          y: 700,
          width: 300,
          height: 180,
          fits: [],
          display: "grid",
          columns: 2,
          columnGap: 12,
          rowGap: 12,
          padding: 16,
          children: [
            { id: "g1", type: "rect", name: "g1", x: 16, y: 16, width: 128, height: 68, fills: [{ type: "solid", color: "#333333" }] },
            { id: "g2", type: "rect", name: "g2", x: 156, y: 16, width: 128, height: 68, fills: [{ type: "solid", color: "#444444" }] }
          ]
        },
        {
          id: "PLAIN",
          type: "frame",
          name: "Plain",
          x: 1100,
          y: 400,
          width: 260,
          height: 160,
          fills: [{ type: "solid", color: "#EEEEEE" }],
          children: [
            { id: "p1", type: "rect", name: "p1", x: 20, y: 20, width: 80, height: 80, fills: [{ type: "solid", color: "#555555" }] }
          ]
        }
      ],
      { canvas: { ...base.canvas, width: 4000, height: 3000 } }
    );
  });

const settle = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

await seed();
await settle();

const view = await page.evaluate(() => {
  const svg = document.querySelector("svg.pointer-events-auto");
  const host = svg.parentElement.getBoundingClientRect();
  const stage = document.querySelector("[data-stage-transform]");
  const rawAttr = stage?.getAttribute("transform");
  const raw = rawAttr
    ? rawAttr
    : (() => {
        const t = stage?.ownerSVGElement ? getComputedStyle(stage.ownerSVGElement).transform : "";
        const m = /matrix\(([\d.eE+-]+), 0, 0, ([\d.eE+-]+), ([\d.eE+-]+), ([\d.eE+-]+)\)/.exec(t);
        return m ? `translate(${m[3]}, ${m[4]}) scale(${m[1]})` : "";
      })();
  const m = /translate\((-?[\d.]+), (-?[\d.]+)\) scale\(([\d.]+)\)/.exec(raw) || [];
  return {
    left: host.left,
    top: host.top,
    pan: { x: parseFloat(m[1] || "0"), y: parseFloat(m[2] || "0") },
    zoom: parseFloat(m[3] || "1")
  };
});
const screen = (wx, wy) => ({
  x: view.left + view.pan.x + wx * view.zoom,
  y: view.top + view.pan.y + wy * view.zoom
});
const moveTo = async (wx, wy) => {
  const p = screen(wx, wy);
  await page.mouse.move(p.x, p.y);
  await settle();
};
const dragBy = async (wx, wy, dxWorld, dyWorld) => {
  const p = screen(wx, wy);
  await page.mouse.move(p.x, p.y);
  await settle();
  await page.mouse.down();
  await settle();
  await page.mouse.move(p.x + dxWorld * view.zoom, p.y + dyWorld * view.zoom, { steps: 6 });
  await settle();
};
const handledInfo = () =>
  page.evaluate(() => {
    const handles = [...document.querySelectorAll("[data-padding-handle]")];
    return {
      count: handles.length,
      names: handles.map((h) => h.getAttribute("data-padding-handle")),
      frame: document.querySelector("[data-padding-handles]")?.getAttribute("data-padding-handles") ?? null
    };
  });
const stackPadding = () =>
  page.evaluate(() => {
    const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === "STACK");
    return el?.padding ?? null;
  });
const gridPadding = () =>
  page.evaluate(() => {
    const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === "GRID");
    return el?.padding ?? null;
  });

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("STACK"));
await settle();
await moveTo(800, 500);
let info = await handledInfo();
check("selected auto-layout frame shows four padding handles on hover", info.count === 4 && info.frame === "STACK", JSON.stringify(info));
check(
  "handles cover all four sides",
  ["top", "right", "bottom", "left"].every((name) => info.names.includes(name)),
  JSON.stringify(info.names)
);

{
  const before = await stackPadding();
  await dragBy(800, 410, 0, 24);
  const overlay = await page.evaluate(() => {
    const root = document.querySelector('[data-spacing-overlay="padding"]');
    return root
      ? {
          values: [...root.querySelectorAll("rect[data-spacing-band]")].map((r) => r.getAttribute("data-spacing-label-value")),
          text: root.querySelector("text")?.textContent ?? null
        }
      : null;
  });
  check("dragging top padding shows the spacing band and live value", overlay?.values?.length === 1 && overlay.values[0] === "44", JSON.stringify(overlay));
  check("the drag label names padding explicitly", overlay?.text === "Padding 44", overlay?.text ?? "null");
  await page.mouse.up();
  await settle();
  const after = await stackPadding();
  check("dragging the top handle changes only the top padding", JSON.stringify(after) === JSON.stringify([44, 30, 40, 50]), `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  await page.evaluate(() => window.__FISH_BRIDGE__.undo());
  await settle();
  const undone = await stackPadding();
  check("one undo restores the whole padding drag", JSON.stringify(undone) === JSON.stringify(before), JSON.stringify(undone));
}

{
  await dragBy(625, 500, 12, 0);
  await page.mouse.up();
  await settle();
  const after = await stackPadding();
  check("dragging the left handle increases left padding", JSON.stringify(after) === JSON.stringify([20, 30, 40, 62]), JSON.stringify(after));
  await page.evaluate(() => window.__FISH_BRIDGE__.undo());
  await settle();
}

await page.keyboard.down("Alt");
{
  await dragBy(625, 500, 12, 0);
  const overlay = await page.evaluate(() => {
    const root = document.querySelector('[data-spacing-overlay="padding"]');
    return root
      ? [...root.querySelectorAll("rect[data-spacing-band]")].map((r) => r.getAttribute("data-spacing-label-value"))
      : null;
  });
  check("alt-dragging a horizontal side bands both left and right", overlay?.length === 2 && overlay.every((v) => v === "62"), JSON.stringify(overlay));
  await page.mouse.up();
  await settle();
  const after = await stackPadding();
  check("alt-drag starts both sides from the dragged value", JSON.stringify(after) === JSON.stringify([20, 62, 40, 62]), JSON.stringify(after));
  await page.evaluate(() => window.__FISH_BRIDGE__.undo());
  await settle();
}
{
  await dragBy(800, 410, 0, 10);
  await page.mouse.up();
  await settle();
  const after = await stackPadding();
  check("alt-drag on the top handle also resets unequal bottom padding from top", JSON.stringify(after) === JSON.stringify([30, 30, 30, 50]), JSON.stringify(after));
  await page.evaluate(() => window.__FISH_BRIDGE__.undo());
  await settle();
}
await page.keyboard.up("Alt");

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("GRID"));
await settle();
await moveTo(750, 790);
info = await handledInfo();
check("selected grid auto-layout frame also shows padding handles", info.count === 4 && info.frame === "GRID", JSON.stringify(info));
{
  await dragBy(750, 716, 0, 10);
  await page.mouse.up();
  await settle();
  const after = await gridPadding();
  check("dragging a grid frame's top padding updates it", JSON.stringify(after) === JSON.stringify([26, 16, 16, 16]), JSON.stringify(after));
  await page.evaluate(() => window.__FISH_BRIDGE__.undo());
  await settle();
}

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements([]));
await settle();
await moveTo(700, 410);
info = await handledInfo();
check("hovering an unselected auto-layout frame shows no padding handles", info.count === 0, JSON.stringify(info));
const hoverOutline = await page.evaluate(() => document.querySelector('[data-hover-layer="STACK"]') !== null);
check("the unselected frame keeps its normal hover outline", hoverOutline);

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements([]));
await settle();
await moveTo(1120, 480);
info = await handledInfo();
check("a plain frame shows no padding handles", info.count === 0, JSON.stringify(info));

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : ` — ${r.detail}`}`);
if (errors.length) console.log("page errors:", errors);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
