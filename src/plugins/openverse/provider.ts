import { insertRemoteImage } from "../_host";
import type { AssetInsertResult, AssetInsertTarget, AssetProvider, AssetSearchResult } from "../../core/plugins/types";
import { searchOpenverse } from "../_shared/assets/openverse-search";

export { OPENVERSE_LICENSE_FILTERS, type OpenverseLicenseFilter } from "../_shared/assets/openverse-search";

export const openverseProvider: AssetProvider = {
  id: "openverse",
  name: "Openverse",
  nameKey: "assets.sourceOpenverse",
  kind: "image",
  remote: true,
  search: searchOpenverse,
  async insert(result: AssetSearchResult, target: AssetInsertTarget): Promise<AssetInsertResult> {
    return insertRemoteImage(result, target);
  }
};
