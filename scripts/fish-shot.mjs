#!/usr/bin/env node
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { loadPlaywright } from "./lib/playwright-loader.mjs";

const args = process.argv.slice(2);
if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
  console.log("Usage: node scripts/fish-shot.mjs <file.fish.html> [scale] [out.png]");
  process.exit(0);
}

const targetPath = path.resolve(process.cwd(), args[0]);
if (!fs.existsSync(targetPath)) {
  console.error(`Error: File not found: ${targetPath}`);
  process.exit(1);
}

const scale = Math.max(1, Math.min(4, Number(args[1]) || 1));
const outPath = path.resolve(process.cwd(), args[2] || targetPath.replace(/\.html$/i, "") + (scale > 1 ? `@${scale}x.png` : ".png"));

const htmlContent = fs.readFileSync(targetPath, "utf-8");
let canvasWidth = null;
let canvasHeight = null;

const docMatch = htmlContent.match(/<script\s+id=["']design-doc["'][^>]*>([\s\S]*?)<\/script>/i);
if (docMatch) {
  try {
    const doc = JSON.parse(docMatch[1]);
    const page = (doc.pages || []).find((p) => p.id === doc.activePageId) || doc.pages?.[0];
    const canvas = page?.canvas || doc.canvas;
    if (
      typeof canvas?.width === "number" &&
      Number.isFinite(canvas.width) &&
      canvas.width > 0 &&
      typeof canvas?.height === "number" &&
      Number.isFinite(canvas.height) &&
      canvas.height > 0
    ) {
      canvasWidth = Math.max(1, Math.round(canvas.width));
      canvasHeight = Math.max(1, Math.round(canvas.height));
    }
  } catch (e) {
  }
}

async function capture() {
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const baseUrl = pathToFileURL(targetPath).href;
  try {
    let origin = "";
    const page = await browser.newPage({
      viewport: { width: canvasWidth ?? 1280, height: canvasHeight ?? 720 },
      deviceScaleFactor: scale
    });

    if (canvasWidth === null || canvasHeight === null) {
      await page.goto(`${baseUrl}?view=canvas&report=1&scale=${scale}`, { waitUntil: "networkidle" });
      await page.waitForSelector("#fish-report", { state: "attached", timeout: 5000 }).catch(() => {});
      const report = await page.evaluate(() => {
        const el = document.getElementById("fish-report");
        if (!el?.textContent) return null;
        try {
          return JSON.parse(el.textContent);
        } catch {
          return null;
        }
      });
      const winMatch = typeof report?.window === "string" ? /^(\d+)x(\d+)$/.exec(report.window) : null;
      canvasWidth = winMatch ? Math.max(1, Number(winMatch[1])) : 1280;
      canvasHeight = winMatch ? Math.max(1, Number(winMatch[2])) : 720;
      if (typeof report?.origin === "string" && report.origin) {
        origin = report.origin;
      }
      await page.setViewportSize({ width: canvasWidth, height: canvasHeight });
    }

    const originQuery = origin ? `&origin=${encodeURIComponent(origin)}` : "";
    await page.goto(`${baseUrl}?view=canvas${originQuery}`, { waitUntil: "networkidle" });
    await page.waitForSelector("svg", { timeout: 5000 });
    await page.screenshot({ path: outPath, clip: { x: 0, y: 0, width: canvasWidth, height: canvasHeight } });

    const stats = fs.statSync(outPath);
    console.log(`Saved screenshot (${Math.round(canvasWidth * scale)}x${Math.round(canvasHeight * scale)} @${scale}x, ${(stats.size / 1024).toFixed(1)} KB): ${outPath}`);
  } finally {
    await browser.close();
  }
}

capture().catch((err) => {
  console.error("Screenshot capture failed:", err);
  process.exit(1);
});
