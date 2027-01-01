import { afterEach, describe, expect, it } from "vitest";
import type { PluginManifest } from "../src/core/plugins/manifest";
import { availablePluginUpdates, pluginList, remotePlugins } from "../src/core/plugins/store";

const manifest = (id: string, version: string): PluginManifest => ({
  id,
  name: id,
  description: id,
  category: "plugin",
  icon: "import",
  version,
  hostApi: "1",
  sha256: "",
  bytes: 0
});

afterEach(() => {
  pluginList.value = { items: [], ready: false, error: null };
  remotePlugins.value = [];
});

describe("availablePluginUpdates", () => {
  it("reports only installed plugins with newer remote versions", () => {
    pluginList.value = {
      items: [manifest("fish.importer", "1.0.2"), manifest("fish.agent", "1.2.0")],
      ready: true,
      error: null
    };
    remotePlugins.value = [
      manifest("fish.importer", "1.0.3"),
      manifest("fish.agent", "1.2.0"),
      manifest("fish.icons", "2.0.0")
    ];

    expect(availablePluginUpdates.value.map((p) => p.id)).toEqual(["fish.importer"]);
  });

  it("clears once the local plugin matches or exceeds the remote version", () => {
    pluginList.value = {
      items: [manifest("fish.importer", "1.0.2")],
      ready: true,
      error: null
    };
    remotePlugins.value = [manifest("fish.importer", "1.0.3")];
    expect(availablePluginUpdates.value).toHaveLength(1);

    pluginList.value = {
      items: [manifest("fish.importer", "1.0.3")],
      ready: true,
      error: null
    };
    expect(availablePluginUpdates.value).toHaveLength(0);
  });
});
