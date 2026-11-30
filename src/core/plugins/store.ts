import { signal } from "@preact/signals";
import { installedRecords, installFromFile, uninstallPlugin } from "./loader";
import { installPluginFromCatalog } from "./catalog";
import type { PluginManifest } from "./manifest";

export interface PluginListSnapshot {
  items: PluginManifest[];
  ready: boolean;
  error: string | null;
}

let installed: PluginManifest[] = [];
let ready = false;
let error: string | null = null;

export const pluginList = signal<PluginListSnapshot>({ items: [], ready: false, error: null });

function rebuild(): void {
  pluginList.value = { items: installed, ready, error };
}

export async function hydratePlugins(): Promise<void> {
  if (ready && !error) return;
  try {
    const records = await installedRecords();
    installed = records.map((r) => r.manifest).sort((a, b) => a.id.localeCompare(b.id));
    error = null;
  } catch (err) {
error = err instanceof Error ? err.message : String(err);
    installed = [];
  }
  ready = true;
  rebuild();
}

export async function installPluginFile(file: Blob): Promise<PluginManifest> {
  const record = await installFromFile(file);
  installed = [...installed.filter((m) => m.id !== record.id), record.manifest].sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  error = null;
  rebuild();
  return record.manifest;
}

export async function installPluginOnline(
  manifest: PluginManifest,
  options?: { catalogBaseUrl?: string; fetchImpl?: typeof globalThis.fetch }
): Promise<PluginManifest> {
  const installedManifest = await installPluginFromCatalog(manifest, options);
  installed = [...installed.filter((m) => m.id !== installedManifest.id), installedManifest].sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  error = null;
  rebuild();
  return installedManifest;
}

export async function removePlugin(id: string): Promise<void> {
  await uninstallPlugin(id);
  installed = installed.filter((m) => m.id !== id);
  rebuild();
}
