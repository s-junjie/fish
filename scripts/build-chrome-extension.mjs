import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createZip } from "./lib/zip.mjs";
import { toPosix } from "./lib/release-layout.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "chrome-extension");
export const EXTENSION_OUTPUT_DIR = path.join(root, "dist-plugins", "chrome-extension");
export const EXTENSION_OUTPUT_ZIP = path.join(root, "dist-plugins", "fish-chrome-extension.zip");

function walk(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
}

export function buildChromeExtension() {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(EXTENSION_OUTPUT_DIR, { recursive: true });

  const files = fs.readdirSync(srcDir).filter((name) => !name.startsWith("."));
  for (const file of files) {
    const srcPath = path.join(srcDir, file);
    const destPath = path.join(EXTENSION_OUTPUT_DIR, file);
    if (fs.statSync(srcPath).isDirectory()) {
      fs.cpSync(srcPath, destPath, { recursive: true });
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }

  const entries = walk(EXTENSION_OUTPUT_DIR).map((file) => ({
    path: toPosix(path.relative(EXTENSION_OUTPUT_DIR, file)),
    data: fs.readFileSync(file),
    mode: 0o644
  }));
  const zip = createZip(entries);
  fs.writeFileSync(EXTENSION_OUTPUT_ZIP, zip);
  console.log(`wrote dist-plugins/chrome-extension/ and dist-plugins/fish-chrome-extension.zip (${zip.length} bytes)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildChromeExtension();
}
