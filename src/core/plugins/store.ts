import { computed, signal } from "@preact/signals";
import { installedRecords, installFromFile, uninstallPlugin } from "./loader";
import { fetchPluginCatalog, installPluginFromCatalog, isNewerVersion } from "./catalog";
import type { PluginManifest } from "./manifest";

export interface PluginListSnapshot {
  items: PluginManifest[];
  ready: boolean;
  error: string | null;
}

let installed: PluginManifest[] = [];
let ready = false;
let error: string | null = null;
let catalogInFlight: Promise<PluginManifest[]> | null = null;

export const pluginList = signal<PluginListSnapshot>({ items: [], ready: false, error: null });
export const remotePlugins = signal<PluginManifest[]>([]);

export const availablePluginUpdates = computed<PluginManifest[]>(() => {
  const remote = remotePlugins.value;
  if (remote.length === 0) return [];
  const installedMap = new Map(pluginList.value.items.map((m) => [m.id, m]));
  return remote.filter((candidate) => {
    const local = installedMap.get(candidate.id);
    return Boolean(local && isNewerVersion(candidate.version, local.version));
  });
});

export function refreshPluginCatalog(options?: {
  url?: string;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<PluginManifest[]> {
  if (catalogInFlight && !options?.url && !options?.fetchImpl) return catalogInFlight;
  const req = fetchPluginCatalog(options?.url, options?.fetchImpl)
    .then((cat) => {
      const items = Array.isArray(cat.plugins) ? cat.plugins : [];
      remotePlugins.value = items;
      return items;
    })
    .catch(() => remotePlugins.peek())
    .finally(() => {
      if (catalogInFlight === req) catalogInFlight = null;
    });
  if (!options?.url && !options?.fetchImpl) catalogInFlight = req;
  return req;
}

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
