import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const VIEW = { width: 1400, height: 900 };

const ELEMENTS = [
  {
    id: "f1",
    type: "frame",
    name: "Home",
    x: 0,
    y: 0,
    width: 500,
    height: 400,
    fills: [{ type: "solid", color: "#FFFFFF" }],
    children: [
      {
        id: "btn_go_f2",
        type: "rect",
        name: "Go F2",
        x: 40,
        y: 40,
        width: 160,
        height: 60,
        fills: [{ type: "solid", color: "#3E63DD" }],
        interactions: [{ trigger: "click", action: "navigate", frame: "f2" }]
      },
      {
        id: "btn_open_ov",
        type: "rect",
        name: "Open Modal",
        x: 40,
        y: 130,
        width: 160,
        height: 60,
        fills: [{ type: "solid", color: "#30A46C" }],
        interactions: [
          {
            trigger: "click",
            action: "open-overlay",
            frame: "ov_modal",
            overlay: { position: "center", backdrop: "dim", closeOn: ["outside", "escape"] }
          }
        ]
      },
      {
        id: "btn_open_sheet",
        type: "rect",
        name: "Open Sheet",
        x: 40,
        y: 220,
        width: 160,
        height: 60,
        fills: [{ type: "solid", color: "#8E4EC6" }],
        interactions: [
          {
            trigger: "click",
            action: "open-overlay",
            frame: "f2",
            overlay: { position: "bottom-center", backdrop: "dim", closeOn: ["outside", "escape"] },
            transition: "slide",
            direction: "down",
            durationMs: 220
          }
        ]
      },
      {
        id: "btn_custom_ov",
        type: "rect",
        name: "Custom Overlay",
        x: 240,
        y: 40,
        width: 140,
        height: 50,
        fills: [{ type: "solid", color: "#0090FF" }],
        interactions: [
          {
            trigger: "click",
            action: "open-overlay",
            frame: "ov_modal",
            overlay: { position: "custom", x: 180, y: 120, backdrop: "dim", closeOn: ["outside", "escape"] }
          }
        ]
      },
      {
        id: "btn_hover_ov",
        type: "rect",
        name: "Hover Target",
        x: 240,
        y: 120,
        width: 140,
        height: 50,
        fills: [{ type: "solid", color: "#E54666" }],
        interactions: [{ trigger: "hover", action: "open-overlay", frame: "ov_modal" }]
      },
      {
        id: "btn_press_ov",
        type: "rect",
        name: "Press Target",
        x: 240,
        y: 200,
        width: 140,
        height: 50,
        fills: [{ type: "solid", color: "#F5A623" }],
        interactions: [{ trigger: "press", action: "open-overlay", frame: "ov_modal" }]
      },
      {
        id: "btn_drag_f2",
        type: "rect",
        name: "Drag Target",
        x: 240,
        y: 265,
        width: 110,
        height: 45,
        fills: [{ type: "solid", color: "#00A2C7" }],
        interactions: [{ trigger: "drag", action: "navigate", frame: "f2" }]
      },
      {
        id: "btn_mousedown_ov",
        type: "rect",
        name: "MouseDown Target",
        x: 40,
        y: 300,
        width: 90,
        height: 45,
        fills: [{ type: "solid", color: "#6E56CF" }],
        interactions: [{ trigger: "mouse-down", action: "open-overlay", frame: "ov_modal" }]
      },
      {
        id: "btn_mouseup_ov",
        type: "rect",
        name: "MouseUp Target",
        x: 140,
        y: 300,
        width: 90,
        height: 45,
        fills: [{ type: "solid", color: "#D6409F" }],
        interactions: [{ trigger: "mouse-up", action: "open-overlay", frame: "ov_modal" }]
      },
      {
        id: "btn_enter_ov",
        type: "rect",
        name: "MouseEnter Target",
        x: 260,
        y: 330,
        width: 90,
        height: 45,
        fills: [{ type: "solid", color: "#3D9A50" }],
        interactions: [{ trigger: "mouse-enter", action: "open-overlay", frame: "ov_modal" }]
      },
      {
        id: "card_leave",
        type: "frame",
        name: "MouseLeave Card",
        x: 365,
        y: 330,
        width: 110,
        height: 55,
        fills: [{ type: "solid", color: "#8D8D8D" }],
        interactions: [{ trigger: "mouse-leave", action: "open-overlay", frame: "ov_modal" }],
        children: [
          {
            id: "card_leave_child",
            type: "rect",
            name: "Leave Inner Child",
            x: 25,
            y: 12,
            width: 60,
            height: 30,
            fills: [{ type: "solid", color: "#222222" }]
          }
        ]
      }
    ]
  },
  {
    id: "f2",
    type: "frame",
    name: "Detail",
    x: 600,
    y: 0,
    width: 500,
    height: 400,
    fills: [{ type: "solid", color: "#111111" }],
    children: [
      {
        id: "btn_back",
        type: "rect",
        name: "Back",
        x: 40,
        y: 40,
        width: 120,
        height: 50,
        fills: [{ type: "solid", color: "#F76B15" }],
        interactions: [{ trigger: "click", action: "back" }]
      },
      {
        id: "inst_sw",
        type: "instance",
        name: "Toggle",
        componentId: "sw_off",
        x: 40,
        y: 170,
        width: 80,
        height: 36
      },
      {
        id: "btn_scroll_bottom",
        type: "rect",
        name: "Scroll Bottom",
        x: 40,
        y: 110,
        width: 120,
        height: 40,
        fills: [{ type: "solid", color: "#3E63DD" }],
        interactions: [{ trigger: "click", action: "scroll-to", target: "scroll_item_3", offset: { y: -10 } }]
      },
      {
        id: "scroll_list",
        type: "frame",
        name: "Scroll List",
        x: 200,
        y: 40,
        width: 220,
        height: 140,
        overflowY: "auto",
        fills: [{ type: "solid", color: "#1C1C1F" }],
        children: [
          { id: "scroll_item_1", type: "rect", name: "Item 1", x: 10, y: 10, width: 180, height: 40, fills: [{ type: "solid", color: "#444" }] },
          { id: "scroll_item_2", type: "rect", name: "Item 2", x: 10, y: 120, width: 180, height: 40, fills: [{ type: "solid", color: "#666" }] },
          { id: "scroll_item_3", type: "rect", name: "Item 3", x: 10, y: 240, width: 180, height: 60, fills: [{ type: "solid", color: "#30A46C" }] }
        ]
      }
    ]
  },
  {
    id: "f3_delay",
    type: "frame",
    name: "Auto Splash",
    x: 0,
    y: 500,
    width: 500,
    height: 400,
    fills: [{ type: "solid", color: "#222222" }],
    interactions: [{ trigger: "delay", delayMs: 180, action: "navigate", frame: "f2" }],
    children: []
  },
  {
    id: "ov_modal",
    type: "frame",
    name: "Modal",
    x: 1200,
    y: 0,
    width: 240,
    height: 160,
    fills: [{ type: "solid", color: "#FAFAFA" }],
    children: [
      {
        id: "btn_close_ov",
        type: "rect",
        name: "Close",
        x: 20,
        y: 20,
        width: 80,
        height: 40,
        fills: [{ type: "solid", color: "#E5484D" }],
        interactions: [{ trigger: "click", action: "close-overlay" }]
      },
      {
        id: "btn_swap_ov",
        type: "rect",
        name: "Swap",
        x: 120,
        y: 20,
        width: 80,
        height: 40,
        fills: [{ type: "solid", color: "#0090FF" }],
        interactions: [{ trigger: "click", action: "swap-overlay", frame: "ov_alt" }]
      }
    ]
  },
  {
    id: "ov_alt",
    type: "frame",
    name: "Alt Modal",
    x: 1500,
    y: 0,
    width: 240,
    height: 160,
    fills: [{ type: "solid", color: "#1F2937" }],
    children: []
  }
];

const SWITCH_SET = {
  id: "sw_set",
  type: "componentSet",
  name: "Switch",
  x: 1500,
  y: 220,
  width: 240,
  height: 100,
  children: [
    {
      id: "sw_off",
      type: "component",
      setId: "sw_set",
      name: "State=Off",
      variantProperties: { State: "Off" },
      x: 0,
      y: 0,
      width: 80,
      height: 36,
      children: [
        {
          id: "sw_bg_off",
          type: "rect",
          name: "Bg",
          x: 0,
          y: 0,
          width: 80,
          height: 36,
          fills: [{ type: "solid", color: "#52525B" }],
          interactions: [
            { trigger: "click", action: "change-to", variant: { State: "On" } },
            { trigger: "hover", action: "change-to", variant: { State: "Hover" } }
          ]
        }
      ]
    },
    {
      id: "sw_hover",
      type: "component",
      setId: "sw_set",
      name: "State=Hover",
      variantProperties: { State: "Hover" },
      x: 90,
      y: 0,
      width: 80,
      height: 36,
      children: [
        {
          id: "sw_bg_hover",
          type: "rect",
          name: "Bg",
          x: 0,
          y: 0,
          width: 80,
          height: 36,
          fills: [{ type: "solid", color: "#E8A33D" }],
          interactions: [{ trigger: "click", action: "change-to", variant: { State: "On" } }]
        }
      ]
    },
    {
      id: "sw_on",
      type: "component",
      setId: "sw_set",
      name: "State=On",
      variantProperties: { State: "On" },
      x: 180,
      y: 0,
      width: 80,
      height: 36,
      children: [
        {
          id: "sw_bg_on",
          type: "rect",
          name: "Bg",
          x: 0,
          y: 0,
          width: 80,
          height: 36,
          fills: [{ type: "solid", color: "#30A46C" }],
          interactions: [{ trigger: "click", action: "change-to", variant: { State: "Off" } }]
        }
      ]
    }
  ]
};

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
};

const settle = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const idle = async (page) => {
  await settle(page);
  await page.waitForTimeout(120);
  await settle(page);
};

const armState = async (page, mode) => {
  const current = await page.evaluate(
    () => document.querySelector('[data-element-state-toggle="true"]')?.getAttribute("data-element-state")
  );
  if (current === mode) return;
  if (current === "default") await page.click('[data-element-state-toggle="true"]');
  if (mode !== "hover") await page.click(`[data-element-state-choice="${mode}"]`);
  await idle(page);
};

const centreIn = (page, scope, id) =>
  page.evaluate(
    ({ s, elId }) => {
      const root = s ? document.querySelector(s) : document.body;
      const n = root?.querySelector(`[data-element-id="${CSS.escape(elId)}"]`);
      if (!n) return null;
      const b = n.getBoundingClientRect();
      return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
    },
    { s: scope, elId: id }
  );

const pixelOf = (page, id, fx, fy) =>
  page.evaluate(
    ({ id, fx, fy }) => {
      const box = window.__FISH_BRIDGE__.getScreenBox(id);
      const stage = document.querySelector("[data-canvas-stage]");
      if (!box || !stage) return null;
      const rect = stage.getBoundingClientRect();
      const dpr = stage.width / rect.width;
      const ctx = stage.getContext("2d");
      const x = Math.round((box.left + box.width * fx - rect.left) * dpr);
      const y = Math.round((box.top + box.height * fy - rect.top) * dpr);
      const d = ctx.getImageData(x, y, 1, 1).data;
      return `${d[0]},${d[1]},${d[2]},${d[3]}`;
    },
    { id, fx, fy }
  );

const brightPixels = (page, id, padding = 0) =>
  page.evaluate(
    ({ id, padding }) => {
      const box = window.__FISH_BRIDGE__.getScreenBox(id);
      const stage = document.querySelector("[data-canvas-stage]");
      if (!box || !stage) return -1;
      const rect = stage.getBoundingClientRect();
      const dpr = stage.width / rect.width;
      const ctx = stage.getContext("2d");
      const x0 = Math.max(0, Math.floor((box.left - padding - rect.left) * dpr));
      const y0 = Math.max(0, Math.floor((box.top - padding - rect.top) * dpr));
      const x1 = Math.min(stage.width, Math.ceil((box.right + padding - rect.left) * dpr));
      const y1 = Math.min(stage.height, Math.ceil((box.bottom + padding - rect.top) * dpr));
      if (x1 <= x0 || y1 <= y0) return 0;
      const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] >= 128 && data[i] >= 230 && data[i + 1] >= 230 && data[i + 2] >= 230) bright++;
      }
      return bright;
    },
    { id, padding }
  );

const counter = (page) =>
  page.evaluate(() => document.querySelector("[data-present-counter]")?.textContent?.trim() ?? null);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: VIEW });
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
await page.evaluate(({ elements, switchSet }) => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  bridge.applyDoc({
    ...base,
    pages: [
      {
        ...base.pages[0],
        canvas: { ...base.pages[0].canvas, width: 1920, height: 1080 },
        children: JSON.parse(JSON.stringify(elements))
      },
      {
        id: "p_comp",
        name: "Components",
        canvas: { ...base.pages[0].canvas, width: 1920, height: 1080 },
        children: JSON.parse(JSON.stringify([switchSet]))
      }
    ]
  });
}, { elements: ELEMENTS, switchSet: SWITCH_SET });
await idle(page);

await page.click("[data-present-button]");
await idle(page);

check("overlay frame is excluded from slide deck total", (await counter(page)) === "1 / 3", `got ${await counter(page)}`);

// Navigate + Back history test
const goPos = await centreIn(page, "[data-present-stage]", "btn_go_f2");
await page.mouse.click(goPos.x, goPos.y);
await idle(page);
check("navigate jumps to frame f2", (await counter(page)) === "2 / 3", `got ${await counter(page)}`);

const beforeScrollY = await page.evaluate(
  () => document.querySelector('[data-present-stage] [data-element-id="scroll_item_3"]')?.getBoundingClientRect().y ?? 0
);
const scrollBtnPos = await centreIn(page, "[data-present-stage]", "btn_scroll_bottom");
await page.mouse.click(scrollBtnPos.x, scrollBtnPos.y);
await page.waitForTimeout(340);
const afterScrollY = await page.evaluate(
  () => document.querySelector('[data-present-stage] [data-element-id="scroll_item_3"]')?.getBoundingClientRect().y ?? 0
);
check(
  "scroll-to smoothly scrolls target element inside scrollable container into view",
  afterScrollY < beforeScrollY - 80,
  `before=${beforeScrollY} after=${afterScrollY}`
);

const swPos = await centreIn(page, "[data-present-stage]", "inst_sw");
await page.mouse.move(10, 10);
await page.mouse.move(swPos.x, swPos.y);
await idle(page);
const hoveredToYellow = await page.evaluate(
  () => !!document.querySelector('[data-present-stage] [data-element-id="inst_sw_sw_bg_hover"]')
);
await page.mouse.move(10, 10);
await idle(page);
const revertedToOff = await page.evaluate(
  () => !!document.querySelector('[data-present-stage] [data-element-id="inst_sw_sw_bg_off"]')
);
await page.mouse.click(swPos.x, swPos.y);
await idle(page);
const clickedToOn = await page.evaluate(
  () => !!document.querySelector('[data-present-stage] [data-element-id="inst_sw_sw_bg_on"]')
);
check(
  "change-to toggles ComponentSet variant on click and reverts hover variant on leave",
  hoveredToYellow && revertedToOff && clickedToOn,
  JSON.stringify({ hoveredToYellow, revertedToOff, clickedToOn })
);

const backPos = await centreIn(page, "[data-present-stage]", "btn_back");
await page.mouse.click(backPos.x, backPos.y);
await idle(page);
check("back returns to frame f1 via history", (await counter(page)) === "1 / 3", `got ${await counter(page)}`);

// Open overlay -> ArrowRight suspended -> Escape closes overlay without exiting deck
const ovPos = await centreIn(page, "[data-present-stage]", "btn_open_ov");
await page.mouse.click(ovPos.x, ovPos.y);
await idle(page);
check(
  "open-overlay renders overlay backdrop and stage",
  await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'))
);

await page.keyboard.press("ArrowRight");
await idle(page);
check("deck keyboard navigation is suspended while overlay is open", (await counter(page)) === "1 / 3");

await page.keyboard.press("Escape");
await idle(page);
check(
  "Escape closes top overlay without exiting presentation",
  await page.evaluate(
    () => !!document.querySelector("[data-present-overlay]") && !document.querySelector('[data-present-overlay-stage="ov_modal"]')
  )
);

// Re-open overlay and click outside backdrop to dismiss
await page.mouse.click(ovPos.x, ovPos.y);
await idle(page);
await page.mouse.click(10, 10);
await idle(page);
check(
  "clicking dimmed backdrop outside closes overlay",
  await page.evaluate(() => !document.querySelector('[data-present-overlay-stage="ov_modal"]'))
);

// Re-open overlay and click internal close-overlay action
await page.mouse.click(ovPos.x, ovPos.y);
await idle(page);
const closeOvPos = await centreIn(page, '[data-present-overlay-stage="ov_modal"]', "btn_close_ov");
await page.mouse.click(closeOvPos.x, closeOvPos.y);
await idle(page);
check(
  "close-overlay action button inside overlay dismisses overlay",
  await page.evaluate(() => !document.querySelector('[data-present-overlay-stage="ov_modal"]'))
);

// Re-open overlay and test swap-overlay replacing top overlay without stacking
await page.mouse.click(ovPos.x, ovPos.y);
await idle(page);
const swapOvPos = await centreIn(page, '[data-present-overlay-stage="ov_modal"]', "btn_swap_ov");
await page.mouse.click(swapOvPos.x, swapOvPos.y);
await idle(page);
const swappedInPlace = await page.evaluate(
  () =>
    !document.querySelector('[data-present-overlay-stage="ov_modal"]') &&
    !!document.querySelector('[data-present-overlay-stage="ov_alt"]') &&
    document.querySelectorAll('[data-present-overlay-stage]').length === 1
);
await page.keyboard.press("Escape");
await idle(page);
const closedDirectly = await page.evaluate(
  () =>
    !document.querySelector('[data-present-overlay-stage]') &&
    !!document.querySelector('[data-present-overlay]')
);
check("swap-overlay replaces top overlay in place and Escape returns directly to slide", swappedInPlace && closedDirectly);

await page.keyboard.press("Escape");
await idle(page);

// Re-open presentation on f1 and open any top-level frame (f2) as an animated bottom-center overlay
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("f1"));
await idle(page);
await page.click("[data-present-button]");
await idle(page);
const sheetPos = await centreIn(page, "[data-present-stage]", "btn_open_sheet");
await page.mouse.click(sheetPos.x, sheetPos.y);
await page.waitForTimeout(45);
const midTransform = await page.evaluate(() => {
  const stage = document.querySelector('[data-present-overlay-stage="f2"]');
  return stage ? stage.style.transform : "";
});
check(
  "open-overlay animates top-level frame with transform motion",
  midTransform.includes("translate3d("),
  `got ${midTransform}`
);
await page.waitForTimeout(260);
const settledTransform = await page.evaluate(() => {
  const stage = document.querySelector('[data-present-overlay-stage="f2"]');
  return stage ? stage.style.transform : null;
});
check(
  "animated overlay settles cleanly at rest",
  settledTransform === "",
  `got ${JSON.stringify(settledTransform)}`
);
await page.keyboard.press("Escape");
await page.waitForTimeout(280);
check(
  "animated overlay exits cleanly after close motion",
  await page.evaluate(() => !document.querySelector('[data-present-overlay-stage="f2"]'))
);
await page.keyboard.press("Escape");
await idle(page);

// Test custom overlay placement on canvas + runtime + press/hover/delay triggers
await page.keyboard.press("Escape");
await idle(page);
await page.click('[data-testid="inspector-tab-prototype"]');
await idle(page);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("btn_custom_ov"));
await idle(page);
const ghostBox = await page.evaluate(() => {
  const ghost = document.querySelector('[data-custom-overlay-ghost="0"]');
  if (!ghost) return null;
  const r = ghost.getBoundingClientRect();
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
});
check("custom overlay ghost renders on editor canvas over host frame", Boolean(ghostBox));

if (ghostBox) {
  const beforeOffset = await page.evaluate(() => {
    const f1 = window.__FISH_BRIDGE__.getDoc().pages[0].children.find((c) => c.id === "f1");
    const btn = f1.children.find((c) => c.id === "btn_custom_ov");
    return { x: btn.interactions[0].overlay.x, y: btn.interactions[0].overlay.y };
  });
  await page.mouse.move(ghostBox.x, ghostBox.y);
  await page.mouse.down();
  await page.mouse.move(ghostBox.x + 50, ghostBox.y + 30, { steps: 4 });
  await page.mouse.up();
  await idle(page);
  const afterOffset = await page.evaluate(() => {
    const f1 = window.__FISH_BRIDGE__.getDoc().pages[0].children.find((c) => c.id === "f1");
    const btn = f1.children.find((c) => c.id === "btn_custom_ov");
    return { x: btn.interactions[0].overlay.x, y: btn.interactions[0].overlay.y };
  });
  const selectedAfter = await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds());
  check(
    "dragging custom overlay ghost updates overlay offset and preserves selection",
    (afterOffset.x !== beforeOffset.x || afterOffset.y !== beforeOffset.y) && selectedAfter.includes("btn_custom_ov"),
    `before=${JSON.stringify(beforeOffset)} after=${JSON.stringify(afterOffset)} sel=${JSON.stringify(selectedAfter)}`
  );

  await page.click('[data-interaction-row="0"]');
  await idle(page);
  const scrubHandle = await page.evaluate(() => {
    const el = document.querySelector('[data-interaction-overlay-x] [data-scrub-label="X"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  let ghostVisibleDuringScrub = false;
  if (scrubHandle) {
    await page.mouse.move(scrubHandle.x, scrubHandle.y);
    await page.mouse.down();
    await page.mouse.move(scrubHandle.x + 24, scrubHandle.y, { steps: 3 });
    await idle(page);
    ghostVisibleDuringScrub = await page.evaluate(() => !!document.querySelector('[data-custom-overlay-ghost="0"]'));
    await page.mouse.up();
    await idle(page);
  }
  check("custom overlay preview stays visible while scrubbing X/Y in inspector", ghostVisibleDuringScrub);

  const brHandle = await page.evaluate(() => {
    const h = document.querySelector('[data-custom-overlay-resize-handle="br"]');
    if (!h) return null;
    const r = h.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  check("custom overlay ghost renders resize handles", Boolean(brHandle));
  if (brHandle) {
    const beforeState = await page.evaluate(() => {
      const page0 = window.__FISH_BRIDGE__.getDoc().pages[0];
      const ov = page0.children.find((c) => c.id === "ov_modal");
      const btn = page0.children.find((c) => c.id === "f1").children.find((c) => c.id === "btn_custom_ov");
      return {
        frameW: ov.width,
        frameH: ov.height,
        ovW: btn.interactions[0].overlay.width ?? ov.width,
        ovH: btn.interactions[0].overlay.height ?? ov.height
      };
    });
    await page.mouse.move(brHandle.x, brHandle.y);
    await page.mouse.down();
    await page.mouse.move(brHandle.x + 60, brHandle.y + 10, { steps: 4 });
    await page.mouse.up();
    await idle(page);
    const afterState = await page.evaluate(() => {
      const page0 = window.__FISH_BRIDGE__.getDoc().pages[0];
      const ov = page0.children.find((c) => c.id === "ov_modal");
      const btn = page0.children.find((c) => c.id === "f1").children.find((c) => c.id === "btn_custom_ov");
      return {
        frameW: ov.width,
        frameH: ov.height,
        ovW: btn.interactions[0].overlay.width,
        ovH: btn.interactions[0].overlay.height
      };
    });
    const selectedAfterResize = await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds());
    const aspectBefore = beforeState.frameW / beforeState.frameH;
    const aspectAfter = afterState.ovW / afterState.ovH;
    check(
      "resizing custom overlay ghost br handle scales overlay spec proportionally without mutating target frame",
      afterState.frameW === beforeState.frameW &&
      afterState.frameH === beforeState.frameH &&
      afterState.ovW > beforeState.ovW &&
      afterState.ovH > beforeState.ovH &&
      Math.abs(aspectAfter - aspectBefore) < 0.05 &&
      selectedAfterResize.includes("btn_custom_ov"),
      `before=${JSON.stringify(beforeState)} after=${JSON.stringify(afterState)}`
    );

    const tlHandle = await page.evaluate(() => {
      const h = document.querySelector('[data-custom-overlay-resize-handle="tl"]');
      if (!h) return null;
      const r = h.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    });
    if (tlHandle) {
      const beforeTl = await page.evaluate(() => {
        const page0 = window.__FISH_BRIDGE__.getDoc().pages[0];
        const f1 = page0.children.find((c) => c.id === "f1");
        const btn = f1.children.find((c) => c.id === "btn_custom_ov");
        const ov = page0.children.find((c) => c.id === "ov_modal");
        return {
          x: btn.interactions[0].overlay.x,
          y: btn.interactions[0].overlay.y,
          ovW: btn.interactions[0].overlay.width,
          ovH: btn.interactions[0].overlay.height,
          frameW: ov.width,
          frameH: ov.height
        };
      });
      await page.mouse.move(tlHandle.x, tlHandle.y);
      await page.mouse.down();
      await page.mouse.move(tlHandle.x + 20, tlHandle.y + 15, { steps: 4 });
      await page.mouse.up();
      await idle(page);
      const afterTl = await page.evaluate(() => {
        const page0 = window.__FISH_BRIDGE__.getDoc().pages[0];
        const f1 = page0.children.find((c) => c.id === "f1");
        const btn = f1.children.find((c) => c.id === "btn_custom_ov");
        const ov = page0.children.find((c) => c.id === "ov_modal");
        return {
          x: btn.interactions[0].overlay.x,
          y: btn.interactions[0].overlay.y,
          ovW: btn.interactions[0].overlay.width,
          ovH: btn.interactions[0].overlay.height,
          frameW: ov.width,
          frameH: ov.height
        };
      });
      check(
        "resizing custom overlay ghost tl handle updates offset and proportional overlay size without mutating target frame",
        afterTl.x > beforeTl.x &&
        afterTl.y > beforeTl.y &&
        afterTl.ovW < beforeTl.ovW &&
        afterTl.ovH < beforeTl.ovH &&
        afterTl.frameW === beforeTl.frameW &&
        afterTl.frameH === beforeTl.frameH,
        `before=${JSON.stringify(beforeTl)} after=${JSON.stringify(afterTl)}`
      );
    }
  }
}

// Re-open presentation on f1 to test custom overlay placement, hover, and press
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("f1"));
await idle(page);
await page.click("[data-present-button]");
await idle(page);

const customPos = await centreIn(page, "[data-present-stage]", "btn_custom_ov");
await page.mouse.click(customPos.x, customPos.y);
await idle(page);
const customPlacement = await page.evaluate(() => {
  const slide = document.querySelector('[data-present-stage="true"] [data-element-id="f1"]')?.getBoundingClientRect();
  const stage = document.querySelector('[data-present-overlay-stage="ov_modal"]')?.getBoundingClientRect();
  const f1 = window.__FISH_BRIDGE__.getDoc().pages[0].children.find((c) => c.id === "f1");
  const ov = f1.children.find((c) => c.id === "btn_custom_ov").interactions[0].overlay;
  return slide && stage ? { slideX: slide.x, slideY: slide.y, stageX: stage.x, stageY: stage.y, ovX: ov.x, ovY: ov.y } : null;
});
check(
  "custom overlay opens at dragged offset relative to host slide",
  customPlacement &&
  customPlacement.stageX > customPlacement.slideX &&
  customPlacement.stageY > customPlacement.slideY,
  JSON.stringify(customPlacement)
);
await page.keyboard.press("Escape");
await idle(page);

const hoverPos = await centreIn(page, "[data-present-stage]", "btn_hover_ov");
await page.mouse.move(10, 10);
await page.mouse.move(hoverPos.x, hoverPos.y);
await idle(page);
check(
  "hover trigger opens overlay on pointer enter",
  await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'))
);
await page.mouse.move(hoverPos.x + 4, hoverPos.y + 4);
await idle(page);
check(
  "hover trigger keeps overlay open while cursor remains inside trigger",
  await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'))
);
await page.mouse.move(10, 10);
await idle(page);
check(
  "hover trigger automatically closes overlay when cursor leaves",
  await page.evaluate(() => !document.querySelector('[data-present-overlay-stage="ov_modal"]'))
);

const pressPos = await centreIn(page, "[data-present-stage]", "btn_press_ov");
await page.mouse.move(pressPos.x, pressPos.y);
await page.mouse.down();
await idle(page);
check(
  "press trigger opens overlay while pointer is held down",
  await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'))
);
await page.mouse.up();
await idle(page);
check(
  "press trigger closes overlay when pointer is released without advancing slide",
  (await page.evaluate(() => !document.querySelector('[data-present-overlay-stage="ov_modal"]'))) &&
  (await counter(page)) === "1 / 3"
);

const dragPos = await centreIn(page, "[data-present-stage]", "btn_drag_f2");
await page.mouse.move(dragPos.x, dragPos.y);
await page.mouse.down();
await page.mouse.move(dragPos.x + 28, dragPos.y, { steps: 4 });
await page.mouse.up();
await idle(page);
check(
  "drag trigger navigates to target frame once pointer moves past threshold",
  (await counter(page)) === "2 / 3",
  `got ${await counter(page)}`
);
const backFromDrag = await centreIn(page, "[data-present-stage]", "btn_back");
await page.mouse.click(backFromDrag.x, backFromDrag.y);
await idle(page);

const downPos = await centreIn(page, "[data-present-stage]", "btn_mousedown_ov");
await page.mouse.click(downPos.x, downPos.y);
await idle(page);
check(
  "mouse-down trigger opens overlay and keeps it open after release",
  await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'))
);
await page.keyboard.press("Escape");
await idle(page);

const upPos = await centreIn(page, "[data-present-stage]", "btn_mouseup_ov");
await page.mouse.move(upPos.x, upPos.y);
await page.mouse.down();
await idle(page);
const closedWhileDown = await page.evaluate(() => !document.querySelector('[data-present-overlay-stage="ov_modal"]'));
await page.mouse.up();
await idle(page);
const openAfterUp = await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'));
check("mouse-up trigger fires on pointer release rather than press", closedWhileDown && openAfterUp);
await page.keyboard.press("Escape");
await idle(page);

const enterPos = await centreIn(page, "[data-present-stage]", "btn_enter_ov");
await page.mouse.move(10, 10);
await page.mouse.move(enterPos.x, enterPos.y);
await idle(page);
const openOnEnter = await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'));
await page.mouse.move(10, 10);
await idle(page);
const staysOpenAfterLeave = await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'));
check("mouse-enter trigger opens overlay once without reverting on leave", openOnEnter && staysOpenAfterLeave);
await page.keyboard.press("Escape");
await idle(page);

const leaveCardBox = await page.evaluate(() => {
  const el = document.querySelector('[data-present-stage] [data-element-id="card_leave"]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { edgeX: Math.round(r.x + 6), edgeY: Math.round(r.y + r.height / 2) };
});
const leaveChildPos = await centreIn(page, "[data-present-stage]", "card_leave_child");
await page.mouse.move(10, 10);
await page.mouse.move(leaveCardBox.edgeX, leaveCardBox.edgeY);
await idle(page);
const notOpenOnEnter = await page.evaluate(() => !document.querySelector('[data-present-overlay-stage="ov_modal"]'));
await page.mouse.move(leaveChildPos.x, leaveChildPos.y);
await idle(page);
const notOpenOnChild = await page.evaluate(() => !document.querySelector('[data-present-overlay-stage="ov_modal"]'));
await page.mouse.move(10, 10);
await idle(page);
const openOnTrueLeave = await page.evaluate(() => !!document.querySelector('[data-present-overlay-stage="ov_modal"]'));
check(
  "mouse-leave trigger waits for pointer to leave container chain rather than child move",
  notOpenOnEnter && notOpenOnChild && openOnTrueLeave
);
await page.keyboard.press("Escape");
await idle(page);
await page.keyboard.press("Escape");
await idle(page);

// Test after-delay trigger when presenting f3_delay -> navigates automatically to f2
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("f3_delay"));
await idle(page);
await page.click("[data-present-button]");
await page.waitForTimeout(260);
check(
  "delay trigger automatically navigates to target frame",
  (await counter(page)) === "2 / 3",
  `got ${await counter(page)}`
);
await page.keyboard.press("Escape");
await idle(page);

// Test page startFrameId selector in no-selection Prototype section + trigger selector in InteractionPanel
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("btn_go_f2"));
await idle(page);
await page.click('[data-interaction-row="0"]');
await idle(page);
await page.selectOption('[data-interaction-trigger-select="true"]', "delay");
await idle(page);
check(
  "interaction panel enables delayMs field when delay trigger is chosen",
  await page.evaluate(() => !!document.querySelector('[data-interaction-delay="true"]'))
);
await page.selectOption('[data-interaction-trigger-select="true"]', "click");
await idle(page);

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements([]));
await idle(page);
await page.selectOption('[data-prototype-start-frame="true"]', "f2");
await idle(page);
const startFrameField = await page.evaluate(() => {
  const select = document.querySelector('[data-prototype-start-frame="true"]');
  const row = select.parentElement.parentElement;
  return {
    selectRight: select.getBoundingClientRect().right,
    rowRight: row.getBoundingClientRect().right
  };
});
check(
  "start frame dropdown's right edge aligns with the inspector row",
  Math.abs(startFrameField.selectRight - startFrameField.rowRight) <= 0.5,
  JSON.stringify(startFrameField)
);
await page.click("[data-present-button]");
await idle(page);
check("startFrameId opens deck on frame f2", (await counter(page)) === "2 / 3", `got ${await counter(page)}`);
await page.keyboard.press("Escape");
await idle(page);

const startTag = await page.evaluate(() => {
  const tag = document.querySelector('[data-frame-start-tag="f2"]');
  const frame = window.__FISH_BRIDGE__.getScreenBox("f2");
  if (!tag || !frame) return null;
  return {
    tag: tag.getBoundingClientRect().toJSON(),
    frame: {
      left: frame.left,
      right: frame.right,
      top: frame.top,
      bottom: frame.bottom,
      width: frame.width,
      height: frame.height
    },
    pill: Boolean(tag.querySelector("rect")),
    inlineBadge: Boolean(document.querySelector("[data-frame-start-badge]"))
  };
});
check(
  "flow start tag is a pill to the left of its frame",
  Boolean(startTag) &&
  startTag.pill &&
  !startTag.inlineBadge &&
  startTag.tag.right <= startTag.frame.left - 1,
  JSON.stringify(startTag)
);

const startDrag = await page.evaluate(() => {
  const tag = document.querySelector('[data-frame-start-tag="f2"]').getBoundingClientRect();
  const target = window.__FISH_BRIDGE__.getScreenBox("f1");
  return {
    from: { x: tag.left + tag.width / 2, y: tag.top + tag.height / 2 },
    to: { x: target.left + target.width / 2, y: target.top + target.height / 2 }
  };
});
await page.mouse.move(startDrag.from.x, startDrag.from.y);
await page.mouse.down();
await page.mouse.move(startDrag.from.x + 24, startDrag.from.y + 8, { steps: 4 });
await page.mouse.move(startDrag.to.x, startDrag.to.y, { steps: 10 });
const startDropTarget = await page.evaluate(() =>
  document.querySelector('[data-flow-start-drop-target]')?.getAttribute("data-flow-start-drop-target") ?? null
);
await page.mouse.up();
await idle(page);
check(
  "dragging the flow start tag onto another frame makes it the start frame",
  startDropTarget === "f1" &&
  (await page.evaluate(() => window.__FISH_BRIDGE__.getDoc().pages[0].startFrameId)) === "f1" &&
  (await page.evaluate(() => !!document.querySelector('[data-frame-start-tag="f1"]'))),
  JSON.stringify({ startDropTarget })
);

// Test change-to animation controls in ComponentSet inspector + runtime dissolve transition
const firstPageName = await page.evaluate(() => window.__FISH_BRIDGE__.getDoc().pages[0].name);
await page.getByText("Components", { exact: true }).first().click();
await idle(page);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("sw_bg_off"));
await idle(page);
await page.click('[data-interaction-row="0"]');
await idle(page);
const hasChangeToAnimControls = await page.evaluate(
  () =>
    !!document.querySelector('[data-link-transition="none"]') &&
    !!document.querySelector('[data-link-transition="dissolve"]') &&
    !!document.querySelector('[data-link-transition="morph"]') &&
    !document.querySelector('[data-link-transition="push"]')
);
await page.click('[data-link-transition="dissolve"]');
await idle(page);
check("change-to interaction panel offers None/Dissolve/Morph animation controls", hasChangeToAnimControls);

await page.evaluate(() => {
  const doc = JSON.parse(JSON.stringify(window.__FISH_BRIDGE__.getDoc()));
  doc.pages[0].startFrameId = "f2";
  const swSet = doc.pages[1].children.find((e) => e.id === "sw_set");
  for (const id of ["sw_off", "sw_hover"]) {
    const member = swSet.children.find((m) => m.id === id);
    const bg = member.children[0];
    bg.interactions = [{ ...bg.interactions[0], transition: "dissolve", durationMs: 360 }, ...bg.interactions.slice(1)];
  }
  window.__FISH_BRIDGE__.applyDoc(doc);
});
await idle(page);
await page.getByText(firstPageName, { exact: true }).first().click();
await idle(page);
await page.click("[data-present-button]");
await idle(page);
const swBox = await page.evaluate(() => {
  const r = document.querySelector('[data-present-stage] [data-element-id="inst_sw"]').getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.mouse.click(swBox.x, swBox.y);
await page.waitForTimeout(80);
const midFlightAnimated = await page.evaluate(() => {
  const g = document.querySelector('[data-present-stage] [data-element-id="inst_sw"]');
  return !!g?.querySelector('[data-element-id="inst_sw__from"]') && !!g?.querySelector('[data-element-id="inst_sw__to"]');
});
await page.waitForTimeout(420);
const settledGreen = await page.evaluate(() => {
  const bg = document.querySelector('[data-present-stage] [data-element-id="inst_sw_sw_bg_on"]');
  const shape = bg?.querySelector('rect[fill]:not([fill="transparent"]), path[fill]:not([fill="transparent"])');
  return shape?.getAttribute("fill")?.toLowerCase() === "#30a46c";
});
check(
  "change-to dissolve animates mid-flight and settles onto target variant",
  midFlightAnimated && settledGreen,
  JSON.stringify({ midFlightAnimated, settledGreen })
);

await page.keyboard.press("Escape");
await idle(page);

// Test cursor: pointer on text inside an interactive element AND playing ComponentSet directly
await page.evaluate(() => {
  const doc = JSON.parse(JSON.stringify(window.__FISH_BRIDGE__.getDoc()));
  const f2 = doc.pages[0].children.find((e) => e.id === "f2");
  f2.children.push({
    id: "btn_txt_host",
    type: "frame",
    x: 40,
    y: 230,
    width: 120,
    height: 36,
    fills: [{ type: "solid", color: "#111111" }],
    interactions: [{ trigger: "click", action: "back" }],
    children: [{ id: "btn_txt_child", type: "text", x: 10, y: 8, width: 100, height: 20, content: "Tap" }]
  });
  window.__FISH_BRIDGE__.applyDoc(doc);
});
await idle(page);
await page.click("[data-present-button]");
await idle(page);
const textCursorInPresent = await page.evaluate(() => {
  const editable = document.querySelector('[data-present-stage] [data-element-id="btn_txt_child"] [contenteditable="false"]');
  return editable ? getComputedStyle(editable).cursor : null;
});
check(
  "text inside interactive element keeps cursor: pointer in present mode",
  textCursorInPresent === "pointer",
  `got ${textCursorInPresent}`
);

await page.keyboard.press("Escape");
await idle(page);
await page.getByText("Components", { exact: true }).first().click();
await idle(page);
await page.click("[data-present-button]");
await idle(page);
const swSetBox = await centreIn(page, "[data-present-stage]", "sw_off");
await page.mouse.move(swSetBox.x, swSetBox.y);
await page.waitForTimeout(100);
const compHoverActive = await page.evaluate(
  () => !!document.querySelector('[data-present-stage] [data-element-id="sw_off_sw_bg_hover"]')
);
await page.mouse.click(swSetBox.x, swSetBox.y);
await page.waitForTimeout(420);
const compClickOn = await page.evaluate(
  () => !!document.querySelector('[data-present-stage] [data-element-id="sw_off_sw_bg_on"]')
);
check(
  "playing ComponentSet slide supports hover and click variant interactions",
  compHoverActive && compClickOn,
  JSON.stringify({ compHoverActive, compClickOn })
);

await page.keyboard.press("Escape");
await idle(page);

// Test element-level Default / Hover / Pressed dropdown, live canvas preview, transition bar, and runtime transitions
await page.getByText(firstPageName, { exact: true }).first().click();
await idle(page);
await page.evaluate(() => {
  const doc = JSON.parse(JSON.stringify(window.__FISH_BRIDGE__.getDoc()));
  const f1 = doc.pages[0].children.find((e) => e.id === "f1");
  doc.pages[0].startFrameId = "f1";
  f1.children.push({
    id: "btn_state_demo",
    type: "rect",
    name: "Hoverable Rect",
    x: 260,
    y: 40,
    width: 140,
    height: 44,
    fills: [{ type: "solid", color: "#3366FF" }],
    pressed: { fills: [{ type: "solid", color: "#112266" }] },
    stateTransition: { durationMs: 0, easing: "ease-out" }
  });
  f1.children.push({
    id: "state_flex_host",
    type: "frame",
    name: "Flex Host",
    x: 260,
    y: 100,
    width: 140,
    height: 60,
    display: "flex",
    "flex-direction": "row",
    gap: 8,
    children: [
      {
        id: "state_flex_child",
        type: "rect",
        name: "Flex Child",
        x: 0,
        y: 0,
        width: 40,
        height: 40,
        fills: [{ type: "solid", color: "#22AA66" }]
      }
    ]
  });
  f1.children.push({
    id: "follow_btn",
    type: "frame",
    name: "Follow Parent Button",
    x: 260,
    y: 170,
    width: 160,
    height: 44,
    fills: [{ type: "solid", color: "#FFFFFF" }],
    hover: { fills: [{ type: "solid", color: "#111111" }] },
    stateTransition: { durationMs: 0, easing: "ease-out" },
    children: [
      {
        id: "follow_btn_text",
        type: "text",
        name: "Button Label",
        x: 40,
        y: 14,
        width: 80,
        height: 16,
        content: "Action",
        fills: [{ type: "solid", color: "#111111" }],
        hover: { fills: [{ type: "solid", color: "#FFFFFF" }] },
        stateTransition: { durationMs: 0, easing: "ease-out" }
      },
      {
        id: "follow_btn_icon",
        type: "path",
        name: "Button Arrow",
        x: 130,
        y: 14,
        width: 16,
        height: 16,
        d: "M2 8h11",
        strokes: [{ color: "#111111", width: 2, style: "solid" }],
        hover: { strokes: [{ color: "#FFFFFF", width: 2, style: "solid" }] },
        followParentState: true,
        stateTransition: { durationMs: 0, easing: "ease-out" }
      }
    ]
  });
  f1.children.push({
    id: "cmp_follow_btn",
    type: "component",
    name: "Component Follow Button",
    x: 260,
    y: 230,
    width: 140,
    height: 40,
    fills: [{ type: "solid", color: "#FFFFFF" }],
    hover: { fills: [{ type: "solid", color: "#111111" }] },
    stateTransition: { durationMs: 0, easing: "ease-out" },
    children: [
      {
        id: "cmp_follow_txt",
        type: "text",
        name: "Component Label",
        x: 20,
        y: 12,
        width: 100,
        height: 16,
        content: "InstBtn",
        fills: [{ type: "solid", color: "#111111" }],
        hover: { fills: [{ type: "solid", color: "#FFFFFF" }] },
        followParentState: true,
        stateTransition: { durationMs: 0, easing: "ease-out" }
      }
    ]
  });
  f1.children.push({
    id: "inst_follow_btn",
    type: "instance",
    componentId: "cmp_follow_btn",
    name: "Instance Follow Button",
    x: 260,
    y: 290,
    width: 140,
    height: 40
  });
  f1.children.push({
    id: "hover_ellipse",
    type: "ellipse",
    name: "Hover Ring",
    x: 430,
    y: 40,
    width: 60,
    height: 60,
    fills: [{ type: "solid", color: "#22AA66" }],
    sweep: 180
  });
  window.__FISH_BRIDGE__.applyDoc(doc);
});
await idle(page);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("hover_ellipse"));
await idle(page);
await page.click('[data-testid="inspector-tab-design"]');
await idle(page);
await armState(page, "hover");
await idle(page);
const shapeControlsInHover = await page.evaluate(() => ({
  hasShapeSection: Boolean(document.querySelector('[data-inspector-section="shape"]')),
  hasOffsetX: Boolean(document.querySelector('[title="Horizontal visual offset (px)"]')),
  hasOffsetY: Boolean(document.querySelector('[title="Vertical visual offset (px)"]')),
  hasScaleX: Boolean(document.querySelector('[title="Horizontal visual scale"]')),
  hasScaleY: Boolean(document.querySelector('[title="Vertical visual scale"]')),
  scaleLockedByDefault: document.querySelector('[data-state-scale-lock]')?.getAttribute("data-state-scale-lock") === "locked"
}));
check(
  "hover mode exposes visual offset, locked X/Y scale, and shape geometry controls",
  shapeControlsInHover.hasShapeSection &&
  shapeControlsInHover.hasOffsetX &&
  shapeControlsInHover.hasOffsetY &&
  shapeControlsInHover.hasScaleX &&
  shapeControlsInHover.hasScaleY &&
  shapeControlsInHover.scaleLockedByDefault,
  JSON.stringify(shapeControlsInHover)
);
await idle(page);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("follow_btn_text"));
await idle(page);
await page.click('[data-testid="inspector-tab-design"]');
await idle(page);
await armState(page, "hover");
await page.click('[data-element-state-follow-parent="true"]');
await idle(page);
await page.click('[data-typography-more="true"]');
await idle(page);
await page.click('[data-typography-toggle="underline"]');
await idle(page);
const followParentStored = await page.evaluate(() => {
  const f1 = window.__FISH_BRIDGE__.getDoc().pages[0].children.find((e) => e.id === "f1");
  const btn = f1.children.find((e) => e.id === "follow_btn");
  const txt = btn.children.find((e) => e.id === "follow_btn_text");
  return (
    txt?.followParentState === true &&
    txt?.hover?.style?.textDecoration?.[0] === "underline" &&
    txt?.style?.textDecoration === undefined
  );
});
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("follow_btn"));
await idle(page);
await armState(page, "hover");
const followEditorPreview = {
  btnFill: await pixelOf(page, "follow_btn", 0.05, 0.5),
  textBright: await brightPixels(page, "follow_btn_text", 1),
  iconBright: await brightPixels(page, "follow_btn_icon", 2)
};
check(
  "followParentState toggle stores flag and previews child hover colors when parent button hovers",
  followParentStored &&
  followEditorPreview.btnFill === "17,17,17,255" &&
  followEditorPreview.textBright > 0 &&
  followEditorPreview.iconBright > 0,
  JSON.stringify({ followParentStored, ...followEditorPreview })
);

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("state_flex_child"));
await idle(page);
await armState(page, "hover");
const ignoreAutoLayoutDisabledInHover = await page.evaluate(() => {
  const btn = document.querySelector('[data-ignore-auto-layout="true"]');
  return Boolean(btn && btn.disabled);
});
check("Ignore auto layout is disabled while editing hover state", ignoreAutoLayoutDisabledInHover);

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("btn_state_demo"));
await idle(page);
await armState(page, "hover");
const hasStateBar = await page.evaluate(() => !!document.querySelector('[data-element-state-bar="hover"]'));
const constraintsHiddenInHover = await page.evaluate(
  () => !document.querySelector('[data-constraints-widget="true"]')
);
await page.click('button[aria-label="Flip Horizontal"]');
await idle(page);
await page.fill('[data-ui-panel="right"] input[data-hex-input]', "E8A33D");
await page.keyboard.press("Enter");
await idle(page);
const hoverPreviewFill = await pixelOf(page, "btn_state_demo", 0.5, 0.5);
const hoverEditState = await page.evaluate(() => {
  const d = window.__FISH_BRIDGE__.getDoc();
  const f1 = d.pages[0].children.find((e) => e.id === "f1");
  const el = f1.children.find((e) => e.id === "btn_state_demo");
  return {
    baseFill: el.fills[0].color,
    hoverFill: el.hover?.fills?.[0]?.color,
    baseFlipX: el.flipX,
    hoverFlipX: el.hover?.flipX,
    armed: document.querySelector('[data-element-state-toggle="true"]')?.getAttribute("data-element-state"),
    dot: Boolean(document.querySelector('[data-element-state-dot="true"]')),
    fillsMarked: Boolean(document.querySelector('[data-inspector-modified="fills"]')),
    segmentDot: Boolean(document.querySelector('[data-element-state-styled="hover"]'))
  };
});
check(
  "element state toggle writes sparse hover override (including flipX), marks the icon, hides constraints, and previews on canvas",
  hasStateBar &&
  hoverEditState.armed === "hover" &&
  hoverEditState.dot &&
  hoverEditState.fillsMarked &&
  hoverEditState.segmentDot &&
  constraintsHiddenInHover &&
  hoverEditState.baseFill.toLowerCase() === "#3366ff" &&
  hoverEditState.hoverFill?.toLowerCase() === "#e8a33d" &&
  hoverEditState.baseFlipX === undefined &&
  hoverEditState.hoverFlipX === true &&
  hoverPreviewFill === "232,163,61,255",
  JSON.stringify({ hasStateBar, constraintsHiddenInHover, hoverPreviewFill, ...hoverEditState })
);

await page.click("[data-present-button]");
await idle(page);
const stateBox = await centreIn(page, "[data-present-stage]", "btn_state_demo");
const stateCursor = await page.evaluate(() => {
  const g = document.querySelector('[data-present-stage] [data-element-id="btn_state_demo"]');
  return g ? getComputedStyle(g).cursor : null;
});
const fillOfStateBtn = () =>
  page.evaluate(
    () =>
      document
        .querySelector('[data-present-stage] [data-element-id="btn_state_demo"] :is(rect, path)[fill]:not([fill="transparent"])')
        ?.getAttribute("fill")
  );
await page.mouse.move(stateBox.x, stateBox.y);
await page.waitForTimeout(80);
const runtimeHoverFill = await fillOfStateBtn();
await page.mouse.down();
await page.waitForTimeout(80);
const runtimePressedFill = await fillOfStateBtn();
await page.mouse.up();
await page.mouse.move(10, 10);
await page.waitForTimeout(80);
const runtimeDefaultFill = await fillOfStateBtn();
const followBox = await page.evaluate(() => {
  const rect = document
    .querySelector('[data-present-stage] [data-element-id="follow_btn"] :is(rect, path)[fill]:not([fill="transparent"])')
    ?.getBoundingClientRect();
  return rect ? { x: Math.round(rect.left + 8), y: Math.round(rect.top + rect.height / 2) } : null;
});
if (followBox) {
  await page.mouse.move(followBox.x, followBox.y);
  await idle(page);
}
const readFollowColors = () =>
  page.evaluate(() => {
    const btnFill = document
      .querySelector('[data-present-stage] [data-element-id="follow_btn"] :is(rect, path)[fill]:not([fill="transparent"])')
      ?.getAttribute("fill");
    const textFo = document.querySelector('[data-present-stage] [data-element-id="follow_btn_text"] foreignObject');
    const textFill = textFo?.getAttribute("data-text-fill");
    const textDecoEl = textFo?.querySelector("div");
    const textDeco = textDecoEl ? getComputedStyle(textDecoEl).textDecorationLine : null;
    const iconStroke = document
      .querySelector('[data-present-stage] [data-element-id="follow_btn_icon"] :is(path, rect)[stroke]:not([stroke="transparent"])')
      ?.getAttribute("stroke");
    return { btnFill, textFill, textDeco, iconStroke };
  });
const followHoverColors = await readFollowColors();
await page.mouse.move(10, 10);
await idle(page);
const followLeaveColors = await readFollowColors();

const instFollowBox = await page.evaluate(() => {
  const rect = document
    .querySelector('[data-present-stage] [data-element-id="inst_follow_btn"] :is(rect, path)[fill]:not([fill="transparent"])')
    ?.getBoundingClientRect();
  return rect ? { x: Math.round(rect.left + 8), y: Math.round(rect.top + rect.height / 2) } : null;
});
if (instFollowBox) {
  await page.mouse.move(instFollowBox.x, instFollowBox.y);
  await idle(page);
}
const readInstFollow = () =>
  page.evaluate(() => {
    const btnFill = document
      .querySelector('[data-present-stage] [data-element-id="inst_follow_btn"] :is(rect, path)[fill]:not([fill="transparent"])')
      ?.getAttribute("fill");
    const textFill = document
      .querySelector('[data-present-stage] [data-element-id="inst_follow_btn_cmp_follow_txt"] foreignObject')
      ?.getAttribute("data-text-fill");
    return { btnFill, textFill };
  });
const instFollowHover = await readInstFollow();
await page.mouse.move(10, 10);
await idle(page);
const instFollowLeave = await readInstFollow();
check(
  "element hover and pressed styles activate and revert cleanly in presentation",
  stateCursor === "pointer" &&
  runtimeHoverFill?.toLowerCase() === "#e8a33d" &&
  runtimePressedFill?.toLowerCase() === "#112266" &&
  runtimeDefaultFill?.toLowerCase() === "#3366ff",
  JSON.stringify({ stateCursor, runtimeHoverFill, runtimePressedFill, runtimeDefaultFill })
);
check(
  "hovering parent button activates followParentState (including typography underline) and reverts on leave",
  Boolean(followBox) &&
  followHoverColors.btnFill?.toLowerCase() === "#111111" &&
  followHoverColors.textFill?.toLowerCase() === "#ffffff" &&
  followHoverColors.textDeco === "underline" &&
  followHoverColors.iconStroke?.toLowerCase() === "#ffffff" &&
  followLeaveColors.btnFill?.toLowerCase() === "#ffffff" &&
  followLeaveColors.textFill?.toLowerCase() === "#111111" &&
  followLeaveColors.textDeco === "none" &&
  followLeaveColors.iconStroke?.toLowerCase() === "#111111",
  JSON.stringify({ followBox, followHoverColors, followLeaveColors })
);
check(
  "hovering Component Instance triggers followParentState on cloned instance children",
  Boolean(instFollowBox) &&
  instFollowHover.btnFill?.toLowerCase() === "#111111" &&
  instFollowHover.textFill?.toLowerCase() === "#ffffff" &&
  instFollowLeave.btnFill?.toLowerCase() === "#ffffff" &&
  instFollowLeave.textFill?.toLowerCase() === "#111111",
  JSON.stringify({ instFollowBox, instFollowHover, instFollowLeave })
);

await page.keyboard.press("Escape");
await idle(page);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("btn_state_demo"));
await idle(page);
const layerStateIconBefore = await page.evaluate(
  () => document.querySelector('[data-layer-state="btn_state_demo"]')?.getAttribute("title") ?? null
);
check("layer panel shows state icon for element with hover/pressed overrides", layerStateIconBefore === "Hover / Pressed", `got ${layerStateIconBefore}`);
await armState(page, "hover");
await page.click('[data-element-state-reset="true"]');
await idle(page);
const resetCleared = await page.evaluate(() => {
  const f1 = window.__FISH_BRIDGE__.getDoc().pages[0].children.find((e) => e.id === "f1");
  return f1.children.find((e) => e.id === "btn_state_demo")?.hover === undefined;
});
check("element state reset clears active state override", resetCleared);
await armState(page, "pressed");
await page.click('[data-element-state-reset="true"]');
await idle(page);
const layerStateIconAfter = await page.evaluate(
  () => !!document.querySelector('[data-layer-state="btn_state_demo"]')
);
check("layer panel removes state icon once hover and pressed overrides are cleared", !layerStateIconAfter);

await page.click('[data-element-state-choice="hover"]');
await idle(page);
await page.click('[data-style-library-trigger="paint"]');
await idle(page);
await page.click('button[aria-label="Create Style"]');
await idle(page);
await page.fill('input[name="style-name"]', "Hover Style");
await page.click('button[type="submit"]');
await idle(page);
const hoverStyleCheck = await page.evaluate(() => {
  const doc = window.__FISH_BRIDGE__.getDoc();
  const f1 = doc.pages[0].children.find((e) => e.id === "f1");
  const btn = f1.children.find((e) => e.id === "btn_state_demo");
  return {
    defaultStyleId: btn?.fillStyleId ?? null,
    defaultFill: btn?.fills?.[0]?.color ?? null,
    hoverStyleId: btn?.hover?.fillStyleId ?? null,
    styles: (doc.styles ?? []).map((s) => s.name),
    stateAttr: document.querySelector('[data-element-state-toggle]')?.getAttribute("data-element-state") ?? null
  };
});
check(
  "creating and binding a paint style in hover state does not leak to default state",
  hoverStyleCheck.defaultStyleId === null &&
  hoverStyleCheck.defaultFill?.toLowerCase() === "#3366ff" &&
  typeof hoverStyleCheck.hoverStyleId === "string" &&
  hoverStyleCheck.hoverStyleId.length > 0,
  JSON.stringify(hoverStyleCheck)
);

check("no console errors", errors.length === 0, errors.join("\n      "));
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0 || errors.length > 0) process.exit(1);
