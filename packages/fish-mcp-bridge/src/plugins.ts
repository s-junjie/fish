import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(MODULE_DIR, "..", "..", "..");
const TRAILER = "//#fish-plugin:";

export interface LocalPluginManifest {
  id: string;
  name?: string;
  description?: string;
  category?: string;
  icon?: string;
  version: string;
  hostApi: string;
  sha256: string;
  bytes: number;
  [key: string]: unknown;
}

function pluginRoots(): string[] {
  const roots = [
    process.env.FISH_DIST_PLUGINS || "",
    path.join(process.cwd(), "dist-plugins"),
    path.join(process.env.FISH_REPO_ROOT || REPO_ROOT, "dist-plugins")
  ].filter(Boolean);
  return [...new Set(roots)];
}

function parseSignedManifest(file: string): LocalPluginManifest | null {
  try {
    const bytes = fs.readFileSync(file);
    const view = bytes.subarray(Math.max(0, bytes.length - 32768)).toString("utf8");
    const at = view.lastIndexOf(TRAILER);
    if (at < 0) return null;
    const trailer = view.slice(at + TRAILER.length).trim();
    const envelope = JSON.parse(Buffer.from(trailer, "base64").toString("utf8")) as { payload?: unknown };
    if (typeof envelope.payload !== "string") return null;
    const manifest = JSON.parse(envelope.payload) as LocalPluginManifest;
    if (!manifest || typeof manifest.id !== "string" || typeof manifest.version !== "string") return null;
    return manifest;
  } catch {
    return null;
  }
}

function readRootVersion(): string {
  for (const root of [process.env.FISH_REPO_ROOT || REPO_ROOT, process.cwd()]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { version?: string };
      if (pkg.version) return pkg.version;
    } catch {}
  }
  return "0.0.0";
}

function scanRoot(root: string): { catalog: string; files: Map<string, string> } | null {
  if (!fs.existsSync(root)) return null;
  const plugins: LocalPluginManifest[] = [];
  const files = new Map<string, string>();
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const idDir = path.join(root, entry.name);
    let versions: fs.Dirent[] = [];
    try {
      versions = fs.readdirSync(idDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const versionEntry of versions) {
      if (!versionEntry.isDirectory()) continue;
      const version = versionEntry.name;
      const file = path.join(idDir, version, "plugin.js");
      if (!fs.existsSync(file)) continue;
      const manifest = parseSignedManifest(file);
      if (!manifest) continue;
      plugins.push(manifest);
      files.set(`${manifest.id}/${manifest.version}`, file);
    }
  }
  if (plugins.length === 0) return null;
  const catalog = JSON.stringify({ app: "fish", version: readRootVersion(), plugins }, null, 2);
  return { catalog, files };
}

let cached: { at: number; catalog: string; files: Map<string, string> } | null = null;

function loadLocalPlugins(): { catalog: string; files: Map<string, string> } | null {
  const now = Date.now();
  if (cached && now - cached.at < 2000) return cached;
  for (const root of pluginRoots()) {
    const scanned = scanRoot(root);
    if (scanned) {
      cached = { at: now, ...scanned };
      return cached;
    }
  }
  return null;
}

export function localCatalogJson(): string | null {
  return loadLocalPlugins()?.catalog ?? null;
}

export function localPluginFile(id: string, version: string): string | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(id) || !/^[a-zA-Z0-9._-]+$/.test(version)) return null;
  const data = loadLocalPlugins();
  if (!data) return null;
  const key = `${id}/${version}`;
  const file = data.files.get(key);
  if (file) return file;
  const alt = path.join(process.cwd(), "dist-plugins", id, version, "plugin.js");
  return fs.existsSync(alt) ? alt : null;
}
