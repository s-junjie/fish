import { signal } from "@preact/signals";
import { openPlugin } from "../../core/plugins/loader";
import type { PluginManifest, PluginModule } from "../../core/plugins/manifest";

export type PluginRuntime =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; manifest: PluginManifest; mod: PluginModule }
  | { status: "error"; error: string };

export const pluginRuntime = signal<PluginRuntime>({ status: "idle" });

let requested: string | null = null;

export function openPluginPanel(id: string): void {
  requested = id;
  pluginRuntime.value = { status: "loading" };
  void openPlugin(id)
    .then(({ manifest, mod }) => {
      if (requested !== id) return;
      pluginRuntime.value = { status: "ready", manifest, mod };
    })
    .catch((err: unknown) => {
      if (requested !== id) return;
      pluginRuntime.value = { status: "error", error: err instanceof Error ? err.message : String(err) };
    });
}

export function closePluginPanel(): void {
  requested = null;
  pluginRuntime.value = { status: "idle" };
}
