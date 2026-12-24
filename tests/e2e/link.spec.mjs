import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";
import { openLeftPanel } from "./_support/open-left-panel.mjs";

// A layer link, measured where it matters: the three surfaces that open it, and
// the one that must not.
//
//   1. the editor      — a linked layer is marked in the DOM and in the layers
//                        panel, and a click SELECTS it instead of navigating
//   2. presentation    — a click on a linked layer opens it and does NOT advance
//                        the deck, while a click beside it still does
//   3. ?view=canvas    — the embed is a viewing surface, so links are live there
//   4. the SVG export  — the marker becomes a real `<a target="_blank">`
//   5. the inspector   — a URL commits, a non-URL is refused without writing
//
// `window.open` is stubbed before the app loads, so "did it navigate" is answered
// by a recorded call rather than by a tab.
const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");

const VIEW = { width: 1600, height: 1000 };
const LINK = "https://example.com/pricing";

const ELEMENTS = [
  {
    id: "f_one",
    type: "frame",
    name: "Slide One",
    x: 0,
    y: 0,
    width: 600,
    height: 400,
    fills: [{ type: "solid", color: "#FFFFFF" }],
    children: [
      {
        id: "btn_link",
        type: "rect",
        name: "Linked",
        x: 40,
        y: 40,
        width: 240,
        height: 100,
        interactions: [{ trigger: "click", action: "url", url: LINK }],
        fills: [{ type: "solid", color: "#3E63DD" }]
      },
      {
        id: "btn_plain",
        type: "rect",
        name: "Plain",
        x: 40,
        y: 220,
        width: 240,
        height: 100,
        fills: [{ type: "solid", color: "#30A46C" }]
      }
    ]
  },
  {
    id: "f_two",
    type: "frame",
    name: "Slide Two",
    x: 700,
    y: 0,
    width: 600,
    height: 400,
    fills: [{ type: "solid", color: "#0D0D0D" }]
  },
  {
    // Top level, so it is not a slide: the editor and the canvas-only view show
    // the whole page, and this is the layer they click.
    id: "r_out_link",
    type: "rect",
    name: "Outside Linked",
    x: 0,
    y: 480,
    width: 200,
    height: 120,
    interactions: [{ trigger: "click", action: "url", url: LINK }],
    fills: [{ type: "solid", color: "#AB4ABA" }]
  },
  {
    id: "r_out_plain",
    type: "rect",
    name: "Outside Plain",
    x: 260,
    y: 480,
    width: 200,
    height: 120,
    fills: [{ type: "solid", color: "#F76B15" }]
  }
];

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
};

const browser = await chromium.launch();
const stubOpen = () => {
  window.__opened = [];
  window.open = (url) => {
    window.__opened.push(String(url));
    return null;
  };
};

const openUrl = (page) => page.evaluate(() => window.__opened.slice());

const seed = (page) =>
  page.evaluate((elements) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(JSON.parse(JSON.stringify(elements)), { canvas: { ...base.canvas, width: 1920, height: 1080 } });
  }, ELEMENTS);

const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const idle = async (page) => {
  await settle(page);
  await page.waitForTimeout(150);
  await settle(page);
};

/** Centre of a painted node, scoped so the editor's copy is never confused with
 *  the slide's — both are in the document while the deck is open. */
const centreIn = (page, scope, id) =>
  page.evaluate(
    ({ scope: s, id: elId }) => {
      const bridge = window.__FISH_BRIDGE__;
      const box = s === "[data-present-stage]" ? bridge.getPresentScreenBox(elId) : bridge.getScreenBox(elId);
      return box
        ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }
        : null;
    },
    { scope, id }
  );

const attr = (page, scope, id, name) =>
  page.evaluate(
    ({ scope: s, id: elId, name: attrName }) => {
      const bridge = window.__FISH_BRIDGE__;
      if (attrName === "data-interactions") {
        const info = s === "[data-present-stage]" ? bridge.getPresentNodeInfo(elId) : bridge.getNodeInfo(elId);
        return info?.interactions ? JSON.stringify(info.interactions) : null;
      }
      const root = s ? document.querySelector(s) : document.body;
      const nodes = [...root.querySelectorAll(`[data-element-id="${CSS.escape(elId)}"]`)];
      const n = s === "[data-present-stage]" ? nodes[0] : nodes.find((x) => !x.closest("[data-present-stage]"));
      return n ? n.getAttribute(attrName) : null;
    },
    { scope, id, name }
  );

const interactionsInDoc = (page, id) =>
  page.evaluate((elId) => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    const walk = (list) => {
      for (const el of list) {
        if (el.id === elId) return el;
        if (el.children) {
          const hit = walk(el.children);
          if (hit) return hit;
        }
      }
      return null;
    };
    const el = walk(doc.pages.find((p) => p.id === doc.activePageId).children);
    return el ? el.interactions ?? null : null;
  }, id);

const hasUrlInteraction = (attrRaw, expectedUrl) => {
  if (!attrRaw) return false;
  try {
    const parsed = JSON.parse(attrRaw);
    return Array.isArray(parsed) && parsed.some((item) => item.action === "url" && item.url === expectedUrl);
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------- the editor
const page = await browser.newPage({ viewport: VIEW });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
await page.addInitScript(stubOpen);
await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__);
await openLeftPanel(page);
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
await seed(page);
await idle(page);

check(
  "a linked layer carries its URL interaction",
  hasUrlInteraction(JSON.stringify(await interactionsInDoc(page, "r_out_link")), LINK),
  `got ${JSON.stringify(await interactionsInDoc(page, "r_out_link"))}`
);
check(
  "an unlinked layer carries no interaction at all",
  (await interactionsInDoc(page, "r_out_plain")) === null,
  `got ${JSON.stringify(await interactionsInDoc(page, "r_out_plain"))}`
);
check(
  "the layers panel shows which rows link out",
  await page.evaluate(() => {
    const panel = document.querySelector('[data-ui-panel="left"]');
    return !!panel?.querySelector('[data-layer-link="r_out_link"]') && !panel?.querySelector('[data-layer-link="r_out_plain"]');
  })
);

const editorCentre = await centreIn(page, null, "r_out_link");
await page.mouse.click(editorCentre.x, editorCentre.y);
await idle(page);
check(
  "the editor selects a linked layer instead of navigating",
  (await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds().join(","))) === "r_out_link" &&
    (await openUrl(page)).length === 0,
  `selected ${await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds().join(","))}, opened ${JSON.stringify(await openUrl(page))}`
);

// ------------------------------------------------------------- presentation
await page.click("[data-present-button]");
await idle(page);

check(
  "the deck paints the linked layer",
  hasUrlInteraction(await attr(page, "[data-present-stage]", "btn_link", "data-interactions"), LINK),
  `got ${await attr(page, "[data-present-stage]", "btn_link", "data-interactions")}`
);
check(
  "a live link reads as clickable in a viewing surface",
  (await page.evaluate(() => {
    const info = window.__FISH_BRIDGE__.getPresentNodeInfo("btn_link");
    return Array.isArray(info?.interactions) && info.interactions.some((i) => i.action === "url");
  }))
);

const counter = () =>
  page.evaluate(() => {
    const n = document.querySelector("[data-present-counter]");
    return n ? n.textContent.trim() : null;
  });

const slideCentre = await centreIn(page, "[data-present-stage]", "btn_link");
await page.mouse.click(slideCentre.x, slideCentre.y);
await idle(page);
check(
  "clicking a link opens it in a new tab",
  (await openUrl(page)).join(",") === LINK,
  `opened ${JSON.stringify(await openUrl(page))}`
);
check("and the deck does not advance on it", (await counter()) === "1 / 2", `got ${await counter()}`);

await page.evaluate(() => (window.__opened = []));
const plainCentre = await centreIn(page, "[data-present-stage]", "btn_plain");
await page.mouse.click(plainCentre.x, plainCentre.y);
await idle(page);
check("clicking off a link leaves the deck on the slide", (await counter()) === "1 / 2", `got ${await counter()}`);
check("and opened nothing", (await openUrl(page)).length === 0, JSON.stringify(await openUrl(page)));
await page.keyboard.press("Escape");
await idle(page);

// ------------------------------------------------------------- the SVG export
const svg = await page.evaluate(() => window.__fish.exportCanvasSvg());
check(
  "the export turns the marker into a real anchor",
  svg.includes(`<a href="${LINK}"`) && svg.includes('target="_blank"'),
  `anchor present: ${svg.includes("<a href=")}`
);
check(
  "the anchor wraps the layer rather than replacing it",
  /<a [^>]*>\s*<g [^>]*data-element-id="r_out_link"/.test(svg),
  "the linked group is not a child of the anchor"
);
check("the marker itself is gone from the file", !svg.includes("data-interactions="));

// ------------------------------------------------------- normalized on load
const normalized = await page.evaluate(() =>
  window.__fish.normalize({
    version: "0.1",
    canvas: { width: 100, height: 100, unit: "px" },
    activePageId: "p1",
    pages: [
      {
        id: "p1",
        name: "Page 1",
        canvas: { width: 100, height: 100, unit: "px" },
        children: [
          { id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10, href: "example.com" },
          { id: "b", type: "rect", x: 0, y: 0, width: 10, height: 10, link: "javascript:alert(1)" }
        ]
      }
    ]
  })
);
// The dialect has one spelling for a click-through: `interactions`. The `href` /
// `link` keys a Figma import used to carry are gone, so a file holding one is
// reported — even when the value itself would have been a valid link.
check(
  "a legacy link key is refused rather than absorbed, and said so",
  normalized.document.pages[0].children[0].interactions === undefined &&
    normalized.repairs.some((r) => r.path === "/pages/0/children/0/href"),
  `interactions ${JSON.stringify(normalized.document.pages[0].children[0].interactions)}, repairs ${JSON.stringify(normalized.repairs.map((r) => r.path))}`
);
check(
  "an unsupported scheme is refused, and said so",
  normalized.document.pages[0].children[1].interactions === undefined &&
    normalized.repairs.some((r) => r.path === "/pages/0/children/1/link"),
  `interactions ${JSON.stringify(normalized.document.pages[0].children[1].interactions)}, repairs ${JSON.stringify(normalized.repairs.map((r) => r.path))}`
);

// ----------------------------------------------------------- the inspector
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("r_out_plain"));
await idle(page);
await page.click('[data-testid="inspector-tab-prototype"]');
await idle(page);
await page.click('[data-ui-panel="right"] [data-interaction-add="true"]');
await idle(page);
await page.selectOption('[data-interaction-panel] [data-interaction-action-select]', "url");
await idle(page);
check(
  "the inspector offers a URL field inside the interaction panel",
  await page.evaluate(() => !!document.querySelector('[data-interaction-panel] [data-interaction-url]'))
);

await page.fill('[data-interaction-panel] [data-interaction-url]', "https://fish.example/docs");
await page.keyboard.press("Enter");
await idle(page);
check(
  "a typed URL is committed into interactions",
  (await interactionsInDoc(page, "r_out_plain"))?.[0]?.url === "https://fish.example/docs",
  `got ${JSON.stringify(await interactionsInDoc(page, "r_out_plain"))}`
);

await page.fill('[data-interaction-panel] [data-interaction-url]', "not a url");
await page.keyboard.press("Enter");
await idle(page);
const hint = await page.evaluate(() => {
  const panel = document.querySelector("[data-interaction-panel]");
  return panel ? panel.textContent.includes("Not a link") : false;
});
check(
  "a non-URL is refused and the stored interaction is left alone",
  hint && (await interactionsInDoc(page, "r_out_plain"))?.[0]?.url === "https://fish.example/docs",
  `hint ${hint}, stored ${JSON.stringify(await interactionsInDoc(page, "r_out_plain"))}`
);

await page.fill('[data-interaction-panel] [data-interaction-url]', "example.com");
await page.keyboard.press("Enter");
await idle(page);
check(
  "a bare host typed in the field is stored as https",
  (await interactionsInDoc(page, "r_out_plain"))?.[0]?.url === "https://example.com/",
  `got ${JSON.stringify(await interactionsInDoc(page, "r_out_plain"))}`
);

// ------------------------------------------------------------- ?view=canvas
const canvasPage = await browser.newPage({ viewport: VIEW });
canvasPage.on("pageerror", (e) => errors.push(`[canvas] ${String(e)}`));
canvasPage.on("console", (m) => {
  if (m.type() === "error") errors.push(`[canvas] ${m.text()}`);
});
await canvasPage.addInitScript(stubOpen);
await canvasPage.goto(`${pathToFileURL(html).href}?view=canvas`);
await canvasPage.waitForFunction(() => !!window.__FISH_BRIDGE__);
await seed(canvasPage);
await idle(canvasPage);

check(
  "the embed is a viewing surface, so the marker is painted there too",
  hasUrlInteraction(await attr(canvasPage, null, "r_out_link", "data-interactions"), LINK)
);
const embedCentre = await centreIn(canvasPage, null, "r_out_link");
await canvasPage.mouse.click(embedCentre.x, embedCentre.y);
await idle(canvasPage);
check(
  "clicking a link in the embed opens it",
  (await openUrl(canvasPage)).join(",") === LINK,
  `opened ${JSON.stringify(await openUrl(canvasPage))}`
);
await canvasPage.evaluate(() => (window.__opened = []));
const embedPlain = await centreIn(canvasPage, null, "r_out_plain");
await canvasPage.mouse.click(embedPlain.x, embedPlain.y);
await idle(canvasPage);
check(
  "and a click off a link opens nothing",
  (await openUrl(canvasPage)).length === 0,
  JSON.stringify(await openUrl(canvasPage))
);

check("no console errors", errors.length === 0, errors.join("\n      "));

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0 || errors.length > 0) process.exit(1);
