
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createZip } from "./lib/zip.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "figma-plugin");

export const PLUGIN_SOURCES = ["collect.js", "host.js", "bundle.js"];
export const PLUGIN_OUTPUT = "plugin.js";
export const UI_TEMPLATE = "ui.src.html";
export const UI_OUTPUT = "ui.html";
export const PLUGIN_OUTPUT_DIR = path.join(root, "dist-plugins", "figma-plugin");
export const PLUGIN_OUTPUT_ZIP = path.join(root, "dist-plugins", "fish-figma-plugin.zip");

const ICON_SOURCE = path.join(root, "chrome-extension", "icons", "icon128.png");

const BUNDLE_MARKER = "      // @@FISH_BUNDLE@@";

export function buildPlugin(sources = PLUGIN_SOURCES) {
  const parts = sources.map((name) => {
    const body = fs.readFileSync(path.join(dir, name), "utf8").trimEnd();
    return `// ---- ${name} ${"-".repeat(Math.max(0, 60 - name.length))}\n${body}`;
  });
  return `${parts.join("\n\n")}\n`;
}

export function buildUi() {
  const template = fs.readFileSync(path.join(dir, UI_TEMPLATE), "utf8");
  if (!template.includes(BUNDLE_MARKER)) {
    throw new Error(`${UI_TEMPLATE} has no ${BUNDLE_MARKER} marker — the archive transport cannot be inlined.`);
  }
  const bundle = fs
    .readFileSync(path.join(dir, "bundle.js"), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => (line.trim() ? `      ${line}` : line))
    .join("\n");
  return template.replace(BUNDLE_MARKER, bundle);
}

export function writeFigmaPlugin() {
  fs.mkdirSync(PLUGIN_OUTPUT_DIR, { recursive: true });
  for (const [out, next] of [
    [PLUGIN_OUTPUT, buildPlugin()],
    [UI_OUTPUT, buildUi()]
  ]) {
    const outPath = path.join(PLUGIN_OUTPUT_DIR, out);
    const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : null;
    if (current !== next) {
      fs.writeFileSync(outPath, next);
      console.log(`wrote ${path.relative(root, outPath)} (${next.length} bytes)`);
    } else {
      console.log(`${path.relative(root, outPath)} is up to date`);
    }
  }

  for (const [from, to] of [
    [path.join(dir, "manifest.json"), "manifest.json"],
    [ICON_SOURCE, "icon.png"]
  ]) {
    fs.copyFileSync(from, path.join(PLUGIN_OUTPUT_DIR, to));
  }

  const members = ["manifest.json", PLUGIN_OUTPUT, UI_OUTPUT, "icon.png"];
  const zip = createZip(
    members.map((name) => ({
      path: name,
      data: fs.readFileSync(path.join(PLUGIN_OUTPUT_DIR, name)),
      mode: 0o644
    }))
  );
  fs.writeFileSync(PLUGIN_OUTPUT_ZIP, zip);
  console.log(`wrote ${path.relative(root, PLUGIN_OUTPUT_DIR)}/ and ${path.relative(root, PLUGIN_OUTPUT_ZIP)} (${zip.length} bytes)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFigmaPlugin();
}
