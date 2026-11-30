import { createId } from "../_host";
import {
  createIconifyProviderWithId,
  type IconifyProviderOptions,
  type SyncAssetProvider
} from "../_shared/assets/iconify-search";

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
