import { useCallback, useMemo } from "preact/hooks";
import { assetUsageCounts, unusedAssetIds } from "../../core/dsl/asset-usage";
import { releaseAsset } from "../../core/assets/render-uri";
import type { AssetRef, DesignDocument } from "../../core/dsl/types";
import { t } from "../../i18n";

interface AssetUsageOptions {
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  showHint: (message: string) => void;
}

export function useAssetUsage({ doc, docRef, commitSnapshot, showHint }: AssetUsageOptions) {
  const assetUsage = useMemo(() => assetUsageCounts(doc), [doc]);

  const cleanUnusedAssets = useCallback(() => {
    const current = docRef.current;
    const unused = new Set(unusedAssetIds(current));
    if (unused.size === 0) {
      showHint(t("assets.noUnused"));
      return;
    }
    const all = current.assets ?? [];
    const kept: AssetRef[] = all.filter((asset) => !unused.has(asset.id));
    const keptUris = new Set(kept.map((asset) => asset.uri));
    for (const asset of all) {
      if (unused.has(asset.id) && !keptUris.has(asset.uri)) releaseAsset(asset.uri);
    }
    commitSnapshot({ ...current, assets: kept });
    showHint(t("assets.removedUnused", { count: unused.size }));
  }, [docRef, commitSnapshot, showHint]);

  return { assetUsage, cleanUnusedAssets };
}
