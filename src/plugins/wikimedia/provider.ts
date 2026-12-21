import type {
  AssetInsertResult,
  AssetInsertTarget,
  AssetProvider,
  AssetSearchResult
} from "../../core/plugins/types";
import { searchWikimedia } from "../_shared/assets/wikimedia-search";

export type InsertRemoteImage = (
  result: AssetSearchResult,
  target: AssetInsertTarget
) => Promise<AssetInsertResult>;

export function createWikimediaProvider(insert: InsertRemoteImage): AssetProvider {
  return {
    id: "wikimedia",
    name: "Wikimedia Commons",
    kind: "image",
    remote: true,

    search(query: string, limit?: number): Promise<AssetSearchResult[]> {
      return searchWikimedia(query, limit);
    },

    insert(result: AssetSearchResult, target: AssetInsertTarget): Promise<AssetInsertResult> {
      return insert(result, target);
    }
  };
}
