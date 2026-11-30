import type { PathElement } from "../../../core/dsl/types";
import { fetchCollections, fetchIconBodies, fetchIconNames, resolveAlias, type IconifyCollection } from "./iconify";
import { parseIconBody } from "./svg-body";
import type { AssetCredit, AssetProvider, AssetInsertResult, AssetInsertTarget, AssetSearchResult } from "../../../core/plugins/types";

const DEFAULT_STROKE_COLOR = "#000000";
const ICON_PAGE_SIZE = 60;

const titleCase = (slug: string) =>
  slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

const displayName = (name: string) => (name === "x" ? "X" : titleCase(name));

function rank(name: string, query: string, tokens: string[] = []): number {
  if (!query) return 0;
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.split("-")[0] === query) return 2;
  if (name.split("-").includes(query)) return 3;
  if (name.includes(query)) return 4;
  return tokens.length > 1 && tokens.every((t) => name.includes(t)) ? 5 : 6;
}

const creditOf = (set: IconifyCollection | undefined): AssetCredit | undefined => {
  if (!set) return undefined;
  const licence = set.license?.spdx || set.license?.title;
  const url = set.homepage || set.author?.url || set.license?.url;
  if (!licence) return undefined;
  return url ? { name: `${set.name} · ${licence}`, url } : { name: `${set.name} · ${licence}`, url: "" };
};

export interface IconifyProviderOptions {
  prefix: string;
  nameKey: string;
  name: string;
}

export type SyncAssetProvider = Omit<AssetProvider, "insert"> & {
  insert(result: AssetSearchResult, target: AssetInsertTarget): AssetInsertResult;
};

export interface IconifySearchOptions {
  strict?: boolean;
  fallbackNames?: readonly string[];
  defaultCredit?: AssetCredit;
}

export async function searchIconifySet(
  prefix: string,
  query: string,
  limit: number = ICON_PAGE_SIZE,
  offset = 0,
  searchOpts: IconifySearchOptions = {}
): Promise<AssetSearchResult[]> {
  const raw = query.trim().toLowerCase();
  const q = raw.replace(/\s+/g, "-");
  const tokens = raw.split(/[\s-]+/).filter(Boolean);

  let names: string[];
  try {
    names = await fetchIconNames(prefix);
  } catch (err) {
    if (searchOpts.fallbackNames && searchOpts.fallbackNames.length > 0) {
      names = [...searchOpts.fallbackNames];
    } else if (searchOpts.strict) {
      throw err;
    } else {
      return [];
    }
  }

  const matched = (
    q
      ? names.filter((n) => n.includes(q) || (tokens.length > 1 && tokens.every((t) => n.includes(t))))
      : [...names]
  )
    .sort((a, b) => rank(a, q, tokens) - rank(b, q, tokens) || a.localeCompare(b))
    .slice(Math.max(0, offset), offset + limit);
  if (matched.length === 0) return [];

  let batch;
  try {
    batch = await fetchIconBodies(prefix, matched);
  } catch (err) {
    if (searchOpts.strict) throw err;
    return [];
  }

  let credit: AssetCredit | undefined;
  try {
    const all = await fetchCollections([prefix]);
    credit = creditOf(all.find((c) => c.prefix === prefix));
  } catch {
    credit = undefined;
  }
  credit ??= searchOpts.defaultCredit;

  const results: AssetSearchResult[] = [];
  for (const iconName of matched) {
    const icon = resolveAlias(iconName, batch);
    if (!icon) continue;
    const g = parseIconBody(icon.body);
    if (!g) continue;
    results.push({
      id: `${prefix}:${iconName}`,
      name: displayName(iconName),
      iconPaths: [g.d],
      iconRender: {
        mode: g.mode,
        fillRule: g.fillRule,
        strokeWidth: g.strokeWidth,
        cap: g.cap,
        join: g.join
      },
      credit
    });
  }
  return results;
}

export function createIconifyProviderWithId(
  createId: (prefix?: string) => string,
  options: IconifyProviderOptions
): SyncAssetProvider {
  const { prefix } = options;

  return {
    id: prefix,
    name: options.name,
    nameKey: options.nameKey,
    kind: "icon",

    async search(query: string, limit: number = ICON_PAGE_SIZE, offset = 0): Promise<AssetSearchResult[]> {
      return searchIconifySet(prefix, query, limit, offset, { strict: false });
    },

    insert(result, target): AssetInsertResult {
      const d = (result.iconPaths || []).join("");
      const render = result.iconRender;
      const fillMode = render?.mode === "fill";
      const element: PathElement = {
        id: createId("path"),
        type: "path",
        name: result.name,
        x: Math.round(target.x),
        y: Math.round(target.y),
        width: 24,
        height: 24,
        d,
        ...(fillMode
          ? { fills: [{ type: "solid" as const, color: DEFAULT_STROKE_COLOR }] }
          : {
              strokes: [
                {
                  color: DEFAULT_STROKE_COLOR,
                  width: render?.strokeWidth ?? 2,
                  cap: render?.cap ?? "round",
                  join: render?.join ?? "round"
                }
              ]
            }),
        ...(render?.fillRule && render.fillRule !== "nonzero" ? { fillRule: render.fillRule } : {})
      };
      return { element };
    }
  };
}
