import { fetchPluginCatalog } from "../../core/plugins/catalog";
import { installPluginOnline } from "../../core/plugins/store";
import { t } from "../../i18n";
import type { HintAction } from "../hooks/useHint";

export const IMPORTER_PLUGIN_ID = "fish.importer";

let installingImporter = false;

export interface PromptInstallImporterOptions {
  showHint: (msg: string, action?: HintAction) => void;
  setBusy: (msg: string | null) => void;
  onInstalled?: () => void;
}

export async function installImporterPlugin(options: PromptInstallImporterOptions): Promise<void> {
  const { showHint, setBusy, onInstalled } = options;
  if (installingImporter) return;
  installingImporter = true;
  setBusy(t("plugins.installing"));
  try {
    const catalog = await fetchPluginCatalog();
    const target = catalog.plugins.find((p) => p.id === IMPORTER_PLUGIN_ID);
    if (!target) {
      showHint(t("plugins.importCatalogMissing"));
      return;
    }
    await installPluginOnline(target);
    if (onInstalled) {
      onInstalled();
    } else {
      showHint(t("plugins.installed"));
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    showHint(t("plugins.installFailed", { error: message }), {
      label: t("plugins.install"),
      onClick: () => {
        void installImporterPlugin(options);
      }
    });
  } finally {
    installingImporter = false;
    setBusy(null);
  }
}

export function promptInstallImporter(options: PromptInstallImporterOptions): void {
  options.showHint(t("plugins.importRequiresPlugin"), {
    label: t("plugins.install"),
    onClick: () => {
      void installImporterPlugin(options);
    }
  });
}
