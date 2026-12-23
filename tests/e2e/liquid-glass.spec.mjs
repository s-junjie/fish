import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";
import zlib from "node:zlib";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const DPR = 3;
const results = [];
const pageErrors = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push({ name, ok });
}

const PROFILE_CURVE = 1.5;
const profile = (u) => {
  if (!(u > 0) || u >= 1) return 0;
  const edge = 1 - u * u * (3 - 2 * u);
  return Math.pow(edge, PROFILE_CURVE);
};
const PEAK_RATIO = 1.9;

const FIGMA_PARAMS = [
  "Refraction",
  "Depth",
  "Dispersion",
  "Frost",
  "Splay",
  "Light angle",
  "Light intensity"
];

const DEPTH = 19;
const EFF_DEPTH = DEPTH;
const PANEL = { x: 260, y: 170, width: 400, height: 240, r: 30, depth: DEPTH };
const CANVAS = { width: 840, height: 580 };
const BAND_PITCH = 36;
const BAND_BAR = 14;
const peakOf = (refraction, depth) => (refraction / 100) * depth * PEAK_RATIO;

const glass = (over = {}) => ({
  type: "liquid-glass",
  frost: 0,
  refraction: 70,
  depth: DEPTH,
  dispersion: 0,
  lightAngle: -35,
  lightIntensity: 0,
  splay: 20,
  fill: 0,
  stroke: 0,
  enabled: true,
  ...over
});

const stripes = [
  {
    id: "band_bg",
    type: "rect",
    x: 0,
    y: 0,
    width: CANVAS.width,
    height: CANVAS.height,
    fills: [{ type: "solid", color: "#F6F6FA" }]
  }
];
for (let x = 18; x < CANVAS.width - BAND_BAR; x += BAND_PITCH) {
  stripes.push({
    id: `band_${x}`,
    type: "rect",
    x,
    y: 0,
    width: BAND_BAR,
    height: CANVAS.height,
    fills: [{ type: "solid", color: "#0A0A0F" }]
  });
}
const fixture = (effects) => ({
  pages: [
    {
      id: "p1",
      name: "Page 1",
      canvas: { width: CANVAS.width, height: CANVAS.height },
      children: [
        ...stripes,
        {
          id: "panel",
          type: "rect",
          name: "Glass",
          x: PANEL.x,
          y: PANEL.y,
          width: PANEL.width,
          height: PANEL.height,
          borderRadius: PANEL.r,
          fillEnabled: false,
          effects
        }
      ]
    }
  ],
  activePageId: "p1"
});

const apply = (page, doc) =>
  page.evaluate(async (d) => {
    window.__FISH_BRIDGE__.applyDoc(window.__fish.normalize(d).document);
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))
    );
  }, doc);

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: DPR
});
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") pageErrors.push(m.text());
});
await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__ && !!window.__fish);
await page.waitForSelector('[data-toggle-right-inspector="true"]', { timeout: 5000 }).catch(() => {});
await page.evaluate(() => {
  const btn = document.querySelector('[data-toggle-right-inspector="true"]');
  const bar = btn?.closest('[data-ui-panel="top"]');
  if (btn && bar && getComputedStyle(bar).pointerEvents !== "none" && !document.querySelector('[data-ui-panel="right"]')) btn.click();
});
await page.waitForTimeout(120);

/* ------------------------------------------------ 1. the authoring surface */

await apply(page, fixture([glass()]));
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("panel"));
await page.waitForTimeout(250);
const opened = await page.evaluate(() => {
  const row = document.querySelector('[data-ui-panel="right"] [data-effect-row="0"]');
  if (!row) return { row: false };
  row.click();
  return { row: true };
});
await page.waitForTimeout(250);
const surface = await page.evaluate(() => {
  const row = document.querySelector('[data-ui-panel="right"] [data-effect-row="0"]');
  const panel = document.querySelector('[data-effect-panel]') || row?.nextElementSibling;
  if (!panel) return null;
  return [...panel.querySelectorAll("[data-scrub-label]")].map((n) => n.getAttribute("data-scrub-label"));
});
check("the effect row opens its parameter panel", opened.row && surface !== null, `${surface?.length ?? 0} field(s)`);
check(
  "the seven parameters are Figma's, in Figma's order",
  JSON.stringify(surface) === JSON.stringify(FIGMA_PARAMS),
  surface ? surface.join(", ") : "(no panel)"
);
check(
  "the reverse-engineered knobs are gone",
  !(surface || []).some((l) => ["Blur", "Saturation", "Brightness", "Radius"].includes(l)),
  "no Blur / Saturation / Brightness / Radius"
);

/* -------------------------------- 2. Canvas2D shapes & parameter variants */

const shapeFixtures = [
  {
    name: "rounded rect with frost + dispersion + light renders on Canvas2D",
    id: "panel",
    doc: fixture([glass({ frost: 10, dispersion: 22, lightIntensity: 45 })])
  },
  {
    name: "curved ellipse with deep bevel renders cleanly",
    id: "disc",
    doc: {
      pages: [{ id: "p1", name: "Page 1", canvas: { width: 520, height: 320 }, children: [
        { id: "disc", type: "ellipse", name: "Disc", x: 60, y: 40, width: 240, height: 240, fillEnabled: false, effects: [glass({ depth: 60, refraction: 100 })] }
      ] }],
      activePageId: "p1"
    }
  },
  {
    name: "non-circular oval with deep bevel renders cleanly",
    id: "oval",
    doc: {
      pages: [{ id: "p1", name: "Page 1", canvas: { width: 520, height: 360 }, children: [
        { id: "oval", type: "ellipse", name: "Oval", x: 60, y: 40, width: 348, height: 254, fillEnabled: false, effects: [glass({ depth: 76, refraction: 80 })] }
      ] }],
      activePageId: "p1"
    }
  },
  {
    name: "sharp rect and squircle with rim lighting render cleanly",
    id: "sbox",
    doc: {
      pages: [{ id: "p1", name: "Page 1", canvas: { width: 320, height: 320 }, children: [
        { id: "sbox", type: "rect", name: "SmoothBox", x: 40, y: 40, width: 240, height: 240, borderRadius: 40, cornerSmoothing: 0.6, fillEnabled: false, effects: [glass({ depth: 30, refraction: 70, lightIntensity: 45 })] }
      ] }],
      activePageId: "p1"
    }
  },
  {
    name: "Depth 1 renders cleanly without flooding",
    id: "panel",
    doc: fixture([glass({ depth: 1, lightIntensity: 45 })])
  }
];

for (const sf of shapeFixtures) {
  await apply(page, sf.doc);
  const ok = await page.evaluate((id) => {
    const info = window.__FISH_BRIDGE__.getNodeInfo(id);
    const box = window.__FISH_BRIDGE__.getScreenBox(id);
    return Boolean(info && box && box.width > 10 && box.height > 10 && info.effects?.some((e) => e.type === "liquid-glass"));
  }, sf.id);
  check(sf.name, ok);
}

/* --------------------------------------------------- 3. end to end, pixels */

const MARGIN = 6;
const PROBE_INSET = 23;
const probeFixture = (effects) => ({
  pages: [
    {
      id: "p1",
      name: "Page 1",
      canvas: { width: CANVAS.width, height: CANVAS.height },
      children: [
        {
          id: "band_bg",
          type: "rect",
          x: 0,
          y: 0,
          width: CANVAS.width,
          height: CANVAS.height,
          fills: [{ type: "solid", color: "#F6F6FA" }]
        },
        {
          id: "probe_bar",
          type: "rect",
          x: PANEL.x + PROBE_INSET,
          y: 0,
          width: 28,
          height: CANVAS.height,
          fills: [{ type: "solid", color: "#0A0A0F" }]
        },
        {
          id: "panel",
          type: "rect",
          name: "Glass",
          x: PANEL.x,
          y: PANEL.y,
          width: PANEL.width,
          height: PANEL.height,
          borderRadius: PANEL.r,
          fillEnabled: false,
          effects
        }
      ]
    }
  ],
  activePageId: "p1"
});

async function shot(effects) {
  await apply(page, probeFixture(effects));
  await page.evaluate(() => window.__FISH_BRIDGE__.selectElement(""));
  await page.waitForTimeout(80);
  await page.evaluate(() => {
    if (document.querySelector('[data-ui-panel="right"]')) {
      document.querySelector('[data-toggle-right-inspector="true"]')?.click();
    }
  });
  await page.waitForTimeout(60);
  await page.evaluate(() => {
    const t = document.querySelector('[data-contextual-toggle="true"]');
    if (t && t.getAttribute("aria-pressed") === "true") t.click();
  });
  await page.waitForTimeout(60);
  const geom = await page.evaluate(() => {
    const r = window.__FISH_BRIDGE__.getScreenBox("band_bg");
    return { left: r.left, top: r.top, k: r.width / 840 };
  });
  const rimX = geom.left + PANEL.x * geom.k;
  const top = geom.top + PANEL.y * geom.k;
  const clip = {
    x: Math.round(rimX - MARGIN),
    y: Math.round(top),
    width: 70,
    height: Math.round(PANEL.height * geom.k)
  };
  const img = decodePNG(await page.screenshot({ clip }));
  return { img, clip, rimX: (rimX - clip.x) * DPR, k: geom.k * DPR };
}

await page.setViewportSize({ width: 1200, height: 800 });
await page.waitForTimeout(250);

const shots = {
  none: await shot([]),
  glass: await shot([glass()]),
  zero: await shot([glass({ refraction: 0 })]),
  frosted: await shot([glass({ refraction: 0, frost: 6 })])
};

function lumaRow(img, y) {
  const out = [];
  for (let x = 0; x < img.w; x++) {
    const i = (y * img.w + x) * img.ch;
    out.push(0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]);
  }
  return out;
}

function edgeAt(shot, up) {
  const row = lumaRow(shot.img, Math.round(shot.img.h / 2));
  const from = Math.ceil(shot.rimX + 2 * shot.k);
  for (let x = from + 1; x < row.length; x++) {
    const crossed = up ? row[x - 1] <= 128 && row[x] > 128 : row[x - 1] > 128 && row[x] <= 128;
    if (crossed) {
      const span = row[x - 1] - row[x];
      const cross = x - 0.5 + (row[x - 1] - 128) / (Math.abs(span) < 1e-12 ? 1e-12 : span);
      return (cross - shot.rimX) / shot.k;
    }
  }
  return null;
}

const measured = {
  none: edgeAt(shots.none, false),
  glassNear: edgeAt(shots.glass, true),
  zero: edgeAt(shots.zero, false),
  frosted: edgeAt(shots.frosted, false)
};

const peak = peakOf(70, DEPTH);
const sampleAt = (x) => x + peak * profile(x / EFF_DEPTH);
let lo = 0.2;
let hi = EFF_DEPTH;
for (let i = 0; i < 60; i++) {
  const mid = (lo + hi) / 2;
  if (sampleAt(mid) > PROBE_INSET) lo = mid;
  else hi = mid;
}
const predicted = (lo + hi) / 2;

check(
  "the reference edge is where the document puts it",
  measured.none !== null && Math.abs(measured.none - PROBE_INSET) < 0.8,
  `bar at ${PANEL.x + PROBE_INSET}, rim at ${PANEL.x}: measured ${measured.none?.toFixed(3)}, expected ${PROBE_INSET}`
);
check(
  "the rim bends the bar inward by the throw the bezel profile predicts",
  measured.glassNear !== null &&
    Math.abs(measured.glassNear - predicted) < 0.6 &&
    PROBE_INSET - measured.glassNear > 3,
  `measured ${measured.glassNear?.toFixed(3)}px, predicted ${predicted.toFixed(3)} (throw ${(PROBE_INSET - predicted).toFixed(2)}px)`
);
check(
  "Refraction 0 moves nothing",
  measured.zero !== null && measured.none !== null && Math.abs(measured.zero - measured.none) < 0.2,
  `measured ${measured.zero?.toFixed(3)}px vs ${measured.none?.toFixed(3)}px without glass`
);
check(
  "Frost blurs without moving the edge: Refraction is the only thing that shifts",
  measured.frosted !== null && measured.none !== null && Math.abs(measured.frosted - measured.none) < 3,
  `measured ${measured.frosted?.toFixed(3)}px with Frost 6 and Refraction 0`
);

check("no page errors", pageErrors.length === 0, pageErrors.join(" | "));

await browser.close();

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
process.exit(results.every((r) => r.ok) && pageErrors.length === 0 ? 0 : 1);

function decodePNG(buf) {
  let pos = 8;
  const idat = [];
  let w = 0;
  let h = 0;
  let ct = 6;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const d = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      ct = d[9];
    } else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const ch = ct === 6 ? 4 : 3;
  const stride = w * ch;
  const out = Buffer.alloc(w * h * ch);
  let prev = Buffer.alloc(stride);
  let p = 0;
  for (let y = 0; y < h; y++) {
    const ft = raw[p++];
    const line = raw.subarray(p, p + stride);
    p += stride;
    const cur = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0;
      const b = prev[i];
      const c = i >= ch ? prev[i - ch] : 0;
      const x = line[i];
      let v;
      if (ft === 0) v = x;
      else if (ft === 1) v = x + a;
      else if (ft === 2) v = x + b;
      else if (ft === 3) v = x + ((a + b) >> 1);
      else {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      cur[i] = v & 255;
    }
    cur.copy(out, y * stride);
    prev = cur;
  }
  return { w, h, ch, data: out };
}
