import { insertRemoteImage } from "../../../core/plugins/remote-image";
import type {
  AssetInsertResult,
  AssetInsertTarget,
  AssetProvider,
  AssetSearchResult
} from "../../../core/plugins/types";
import { searchOpenverse } from "./openverse-search";

export {
  OPENVERSE_LICENSE_FILTERS,
  __resetOpenverseThrottle,
  searchOpenverse,
  type OpenverseLicenseFilter
} from "./openverse-search";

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
