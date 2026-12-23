import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(MODULE_DIR, "..", "..", "..");
const DEFAULT_ORIGIN = "https://dl.fish.themindstudio.cc";

function localTemplateCandidates(): string[] {
  const root = process.env.FISH_REPO_ROOT || REPO_ROOT;
  const cwd = process.cwd();
  return [
    process.env.FISH_BLANK_TEMPLATE || "",
    path.join(cwd, "dist", "index.html"),
    path.join(root, "dist", "index.html")
  ].filter(Boolean);
}

async function downloadBlankTemplate(target: string): Promise<void> {
  const origin = (process.env.FISH_RELEASE_ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, "");
  const urls = [
    `${origin}/stable/fish.html`,
    `${origin}/templates/blank.fish.html`,
    `${origin}/fish/templates/blank.fish.html`
  ];
  let lastError: unknown = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) {
        lastError = new Error(`${url} -> HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      if (!html.includes('id="design-doc"')) {
        lastError = new Error(`${url} did not return a FISH document`);
        continue;
      }
      await fsp.writeFile(target, html, "utf8");
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `blank FISH template is unavailable at ${target}: ${lastError instanceof Error ? lastError.message : String(lastError)}`
  );
}

export async function ensureFileHosted(filePath: string): Promise<{ filePath: string; created: boolean }> {
  const resolved = path.resolve(process.cwd(), filePath);
  await fsp.mkdir(path.dirname(resolved), { recursive: true });
  try {
    await fsp.access(resolved, fs.constants.F_OK);
    return { filePath: resolved, created: false };
  } catch {}
  for (const candidate of localTemplateCandidates()) {
    try {
      await fsp.access(candidate, fs.constants.R_OK);
      await fsp.copyFile(candidate, resolved);
      return { filePath: resolved, created: true };
    } catch {}
  }
  await downloadBlankTemplate(resolved);
  return { filePath: resolved, created: true };
}

export async function readHostedHtml(filePath: string): Promise<string | null> {
  try {
    return await fsp.readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

export async function writeHostedHtml(filePath: string, html: string): Promise<number> {
  const dir = path.dirname(filePath);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}`);
  await fsp.writeFile(tmp, html, "utf8");
  try {
    await fsp.rename(tmp, filePath);
  } catch (err) {
    try {
      await fsp.copyFile(tmp, filePath);
      await fsp.unlink(tmp);
    } catch {
      try {
        await fsp.unlink(tmp);
      } catch {}
      throw err;
    }
  }
  return Buffer.byteLength(html, "utf8");
}
