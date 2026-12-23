import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-effects-parity-"));
const results = [];
const pageErrors = [];

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push({ name, ok });
}

const W = 960;
const H = 940;
const BOUNDS = { x: 0, y: 0, width: W, height: H };

const bwStripes = Array.from({ length: 18 }, (_, i) => ({
  id: `bw_${i}`,
  type: "rect",
  x: 30 + i * 10,
  y: 390,
  width: 10,
  height: 150,
  fills: [{ type: "solid", color: i % 2 === 0 ? "#000000" : "#FFFFFF" }]
}));

const doc = {
  version: "0.1",
  name: "EffectsParity",
  canvas: { width: W, height: H, background: { type: "solid", color: "#FFFFFF" } },
  pages: [
    {
      id: "p1",
      name: "Page 1",
      canvas: { width: W, height: H, background: { type: "solid", color: "#FFFFFF" } },
      children: [
        {
          id: "board",
          type: "frame",
          name: "Board",
          x: 0,
          y: 0,
          width: W,
          height: H,
          overflow: "hidden",
          fills: [{ type: "linear-gradient", from: "#FFFBEB", to: "#E0F2FE", angle: 135 }],
          children: [
            {
              id: "drop_green",
              type: "rect",
              x: 30,
              y: 40,
              width: 120,
              height: 80,
              fills: [{ type: "solid", color: "#D9D9D9" }],
              effects: [
                {
                  type: "drop-shadow",
                  color: "rgba(34, 197, 94, 0.55)",
                  offset: { x: 6, y: 10 },
                  blur: 16,
                  spread: 0,
                  enabled: true
                }
              ]
            },
            {
              id: "drop_spread",
              type: "rect",
              x: 210,
              y: 40,
              width: 120,
              height: 80,
              borderRadius: 14,
              fills: [{ type: "solid", color: "#FFFFFF" }],
              effects: [
                {
                  type: "drop-shadow",
                  color: "rgba(15, 23, 42, 0.4)",
                  offset: { x: 0, y: 10 },
                  blur: 20,
                  spread: 6,
                  enabled: true
                }
              ]
            },
            {
              id: "drop_neg_trans",
              type: "rect",
              x: 390,
              y: 40,
              width: 120,
              height: 80,
              borderRadius: 14,
              fills: [{ type: "solid", color: "rgba(59, 130, 246, 0.45)" }],
              effects: [
                {
                  type: "drop-shadow",
                  color: "rgba(0, 0, 0, 0.5)",
                  offset: { x: 0, y: 12 },
                  blur: 18,
                  spread: -4,
                  enabled: true
                }
              ]
            },
            {
              id: "inner_red",
              type: "rect",
              x: 570,
              y: 40,
              width: 120,
              height: 100,
              fills: [{ type: "solid", color: "#D9D9D9" }],
              effects: [
                {
                  type: "inner-shadow",
                  color: "rgba(239, 68, 68, 0.85)",
                  offset: { x: 10, y: 12 },
                  blur: 12,
                  spread: 8,
                  enabled: true
                },
                {
                  type: "drop-shadow",
                  color: "rgba(34, 197, 94, 0.55)",
                  offset: { x: 4, y: 8 },
                  blur: 14,
                  spread: 0,
                  enabled: true
                }
              ]
            },
            {
              id: "txt_sh",
              type: "text",
              x: 740,
              y: 60,
              width: 190,
              height: 50,
              content: "text shadow",
              style: { fontFamily: "Arial, Helvetica, sans-serif", fontSize: 28, fontWeight: 700 },
              fills: [{ type: "solid", color: "#000000" }],
              effects: [
                {
                  type: "drop-shadow",
                  color: "rgba(239, 68, 68, 0.7)",
                  offset: { x: 8, y: 8 },
                  blur: 4,
                  enabled: true
                }
              ]
            },
            {
              id: "stripe_r2",
              type: "rect",
              x: 20,
              y: 260,
              width: 920,
              height: 40,
              fills: [{ type: "solid", color: "#1E293B" }]
            },
            {
              id: "glass_frost_wrap",
              type: "frame",
              x: 30,
              y: 220,
              width: 160,
              height: 120,
              fillEnabled: false,
              effects: [
                {
                  type: "drop-shadow",
                  color: "rgba(2, 6, 23, 0.45)",
                  offset: { x: 0, y: 8 },
                  blur: 14,
                  spread: 0,
                  enabled: true
                }
              ],
              children: [
                {
                  id: "glass_frost",
                  type: "rect",
                  x: 0,
                  y: 0,
                  width: 160,
                  height: 120,
                  borderRadius: 26,
                  fillEnabled: false,
                  effects: [
                    {
                      type: "liquid-glass",
                      refraction: 80,
                      depth: 24,
                      dispersion: 60,
                      frost: 4,
                      splay: 35,
                      lightAngle: -45,
                      lightIntensity: 75,
                      enabled: true
                    }
                  ]
                }
              ]
            },
            {
              id: "blend_mul",
              type: "rect",
              x: 220,
              y: 220,
              width: 140,
              height: 120,
              borderRadius: 18,
              blendMode: "multiply",
              fills: [{ type: "solid", color: "#38BDF8" }]
            },
            {
              id: "blend_diff",
              type: "rect",
              x: 390,
              y: 220,
              width: 140,
              height: 120,
              borderRadius: 18,
              fills: [{ type: "solid", color: "#FACC15", blendMode: "difference" }]
            },
            {
              id: "blend_screen",
              type: "rect",
              x: 560,
              y: 220,
              width: 140,
              height: 120,
              borderRadius: 18,
              blendMode: "screen",
              fills: [{ type: "solid", color: "#3B82F6" }]
            },
            {
              id: "blend_overlay",
              type: "rect",
              x: 730,
              y: 220,
              width: 140,
              height: 120,
              borderRadius: 18,
              blendMode: "overlay",
              fills: [{ type: "solid", color: "#F59E0B" }]
            },
            ...bwStripes,
            {
              id: "backdrop_nested",
              type: "frame",
              x: 45,
              y: 405,
              width: 150,
              height: 120,
              borderRadius: 20,
              overflow: "hidden",
              fills: [{ type: "solid", color: "rgba(255, 255, 255, 0.2)" }],
              effects: [{ type: "backdrop-blur", blur: 16, enabled: true }],
              children: [
                {
                  id: "backdrop_child_blend",
                  type: "ellipse",
                  x: 85,
                  y: 35,
                  width: 50,
                  height: 50,
                  blendMode: "overlay",
                  fills: [{ type: "solid", color: "#EC4899" }]
                }
              ]
            },
            {
              id: "stripe_r3",
              type: "rect",
              x: 230,
              y: 450,
              width: 710,
              height: 40,
              fills: [{ type: "solid", color: "#059669" }]
            },
            {
              id: "glass_clear",
              type: "rect",
              x: 250,
              y: 410,
              width: 160,
              height: 120,
              borderRadius: 30,
              fillEnabled: false,
              effects: [
                {
                  type: "liquid-glass",
                  refraction: 90,
                  depth: 26,
                  dispersion: 70,
                  frost: 0,
                  splay: 30,
                  lightAngle: -45,
                  lightIntensity: 75,
                  enabled: true
                }
              ]
            },
            {
              id: "glass_rot",
              type: "rect",
              x: 460,
              y: 410,
              width: 150,
              height: 120,
              borderRadius: 26,
              rotation: 16,
              fillEnabled: false,
              effects: [
                {
                  type: "liquid-glass",
                  refraction: 80,
                  depth: 24,
                  dispersion: 60,
                  frost: 2,
                  splay: 35,
                  lightAngle: -45,
                  lightIntensity: 75,
                  enabled: true
                }
              ]
            },
            {
              id: "comp_glass",
              type: "component",
              x: 660,
              y: 410,
              width: 120,
              height: 120,
              borderRadius: 22,
              fills: [{ type: "solid", color: "rgba(255, 255, 255, 0.25)" }],
              effects: [
                {
                  type: "liquid-glass",
                  refraction: 75,
                  depth: 22,
                  dispersion: 45,
                  frost: 4,
                  splay: 30,
                  lightAngle: -45,
                  lightIntensity: 70,
                  enabled: true
                },
                {
                  type: "drop-shadow",
                  color: "rgba(0, 0, 0, 0.25)",
                  offset: { x: 0, y: 8 },
                  blur: 14,
                  spread: 0,
                  enabled: true
                }
              ],
              children: []
            },
            {
              id: "inst_glass",
              type: "instance",
              componentId: "comp_glass",
              x: 810,
              y: 410,
              width: 120,
              height: 120
            },
            {
              id: "glass_clip_frame",
              type: "frame",
              x: 40,
              y: 348,
              width: 360,
              height: 34,
              borderRadius: 14,
              overflow: "hidden",
              fills: [{ type: "solid", color: "#1E293B" }],
              children: [
                {
                  id: "glass_clip_child",
                  type: "rect",
                  x: -24,
                  y: -4,
                  width: 408,
                  height: 42,
                  borderRadius: 18,
                  fillEnabled: false,
                  effects: [
                    {
                      type: "liquid-glass",
                      refraction: 80,
                      depth: 20,
                      dispersion: 70,
                      frost: 0,
                      splay: 20,
                      lightAngle: -45,
                      lightIntensity: 80,
                      enabled: true
                    }
                  ]
                }
              ]
            },
            {
              id: "glass_rim_frame",
              type: "frame",
              x: 540,
              y: 348,
              width: 340,
              height: 34,
              borderRadius: 14,
              fills: [{ type: "solid", color: "#64748B" }],
              children: [
                {
                  id: "glass_rim_child",
                  type: "rect",
                  x: 8,
                  y: 3,
                  width: 324,
                  height: 28,
                  borderRadius: 14,
                  fillEnabled: false,
                  effects: [
                    {
                      type: "liquid-glass",
                      refraction: 0,
                      depth: 14,
                      dispersion: 0,
                      frost: 0,
                      splay: 30,
                      lightAngle: -45,
                      lightIntensity: 90,
                      enabled: true
                    }
                  ]
                }
              ]
            },
            {
              id: "group_iso",
              type: "frame",
              x: 30,
              y: 575,
              width: 180,
              height: 80,
              opacity: 0.55,
              blendMode: "multiply",
              fillEnabled: false,
              children: [
                { id: "gi_a", type: "rect", x: 0, y: 0, width: 110, height: 80, fills: [{ type: "solid", color: "#EF4444" }] },
                { id: "gi_b", type: "rect", x: 70, y: 0, width: 110, height: 80, fills: [{ type: "solid", color: "#3B82F6" }] }
              ]
            },
            {
              id: "mask_group",
              type: "frame",
              x: 250,
              y: 575,
              width: 140,
              height: 80,
              fillEnabled: false,
              children: [
                {
                  id: "mask_inv_shape",
                  type: "rect",
                  x: 0,
                  y: 0,
                  width: 100,
                  height: 80,
                  isMask: true,
                  maskMode: "luminance",
                  maskInvert: true,
                  fills: [{ type: "linear-gradient", from: "#000000", to: "#FFFFFF", angle: 90 }]
                },
                {
                  id: "mask_inv_target",
                  type: "rect",
                  x: 0,
                  y: 0,
                  width: 140,
                  height: 80,
                  fills: [{ type: "solid", color: "#10B981" }]
                }
              ]
            },
            {
              id: "layer_blur",
              type: "rect",
              x: 440,
              y: 580,
              width: 140,
              height: 70,
              borderRadius: 12,
              fills: [{ type: "solid", color: "#6366F1" }],
              effects: [{ type: "layer-blur", blur: 10, enabled: true }]
            },
            {
              id: "tear_card",
              type: "rect",
              x: 640,
              y: 580,
              width: 160,
              height: 70,
              fills: [{ type: "solid", color: "#F8FAFC" }],
              effects: [{ type: "tear", profile: "zigzag", side: "bottom", scale: 12, seed: 3, enabled: true }]
            },
            {
              id: "grad_linear",
              type: "rect",
              x: 30,
              y: 690,
              width: 120,
              height: 85,
              borderRadius: 12,
              fills: [
                {
                  type: "linear-gradient",
                  from: "#EF4444",
                  to: "#3B82F6",
                  angle: 135,
                  stops: [
                    { offset: 0, color: "#EF4444" },
                    { offset: 0.5, color: "#F59E0B" },
                    { offset: 1, color: "#3B82F6" }
                  ]
                }
              ]
            },
            {
              id: "grad_radial",
              type: "rect",
              x: 170,
              y: 690,
              width: 160,
              height: 85,
              borderRadius: 12,
              fills: [
                {
                  type: "radial-gradient",
                  from: "#FDE047",
                  to: "#7C3AED",
                  radius: 0.6
                }
              ]
            },
            {
              id: "grad_angular",
              type: "rect",
              x: 350,
              y: 690,
              width: 120,
              height: 85,
              borderRadius: 12,
              fills: [
                {
                  type: "angular-gradient",
                  from: "#EC4899",
                  to: "#06B6D4",
                  stops: [
                    { offset: 0, color: "#EC4899" },
                    { offset: 0.5, color: "#FACC15" },
                    { offset: 1, color: "#06B6D4" }
                  ]
                }
              ]
            },
            {
              id: "grad_diamond",
              type: "rect",
              x: 490,
              y: 690,
              width: 120,
              height: 85,
              borderRadius: 12,
              fills: [
                {
                  type: "diamond-gradient",
                  from: "#FFFFFF",
                  to: "#1D4ED8",
                  radius: 0.65
                }
              ]
            },
            {
              id: "pat_checker",
              type: "rect",
              x: 630,
              y: 690,
              width: 140,
              height: 85,
              borderRadius: 10,
              fills: [
                {
                  type: "pattern",
                  motif: "checker",
                  foreground: "#16A34A",
                  background: "#FEF9C3",
                  tile: { width: 16, height: 16 }
                }
              ]
            },
            {
              id: "pat_stripes",
              type: "rect",
              x: 790,
              y: 690,
              width: 140,
              height: 85,
              borderRadius: 10,
              fills: [
                {
                  type: "pattern",
                  motif: "diagonal-stripes",
                  foreground: "#0F172A",
                  background: "#E2E8F0",
                  angle: 45,
                  tile: { width: 14, height: 14 }
                }
              ]
            },
            {
              id: "stroke_align",
              type: "rect",
              x: 30,
              y: 815,
              width: 150,
              height: 85,
              borderRadius: 14,
              fills: [{ type: "solid", color: "#FFFFFF" }],
              strokes: [
                { color: "#2563EB", width: 6, align: "outside" },
                { color: "#F97316", width: 4, align: "inside" }
              ]
            },
            {
              id: "stroke_dashed_grad",
              type: "rect",
              x: 210,
              y: 815,
              width: 150,
              height: 85,
              borderRadius: 14,
              fills: [{ type: "solid", color: "#FFFFFF" }],
              strokes: [
                {
                  width: 5,
                  align: "center",
                  cap: "round",
                  dashArray: [10, 6],
                  paint: { type: "linear-gradient", from: "#EC4899", to: "#3B82F6", angle: 90 }
                }
              ]
            },
            {
              id: "stroke_custom_sides",
              type: "rect",
              x: 390,
              y: 815,
              width: 150,
              height: 85,
              fills: [{ type: "solid", color: "#FFFFFF" }],
              strokes: [
                {
                  color: "#DC2626",
                  width: 1,
                  side: "custom",
                  sides: { top: 8, right: 2, bottom: 10, left: 4 },
                  align: "inside"
                }
              ]
            },
            {
              id: "pat_dots_hex",
              type: "rect",
              x: 570,
              y: 815,
              width: 150,
              height: 85,
              borderRadius: 10,
              fills: [
                {
                  type: "pattern",
                  motif: "dots",
                  tileType: "horizontal-hexagonal",
                  weight: 6,
                  foreground: "#7C3AED",
                  background: "#F5F3FF",
                  tile: { width: 16, height: 16 }
                }
              ]
            },
            {
              id: "tilt_3d",
              type: "rect",
              x: 760,
              y: 815,
              width: 150,
              height: 85,
              borderRadius: 14,
              rotateX: 18,
              rotateY: -22,
              perspective: 600,
              fills: [{ type: "linear-gradient", from: "#6366F1", to: "#EC4899", angle: 135 }],
              effects: [
                {
                  type: "drop-shadow",
                  color: "rgba(15, 23, 42, 0.45)",
                  offset: { x: 0, y: 10 },
                  blur: 16,
                  spread: 0,
                  enabled: true
                }
              ]
            }
          ]
        }
      ]
    }
  ],
  activePageId: "p1"
};

const REGIONS = [
  { name: "drop_green", x: 15, y: 25, w: 160, h: 125, gt: true, live: true },
  { name: "drop_spread", x: 190, y: 25, w: 165, h: 130, gt: true, live: true },
  { name: "drop_neg_trans", x: 375, y: 25, w: 155, h: 125, gt: true, live: true },
  { name: "inner_red", x: 550, y: 25, w: 165, h: 145, gt: true, live: true },
  { name: "txt_sh", x: 730, y: 45, w: 215, h: 75, gt: true, live: true },
  { name: "glass_frost", x: 25, y: 215, w: 170, h: 130, gt: false, live: true },
  { name: "blend_mul", x: 215, y: 215, w: 150, h: 130, gt: true, live: true },
  { name: "blend_diff", x: 385, y: 215, w: 150, h: 130, gt: true, live: true },
  { name: "blend_screen", x: 555, y: 215, w: 150, h: 130, gt: true, live: true },
  { name: "blend_overlay", x: 725, y: 215, w: 150, h: 130, gt: true, live: true },
  { name: "backdrop_nested", x: 40, y: 400, w: 160, h: 130, gt: true, live: false },
  { name: "glass_clear", x: 245, y: 405, w: 170, h: 130, gt: true, live: true },
  { name: "glass_rot", x: 445, y: 395, w: 180, h: 150, gt: false, live: false },
  { name: "comp_glass", x: 648, y: 400, w: 150, h: 145, gt: true, live: true },
  { name: "inst_glass", x: 800, y: 400, w: 140, h: 140, gt: true, live: true },
  { name: "glass_clip", x: 8, y: 340, w: 424, h: 50, gt: true, live: true },
  { name: "glass_rim", x: 536, y: 340, w: 348, h: 50, gt: true, live: true },
  { name: "group_iso", x: 25, y: 570, w: 190, h: 90, gt: true, live: true },
  { name: "mask_inv", x: 245, y: 570, w: 150, h: 90, gt: true, live: true },
  { name: "layer_blur", x: 425, y: 565, w: 170, h: 100, gt: true, live: true },
  { name: "tear_card", x: 635, y: 575, w: 170, h: 85, gt: true, live: true },
  { name: "grad_linear", x: 25, y: 685, w: 130, h: 95, gt: true, live: true },
  { name: "grad_radial", x: 165, y: 685, w: 170, h: 95, gt: true, live: true },
  { name: "grad_angular", x: 345, y: 685, w: 130, h: 95, gt: true, live: true },
  { name: "grad_diamond", x: 485, y: 685, w: 130, h: 95, gt: true, live: true },
  { name: "pat_checker", x: 625, y: 685, w: 150, h: 95, gt: true, live: true },
  { name: "pat_stripes", x: 785, y: 685, w: 150, h: 95, gt: true, live: true },
  { name: "stroke_align", x: 20, y: 805, w: 170, h: 105, gt: true, live: true },
  { name: "stroke_dashed_grad", x: 202, y: 807, w: 166, h: 101, gt: true, live: true },
  { name: "stroke_custom_sides", x: 385, y: 810, w: 160, h: 95, gt: true, live: true },
  { name: "pat_dots_hex", x: 565, y: 810, w: 160, h: 95, gt: true, live: true },
  { name: "tilt_3d", x: 740, y: 795, w: 205, h: 135, gt: true, live: false }
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") pageErrors.push(m.text());
  });
  await page.goto(pathToFileURL(html).href);
  await page.waitForFunction(() => !!window.__FISH_BRIDGE__ && !!window.__fish);
  await page.evaluate(async (rawDoc) => {
    const norm = window.__fish.normalize(rawDoc).document;
    window.__FISH_BRIDGE__.applyDoc(norm);
    window.__FISH_BRIDGE__.selectElement("");
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 350))));
  }, doc);

  const boardBox = await page.evaluate(() => window.__FISH_BRIDGE__.getScreenBox("board"));
  const liveBuf = await page.screenshot({
    clip: {
      x: Math.round(boardBox.left),
      y: Math.round(boardBox.top),
      width: Math.max(1, Math.round(boardBox.width)),
      height: Math.max(1, Math.round(boardBox.height))
    }
  });
  const liveDataUrl = "data:image/png;base64," + liveBuf.toString("base64");

  const docHtml = fs.readFileSync(html, "utf-8").replace(
    /<script id="design-doc" type="application\/json">[\s\S]*?<\/script>/,
    `<script id="design-doc" type="application/json">${JSON.stringify(doc)}</script>`
  );
  const gtPath = path.join(tmpDir, "gt.fish.html");
  fs.writeFileSync(gtPath, docHtml);
  const pageGt = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  pageGt.on("pageerror", (e) => pageErrors.push(String(e)));
  await pageGt.goto(pathToFileURL(gtPath).href + "?view=canvas");
  await pageGt.waitForTimeout(500);
  const gtBuf = await pageGt.screenshot({ clip: { x: 0, y: 0, width: W, height: H } });
  const gtDataUrl = "data:image/png;base64," + gtBuf.toString("base64");
  await pageGt.close();

  const report = await page.evaluate(
    async ({ bounds, regions, liveUrl, gtUrl, w, h }) => {
      const decodeToCanvas = async (dataUrl, outW, outH) => {
        const img = new Image();
        await new Promise((res, rej) => {
          img.onload = res;
          img.onerror = () => rej(new Error("PNG decode failed"));
          img.src = dataUrl;
        });
        const c = document.createElement("canvas");
        c.width = outW;
        c.height = outH;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, outW, outH);
        return ctx.getImageData(0, 0, outW, outH).data;
      };

      const mae = (a, b, imgW, rx, ry, rw, rh) => {
        let sum = 0;
        let count = 0;
        for (let y = ry; y < ry + rh; y++) {
          for (let x = rx; x < rx + rw; x++) {
            const i = (y * imgW + x) * 4;
            sum +=
              Math.abs(a[i] - b[i]) +
              Math.abs(a[i + 1] - b[i + 1]) +
              Math.abs(a[i + 2] - b[i + 2]);
            count += 3;
          }
        }
        return count > 0 ? sum / count : 0;
      };

      const meanRgb = (data, imgW, rx, ry, rw, rh) => {
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let y = ry; y < ry + rh; y++) {
          for (let x = rx; x < rx + rw; x++) {
            const i = (y * imgW + x) * 4;
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
            a += data[i + 3];
            n++;
          }
        }
        return [r / n, g / n, b / n, a / n];
      };

      const maxChromaSpread = (data, imgW, rx, ry, rw, rh) => {
        let best = 0;
        for (let y = ry; y < ry + rh; y++) {
          for (let x = rx; x < rx + rw; x++) {
            const i = (y * imgW + x) * 4;
            const s = Math.max(
              Math.abs(data[i] - data[i + 1]),
              Math.abs(data[i + 1] - data[i + 2]),
              Math.abs(data[i] - data[i + 2])
            );
            if (s > best) best = s;
          }
        }
        return best;
      };

      const lumSpreadRow = (data, imgW, fromX, toX, y) => {
        let lo = 255, hi = 0;
        for (let x = fromX; x < toX; x++) {
          const i = (y * imgW + x) * 4;
          const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          if (l < lo) lo = l;
          if (l > hi) hi = l;
        }
        return hi - lo;
      };

      const lumSpreadRect = (data, imgW, rx, ry, rw, rh) => {
        let lo = 255, hi = 0;
        for (let y = ry; y < ry + rh; y++) {
          for (let x = rx; x < rx + rw; x++) {
            const i = (y * imgW + x) * 4;
            const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            if (l < lo) lo = l;
            if (l > hi) hi = l;
          }
        }
        return hi - lo;
      };

      const exp1Url = await window.__fish.exportCanvasPng({ scale: 1, bounds });
      const exp2Url = await window.__fish.exportCanvasPng({ scale: 2, bounds });

      const exp1 = await decodeToCanvas(exp1Url, w, h);
      const exp2Down = await decodeToCanvas(exp2Url, w, h);
      const exp2 = await decodeToCanvas(exp2Url, w * 2, h * 2);
      const gt = await decodeToCanvas(gtUrl, w * 2, h * 2);
      const live = await decodeToCanvas(liveUrl, w, h);

      const scaleBoardMae = mae(exp1, exp2Down, w, 0, 0, w, h);
      const regionStats = regions.map((r) => ({
        name: r.name,
        scaleMae: mae(exp1, exp2Down, w, r.x, r.y, r.w, r.h),
        gtMae: r.gt ? mae(exp2, gt, w * 2, r.x * 2, r.y * 2, r.w * 2, r.h * 2) : null,
        liveMae: r.live ? mae(live, exp1, w, r.x, r.y, r.w, r.h) : null
      }));

      const innerTop = meanRgb(exp2, w * 2, 580 * 2, 46 * 2, 80 * 2, 12 * 2);
      const innerBot = meanRgb(exp2, w * 2, 580 * 2, 122 * 2, 80 * 2, 12 * 2);

      const dropLiveShadow = meanRgb(live, w, 45, 122, 100, 12);
      const dropLiveBg = meanRgb(live, w, 2, 122, 18, 12);
      const dropExpShadow = meanRgb(exp2, w * 2, 45 * 2, 122 * 2, 100 * 2, 12 * 2);
      const dropExpBg = meanRgb(exp2, w * 2, 2 * 2, 122 * 2, 18 * 2, 12 * 2);
      const dropLiveDelta = (dropLiveShadow[1] - dropLiveShadow[0]) - (dropLiveBg[1] - dropLiveBg[0]);
      const dropExpDelta = (dropExpShadow[1] - dropExpShadow[0]) - (dropExpBg[1] - dropExpBg[0]);

      const txt1 = meanRgb(exp1, w, 750, 92, 130, 6);
      const txt2 = meanRgb(exp2, w * 2, 750 * 2, 92 * 2, 130 * 2, 6 * 2);
      const txtBg = meanRgb(exp1, w, 750, 42, 130, 6);

      const mulPx = meanRgb(exp2, w * 2, 250 * 2, 270 * 2, 80 * 2, 20 * 2);
      const diffPx = meanRgb(exp2, w * 2, 420 * 2, 270 * 2, 80 * 2, 20 * 2);
      const screenPx = meanRgb(exp2, w * 2, 590 * 2, 270 * 2, 80 * 2, 20 * 2);

      const clearRimChroma = maxChromaSpread(exp2, w * 2, 250 * 2, 445 * 2, 22 * 2, 50 * 2);
      const rotRimChroma = maxChromaSpread(exp2, w * 2, 455 * 2, 445 * 2, 26 * 2, 50 * 2);

      const frostGlassChroma = maxChromaSpread(exp2, w * 2, 30 * 2, 220 * 2, 160 * 2, 120 * 2);
      const rimTop = meanRgb(exp2, w * 2, 650 * 2, 702, 100 * 2, 4);
      const rimMid = meanRgb(exp2, w * 2, 650 * 2, 724, 100 * 2, 20);
      const rimBot = meanRgb(exp2, w * 2, 650 * 2, 754, 100 * 2, 4);
      const lumaOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

      const backdropOutside = lumSpreadRow(exp2, w * 2, 32 * 2, 44 * 2, 460 * 2);
      const backdropInside = lumSpreadRow(exp2, w * 2, 55 * 2, 115 * 2, 460 * 2);

      const selInnerUrl = await window.__fish.exportCanvasPng({
        scale: 2,
        bounds: { x: 540, y: 20, width: 180, height: 150 },
        allowedElementIds: new Set(["inner_red"])
      });
      const selInner = await decodeToCanvas(selInnerUrl, 360, 300);
      const selInnerCornerA = selInner[3];
      const selInnerCenter = meanRgb(selInner, 360, 140, 120, 60, 40);

      const rgbDist = (a, b) =>
        Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

      const gradLinearDiff = rgbDist(
        meanRgb(exp2, w * 2, 42 * 2, 702 * 2, 16 * 2, 16 * 2),
        meanRgb(exp2, w * 2, 122 * 2, 748 * 2, 16 * 2, 16 * 2)
      );
      const gradRadialDiff = rgbDist(
        meanRgb(exp2, w * 2, 240 * 2, 725 * 2, 20 * 2, 15 * 2),
        meanRgb(exp2, w * 2, 178 * 2, 725 * 2, 12 * 2, 15 * 2)
      );
      const gradAngularDiff = rgbDist(
        meanRgb(exp2, w * 2, 410 * 2, 700 * 2, 16 * 2, 12 * 2),
        meanRgb(exp2, w * 2, 410 * 2, 754 * 2, 16 * 2, 12 * 2)
      );
      const gradDiamondDiff = rgbDist(
        meanRgb(exp2, w * 2, 542 * 2, 725 * 2, 16 * 2, 16 * 2),
        meanRgb(exp2, w * 2, 496 * 2, 696 * 2, 14 * 2, 14 * 2)
      );

      const patCheckerSpread = lumSpreadRow(exp2, w * 2, 640 * 2, 760 * 2, 730 * 2);
      const patStripesSpread = lumSpreadRow(exp2, w * 2, 800 * 2, 920 * 2, 730 * 2);
      const patDotsHexSpread = lumSpreadRect(exp2, w * 2, 580 * 2, 825 * 2, 130 * 2, 65 * 2);

      const maskInvLeft = meanRgb(exp2, w * 2, 256 * 2, 605 * 2, 14 * 2, 20 * 2);
      const maskInvRight = meanRgb(exp2, w * 2, 334 * 2, 605 * 2, 12 * 2, 20 * 2);
      const maskInvOutside = meanRgb(exp2, w * 2, 362 * 2, 605 * 2, 20 * 2, 20 * 2);
      const maskInvLeftGreen = maskInvLeft[1] - maskInvLeft[0];
      const maskInvRightGreen = maskInvRight[1] - maskInvRight[0];
      const maskInvOutsideGreen = maskInvOutside[1] - maskInvOutside[0];

      const customBot = meanRgb(exp2, w * 2, 420 * 2, 892 * 2, 90 * 2, 7 * 2);
      const customRight = meanRgb(exp2, w * 2, 533 * 2, 835 * 2, 7 * 2, 45 * 2);
      const customBotRed = customBot[0] - customBot[1];
      const customRightRed = customRight[0] - customRight[1];

      const inkRowBounds = (data, imgW, fromX, toX, y) => {
        let left = -1;
        let right = -1;
        for (let x = fromX; x < toX; x++) {
          const i = (y * imgW + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          if (chroma > 45 && (r > g + 20 || b > g + 20)) {
            if (left === -1) left = x;
            right = x;
          }
        }
        return [left, right];
      };
      const tiltTopBounds = inkRowBounds(exp2, w * 2, 740 * 2, 940 * 2, 832 * 2);
      const tiltBotBounds = inkRowBounds(exp2, w * 2, 740 * 2, 940 * 2, 882 * 2);
      const tiltCenter = meanRgb(exp2, w * 2, 815 * 2, 845 * 2, 40 * 2, 24 * 2);
      const tiltBg = meanRgb(exp2, w * 2, 742 * 2, 797 * 2, 10 * 2, 10 * 2);
      const tiltInkDiff = rgbDist(tiltCenter, tiltBg);
      const tiltEdgeSkew =
        tiltTopBounds[0] !== -1 && tiltBotBounds[0] !== -1
          ? Math.max(
              Math.abs(tiltTopBounds[0] - tiltBotBounds[0]),
              Math.abs(tiltTopBounds[1] - tiltBotBounds[1])
            )
          : -1;

      const selGlassUrl = await window.__fish.exportCanvasPng({
        scale: 2,
        bounds: { x: 240, y: 400, width: 180, height: 140 },
        allowedElementIds: new Set(["glass_clear"])
      });
      const selGlass = await decodeToCanvas(selGlassUrl, 360, 280);
      const selGlassCornerA = selGlass[3];

      const selTiltUrl = await window.__fish.exportCanvasPng({
        scale: 2,
        bounds: { x: 740, y: 795, width: 205, height: 135 },
        allowedElementIds: new Set(["tilt_3d"])
      });
      const selTilt = await decodeToCanvas(selTiltUrl, 410, 270);
      const selTiltCornerA = selTilt[3];
      const selTiltCenter = meanRgb(selTilt, 410, 175, 115, 60, 40);

      return {
        scaleBoardMae,
        regionStats,
        innerTopRedDom: innerTop[0] - innerTop[1],
        innerBotRedDom: innerBot[0] - innerBot[1],
        dropLiveDelta,
        dropExpDelta,
        txtRed1: (txt1[0] - txt1[1]) - (txtBg[0] - txtBg[1]),
        txtRed2: (txt2[0] - txt2[1]) - (txtBg[0] - txtBg[1]),
        mulDist: Math.abs(mulPx[0] - 0x38) + Math.abs(mulPx[1] - 0xbd) + Math.abs(mulPx[2] - 0xf8),
        diffDist: Math.abs(diffPx[0] - 0xfa) + Math.abs(diffPx[1] - 0xcc) + Math.abs(diffPx[2] - 0x15),
        screenDist: Math.abs(screenPx[0] - 0x3b) + Math.abs(screenPx[1] - 0x82) + Math.abs(screenPx[2] - 0xf6),
        clearRimChroma,
        rotRimChroma,
        frostGlassChroma,
        rimTopLuma: lumaOf(rimTop),
        rimMidLuma: lumaOf(rimMid),
        rimBotLuma: lumaOf(rimBot),
        backdropOutside,
        backdropInside,
        gradLinearDiff,
        gradRadialDiff,
        gradAngularDiff,
        gradDiamondDiff,
        patCheckerSpread,
        patStripesSpread,
        patDotsHexSpread,
        maskInvLeftGreen,
        maskInvRightGreen,
        maskInvOutsideGreen,
        customBotRed,
        customRightRed,
        tiltInkDiff,
        tiltEdgeSkew,
        tiltTopBounds,
        tiltBotBounds,
        selInnerCornerA,
        selInnerCenterA: selInnerCenter[3],
        selGlassCornerA,
        selTiltCornerA,
        selTiltCenterA: selTiltCenter[3]
      };
    },
    { bounds: BOUNDS, regions: REGIONS, liveUrl: liveDataUrl, gtUrl: gtDataUrl, w: W, h: H }
  );

  check(
    "whole board @2x downsampled matches @1x",
    report.scaleBoardMae < 4,
    `MAE ${report.scaleBoardMae.toFixed(2)}`
  );

  for (const s of report.regionStats) {
    check(
      `scale invariance (${s.name})`,
      s.scaleMae < 6,
      `MAE ${s.scaleMae.toFixed(2)}`
    );
    if (s.gtMae !== null) {
      check(
        `export@2x vs svg ground truth (${s.name})`,
        s.gtMae < 9,
        `MAE ${s.gtMae.toFixed(2)}`
      );
    }
    if (s.liveMae !== null) {
      check(
        `live canvas2d vs export@1x (${s.name})`,
        s.liveMae < 14,
        `MAE ${s.liveMae.toFixed(2)}`
      );
    }
  }

  check(
    "inner-shadow spread>0 keeps offset asymmetry (top redder than bottom)",
    report.innerTopRedDom - report.innerBotRedDom > 35,
    `top ${report.innerTopRedDom.toFixed(1)} vs bottom ${report.innerBotRedDom.toFixed(1)}`
  );
  check(
    "drop-shadow green density matches live canvas2d and export@2x",
    report.dropLiveDelta > 25 && report.dropExpDelta > 25 && Math.abs(report.dropLiveDelta - report.dropExpDelta) < 18,
    `live ${report.dropLiveDelta.toFixed(1)} vs exp2 ${report.dropExpDelta.toFixed(1)}`
  );
  check(
    "text shadow offset and intensity survive @2x export",
    report.txtRed1 > 6 && report.txtRed2 > 6 && Math.abs(report.txtRed1 - report.txtRed2) < 10,
    `exp1 ${report.txtRed1.toFixed(1)} vs exp2 ${report.txtRed2.toFixed(1)}`
  );
  check(
    "multiply/difference/screen after liquid-glass still composite over stripe",
    report.mulDist > 40 && report.diffDist > 40 && report.screenDist > 40,
    `mul ${report.mulDist.toFixed(0)}, diff ${report.diffDist.toFixed(0)}, screen ${report.screenDist.toFixed(0)}`
  );
  check(
    "liquid-glass (frost=0) preserves chromatic dispersion at rim",
    report.clearRimChroma > 20,
    `maxSpread ${report.clearRimChroma.toFixed(1)}`
  );
  check(
    "rotated liquid-glass preserves chromatic dispersion at rim",
    report.rotRimChroma > 20,
    `maxSpread ${report.rotRimChroma.toFixed(1)}`
  );
  check(
    "liquid-glass inside a filtered parent exports its refracted dispersion",
    report.frostGlassChroma > 80,
    `maxSpread ${report.frostGlassChroma.toFixed(1)}`
  );
  check(
    "exported liquid-glass keeps the baked directional rim light",
    report.rimTopLuma > report.rimMidLuma + 20 &&
      report.rimTopLuma > report.rimBotLuma + 12 &&
      report.rimBotLuma > report.rimMidLuma + 6,
    `top ${report.rimTopLuma.toFixed(1)}, mid ${report.rimMidLuma.toFixed(1)}, bottom ${report.rimBotLuma.toFixed(1)}`
  );
  check(
    "nested backdrop-blur collapses stripe contrast",
    report.backdropOutside > 180 && report.backdropInside < 40,
    `outside ${report.backdropOutside.toFixed(1)} vs inside ${report.backdropInside.toFixed(1)}`
  );
  check(
    "copy-as-png selection exports inner_red on transparent background",
    report.selInnerCornerA === 0 && report.selInnerCenterA === 255,
    `cornerA ${report.selInnerCornerA}, centerA ${report.selInnerCenterA.toFixed(0)}`
  );
  check(
    "copy-as-png selection exports glass_clear on transparent background",
    report.selGlassCornerA === 0,
    `cornerA ${report.selGlassCornerA}`
  );
  check(
    "gradients render non-flat color transitions",
    report.gradLinearDiff > 60 &&
      report.gradRadialDiff > 60 &&
      report.gradAngularDiff > 60 &&
      report.gradDiamondDiff > 60,
    `linear ${report.gradLinearDiff.toFixed(0)}, radial ${report.gradRadialDiff.toFixed(0)}, angular ${report.gradAngularDiff.toFixed(0)}, diamond ${report.gradDiamondDiff.toFixed(0)}`
  );
  check(
    "patterns preserve spatial luminance contrast across tiles",
    report.patCheckerSpread > 80 &&
      report.patStripesSpread > 80 &&
      report.patDotsHexSpread > 80,
    `checker ${report.patCheckerSpread.toFixed(1)}, stripes ${report.patStripesSpread.toFixed(1)}, hexDots ${report.patDotsHexSpread.toFixed(1)}`
  );
  check(
    "inverted luminance mask reveals dark side and hides light and outside regions",
    report.maskInvLeftGreen > 100 && report.maskInvRightGreen < 25 && report.maskInvOutsideGreen < 25,
    `left ${report.maskInvLeftGreen.toFixed(1)}, right ${report.maskInvRightGreen.toFixed(1)}, outside ${report.maskInvOutsideGreen.toFixed(1)}`
  );
  check(
    "custom stroke sides render thicker bottom edge than right edge",
    report.customBotRed > 80 && report.customBotRed - report.customRightRed > 60,
    `bottom ${report.customBotRed.toFixed(1)} vs right ${report.customRightRed.toFixed(1)}`
  );
  check(
    "3d tilt renders gradient ink with perspective skew",
    report.tiltInkDiff > 60 && report.tiltEdgeSkew > 2,
    `inkDiff ${report.tiltInkDiff.toFixed(0)}, skew ${report.tiltEdgeSkew}px (top ${report.tiltTopBounds.join("-")}, bot ${report.tiltBotBounds.join("-")})`
  );
  check(
    "copy-as-png selection exports tilt_3d on transparent background",
    report.selTiltCornerA === 0 && report.selTiltCenterA === 255,
    `cornerA ${report.selTiltCornerA}, centerA ${report.selTiltCenterA.toFixed(2)}`
  );
  check("no page errors", pageErrors.length === 0, pageErrors.join(" | "));
} finally {
  await browser.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length > 0 ? 1 : 0);
