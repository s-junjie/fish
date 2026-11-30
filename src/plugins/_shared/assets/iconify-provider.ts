import { createId } from "../../../core/id";
import { createIconifyProviderWithId, type IconifyProviderOptions, type SyncAssetProvider } from "./iconify-search";

export {
  searchIconifySet,
  type IconifyProviderOptions,
  type IconifySearchOptions,
  type SyncAssetProvider
} from "./iconify-search";

export function createIconifyProvider(options: IconifyProviderOptions): SyncAssetProvider {
  return createIconifyProviderWithId(createId, options);
}

export const lucideProvider = createIconifyProvider({
  prefix: "lucide",
  name: "Lucide Icons",
  nameKey: "assets.sourceLucide"
});

export const remixProvider = createIconifyProvider({
  prefix: "ri",
  name: "Remix Icons",
  nameKey: "assets.sourceRemix"
});
