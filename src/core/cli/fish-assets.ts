import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compactDocumentJson, documentJson } from "../document-json";
import { normalizeDesignDocument } from "../dsl/normalize";
import { createId } from "../id";
import { openverseProvider } from "../../plugins/_shared/assets/openverse-provider";
import { searchWikimedia } from "../../plugins/_shared/assets/wikimedia-search";
import { readConfiguredPixabayKey, searchPixabay } from "../../plugins/_shared/assets/pixabay-search";
import { setIconifyStorage } from "../../plugins/_shared/assets/iconify";
import { lucideProvider, remixProvider, searchIconifySet } from "../../plugins/_shared/assets/iconify-provider";
import { parseSvgIconDocument, scaleSvgPathData } from "../../plugins/_shared/assets/svg-body";
import { dataUriBytes, embedImageBytes, embedImageUri, formatBytes } from "./image-embed";
import type { EmbeddedImage } from "./image-embed";
import type { AssetRef, DesignDocument, DesignElement, ImagePaint, Paint, PathElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { pageRoots, referencedAssetIds, unusedAssetIds } from "../dsl/asset-usage";
import { injectDocumentBlock, readDocument, reportRepairs, REPAIRED_HINT } from "./doc-source";
import type { Source } from "./doc-source";
import type { NormalizationRepair } from "../dsl/normalize/shared";

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function writeDocBack(src: Source, doc: DesignDocument, outFile?: string, compact = false): string {
  const json = (compact ? compactDocumentJson(doc) : documentJson(doc)).replace(/<\//g, "\\u003c/");
  const target = outFile ?? src.file;
  const targetIsHtml = target.endsWith(".html");
  if (targetIsHtml && src.html) {
    const next = injectDocumentBlock(src.source, json);
    fs.writeFileSync(target, next);
  } else {
    fs.writeFileSync(target, json);
  }
  return target;
}

type LoadFailure = { code: number; message: string };
type LoadedDoc = { src: Source; doc: DesignDocument; repairs: NormalizationRepair[] };

function isFailure(result: LoadedDoc | LoadFailure): result is LoadFailure {
  return "code" in result;
}

function loadDocument(file: string): LoadedDoc | LoadFailure {
  const read = readDocument(file);
  if ("error" in read) return { code: read.code, message: read.error };
  const normalized = normalizeDesignDocument(read.value);
  return { src: read.src, doc: normalized.document, repairs: normalized.repairs };
}

function reportFailure(failure: LoadFailure): number {
  console.error(failure.message);
  return failure.code;
}

export function compactCommand(file: string, opts: { out?: string }): number {
  const read = readDocument(file);
  if ("error" in read) {
    console.error(read.error);
    return read.code;
  }
  const { src, value: raw } = read;
  const normalized = normalizeDesignDocument(raw);
  const compact = compactDocumentJson(normalized.document);

  if (opts.out) {
    if (opts.out.endsWith(".html") && src.html) {
      writeDocBack(src, normalized.document, opts.out, true);
    } else {
      fs.writeFileSync(opts.out, compact);
    }
    console.log(`wrote compact JSON to ${opts.out} (${compact.length} bytes)`);
  } else {
    console.log(compact);
  }

  const lossy = reportRepairs(
    normalized.repairs,
    src.file,
    `Fix the source and compact again; \`fish check ${src.file}\` lists the same repairs.`,
    { info: false }
  );
  return lossy > 0 ? 1 : 0;
}

export interface AssetsCommandOpts {
  json: boolean;
  source?: string;
  limit?: number;
  size?: number;
  strokeWidth?: number;
  addTo?: string;
  pick?: number;
  embed?: boolean;
  id?: string;
  all?: boolean;
  name?: string;
  to?: string;
  replace?: boolean;
  trim?: boolean;
  creditName?: string;
  creditUrl?: string;
}

export async function assetsCommand(args: string[], opts: AssetsCommandOpts): Promise<number> {
  if (args.length === 0) {
    console.error(
      'assets needs a document path, or "search <query>", or "icon <svg...>", or "import <file|url> <doc>", or "embed <doc>", or "prune <doc>" ' +
        "(e.g. `./fish assets design.fish.html` or `./fish assets search \"coffee\" --source openverse`)"
    );
    return 2;
  }

  if (args[0] === "search") {
    const query = args.slice(1).join(" ").trim();
    if (!query) {
      console.error('assets search needs a query string (e.g. `./fish assets search "minimalist chair"`)');
      return 2;
    }
    return searchAssets(query, opts);
  }

  if (args[0] === "icon") return assetsIconCommand(args.slice(1), opts);
  if (args[0] === "import") return assetsImportCommand(args.slice(1), opts);
  if (args[0] === "embed") return assetsEmbedCommand(args.slice(1), opts);
  if (args[0] === "prune") return assetsPruneCommand(args.slice(1), opts);

  return listDocumentAssets(args[0], opts);
}

const isFetchableUri = (uri: string): boolean => /^https?:\/\//i.test(uri);

function listDocumentAssets(file: string, opts: AssetsCommandOpts): number {
  const loaded = loadDocument(file);
  if (isFailure(loaded)) return reportFailure(loaded);
  const { src, doc } = loaded;

  const assets = (doc.assets ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    width: a.width,
    height: a.height,
    kind: a.uri?.startsWith("data:")
      ? "embedded-data-uri"
      : a.uri && isFetchableUri(a.uri)
        ? "remote-url"
        : "unfetchable (a local path — `assets import` is how those get in)",
    bytes: a.uri ? dataUriBytes(a.uri) : null,
    credit: a.credit
  }));
  const embeddedBytes = assets.reduce((sum, a) => sum + (a.bytes ?? 0), 0);

  if (opts.json) {
    console.log(JSON.stringify({ file: src.file, count: assets.length, embeddedBytes, assets }, null, 2));
    return 0;
  }

  console.log(`${src.file} · ${assets.length} asset(s) in doc.assets`);
  if (assets.length === 0) {
    console.log('  none — ask the user for brand/product assets or run `./fish assets search "<query>" --add-to ' + src.file + "`");
    return 0;
  }
  for (const a of assets) {
    const dim = a.width && a.height ? `${a.width}×${a.height}` : "unmeasured";
    const size = a.bytes === null ? "remote" : formatBytes(a.bytes);
    const credit = a.credit?.name ? ` · ${a.credit.name}` : "";
    console.log(`  ${a.id.padEnd(20)} ${a.name} (${dim}, ${a.kind} · ${size}${credit})`);
  }
  console.log(`  embedded total ${formatBytes(embeddedBytes)} (${fs.statSync(src.file).size} bytes on disk)`);
  return 0;
}

export function bindAssetFill(
  doc: DesignDocument,
  elementId: string,
  fill: ImagePaint,
  mode: "append" | "replace" = "append"
): DesignDocument | null {
  let found = false;
  const walk = (els: DesignElement[]): DesignElement[] =>
    els.map((el) => {
      if (el.id === elementId) {
        found = true;
        const existing = ((el as { fills?: Paint[] }).fills ?? []);
        const kept = mode === "replace" ? existing.filter((paint) => paint?.type !== "image") : existing;
        const withFill = { ...el, fills: [...kept, fill] } as DesignElement;
        return withFill;
      }
      const children = (el as { children?: DesignElement[] }).children;
      if (!children) return el;
      return { ...el, children: walk(children) } as DesignElement;
    });
  const elements = walk(getActivePage(doc).children ?? []);
  return found ? updateActivePageElements(doc, elements) : null;
}

export function imageAssetIdsOn(doc: DesignDocument, elementId: string): string[] {
  const ids: string[] = [];
  const walk = (els: DesignElement[] | undefined) => {
    for (const el of els ?? []) {
      if (el.id === elementId) {
        for (const paint of ((el as { fills?: Paint[] }).fills ?? [])) {
          if (paint?.type === "image" && typeof (paint as ImagePaint).assetId === "string") {
            ids.push((paint as ImagePaint).assetId as string);
          }
        }
      }
      walk((el as { children?: DesignElement[] }).children);
    }
  };
  walk(pageRoots(doc));
  return ids;
}

export function dropUnreferencedAssets(doc: DesignDocument, candidates: string[]): { doc: DesignDocument; dropped: string[] } {
  if (candidates.length === 0) return { doc, dropped: [] };
  const used = referencedAssetIds(doc);
  const dropped = [...new Set(candidates)].filter((id) => !used.has(id));
  if (dropped.length === 0) return { doc, dropped };
  return { doc: { ...doc, assets: (doc.assets ?? []).filter((a) => !dropped.includes(a.id)) }, dropped };
}

const REMOTE_SOURCE = /^https?:\/\//i;

export function creditFrom(name?: string, url?: string): { credit?: { name: string; url: string }; error?: string } {
  if (!name && !url) return {};
  if (!name || !url) {
    return {
      error:
        "--credit-name and --credit-url go together: a name with no page cannot be checked, a page with no author credits nobody."
    };
  }
  if (!REMOTE_SOURCE.test(url)) return { error: `--credit-url must be http(s), got "${url}"` };
  return { credit: { name, url } };
}

function sourceName(source: string): string {
  if (!REMOTE_SOURCE.test(source)) return path.basename(source).replace(/\.[^/.]+$/, "");
  try {
    const base = decodeURIComponent(path.basename(new URL(source).pathname));
    return base.replace(/\.[^/.]+$/, "") || "image";
  } catch {
    return "image";
  }
}

async function fetchRemoteBytes(url: string): Promise<{ bytes: Uint8Array; mime: string | null; sourceBytes: number }> {
  const res = await fetch(url, { redirect: "follow", headers: { "user-agent": "fish-agent-kit" } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`);
  const mime = res.headers.get("content-type");
  if (mime && !mime.toLowerCase().startsWith("image/")) {
    throw new Error(`that URL answered ${mime.split(";")[0]}, not an image — pass the image file URL, not the page that shows it`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { bytes, mime, sourceBytes: bytes.length };
}

async function assetsImportCommand(rest: string[], opts: AssetsCommandOpts): Promise<number> {
  const docFile = rest[rest.length - 1];
  const sources = rest.slice(0, -1);
  if (sources.length === 0 || !docFile) {
    console.error(
      "assets import needs a source and a document (e.g. `fish assets import ./hero.jpg design.fish.html` or `fish assets import https://…/hero.jpg design.fish.html`)"
    );
    return 2;
  }
  if (sources.length > 1 && opts.name) {
    console.error(`--name names one asset, but ${sources.length} were given — drop it and each source is named after its basename`);
    return 2;
  }
  if (sources.length > 1 && opts.to) {
    console.error(`--to fills one element, but ${sources.length} sources were given — import them first, then bind each with an apply`);
    return 2;
  }
  if (opts.replace && !opts.to) {
    console.error("--replace needs --to <elementId> — it swaps the image on an element, it does not edit assets[] on its own");
    return 2;
  }
  const attribution = creditFrom(opts.creditName, opts.creditUrl);
  if (attribution.error) {
    console.error(attribution.error);
    return 2;
  }
  if (attribution.credit && sources.length > 1) {
    console.error(
      `--credit-name / --credit-url describe one asset, but ${sources.length} sources were given — import the credited one on its own`
    );
    return 2;
  }
  for (const source of sources) {
    if (!REMOTE_SOURCE.test(source) && !fs.existsSync(source)) {
      console.error(`no such file: ${source}`);
      return 2;
    }
  }
  const loaded = loadDocument(docFile);
  if (isFailure(loaded)) return reportFailure(loaded);

  const imported: { asset: AssetRef; bytes: number; sourceBytes: number }[] = [];
  for (const source of sources) {
    const name = opts.name ?? sourceName(source);
    try {
      const read = REMOTE_SOURCE.test(source)
        ? await fetchRemoteBytes(source)
        : { bytes: new Uint8Array(fs.readFileSync(source)), mime: null, sourceBytes: fs.statSync(source).size };
      const embedded = await embedImageBytes(read.bytes, read.mime, name, { trim: opts.trim });
      imported.push({
        asset: {
          id: createId("asset"),
          name,
          uri: embedded.uri,
          width: embedded.width,
          height: embedded.height,
          ...(attribution.credit ? { credit: attribution.credit } : {})
        },
        bytes: embedded.bytes,
        sourceBytes: read.sourceBytes
      });
    } catch (err) {
      console.error(`import failed for ${source}: ${message(err)}`);
      console.error(`  nothing was written — the document still has its previous assets`);
      return 1;
    }
  }

  const [first] = imported;
  const fill = { type: "image", assetId: first.asset.id, fit: "cover" } as ImagePaint;
  const replacedAssets = opts.to && opts.replace ? imageAssetIdsOn(loaded.doc, opts.to) : [];
  const registered: DesignDocument = {
    ...loaded.doc,
    assets: [...(loaded.doc.assets ?? []), ...imported.map((entry) => entry.asset)]
  };
  const bound = opts.to ? bindAssetFill(registered, opts.to, fill, opts.replace ? "replace" : "append") : registered;
  if (!bound) {
    console.error(`no element "${opts.to}" in ${loaded.src.file} — nothing was written`);
    return 2;
  }
  const { doc: next, dropped } = dropUnreferencedAssets(bound, replacedAssets);

  const before = fs.statSync(loaded.src.file).size;
  writeDocBack(loaded.src, next);
  const after = fs.statSync(loaded.src.file).size;
  const assetBytes = imported.reduce((sum, entry) => sum + entry.bytes, 0);
  const lossy = reportRepairs(
    loaded.repairs,
    loaded.src.file,
    REPAIRED_HINT,
    { info: false }
  );

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: lossy === 0,
          file: loaded.src.file,
          assets: imported.map((entry) => entry.asset),
          ...(imported.length === 1 ? { asset: imported[0].asset } : {}),
          fill: opts.to ? fill : null,
          boundTo: opts.to ?? null,
          replaced: Boolean(opts.replace),
          droppedAssets: dropped,
          sourceBytes: imported.reduce((sum, entry) => sum + entry.sourceBytes, 0),
          assetBytes,
          before,
          after,
          ...(lossy > 0 ? { repairs: loaded.repairs } : {})
        },
        null,
        2
      )
    );
    return lossy > 0 ? 1 : 0;
  }
  console.log(
    `added ${imported.length} asset(s) to ${loaded.src.file}: ` +
      imported
        .map((entry) =>
          entry.asset.width && entry.asset.height
            ? `"${entry.asset.id}" (${entry.asset.name}, ${entry.asset.width}x${entry.asset.height})`
            : `"${entry.asset.id}" (${entry.asset.name})`
        )
        .join(", ")
  );
  console.log(`  ${formatBytes(assetBytes)} embedded · document ${formatBytes(before)} → ${formatBytes(after)}`);
  if (opts.to) console.log(`  ${opts.replace ? "replaced the image on" : "filled"} "${opts.to}" with: ${JSON.stringify(fill)}`);
  else console.log(`  use in fills: ${JSON.stringify(fill)}`);
  if (dropped.length > 0) console.log(`  dropped ${dropped.length} replaced asset(s): ${dropped.join(", ")}`);
  return lossy > 0 ? 1 : 0;
}

async function embedFirstAvailable(uris: (string | undefined)[], name: string): Promise<EmbeddedImage> {
  const tried = new Set<string>();
  let lastError: unknown = null;
  for (const uri of uris) {
    if (!uri || tried.has(uri)) continue;
    tried.add(uri);
    try {
      return await embedImageUri(uri, name);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error("no URL to fetch");
}

async function assetsEmbedCommand(rest: string[], opts: AssetsCommandOpts): Promise<number> {
  const docFile = rest[0];
  if (!docFile) {
    console.error("assets embed needs a document (e.g. `fish assets embed design.fish.html --all`)");
    return 2;
  }
  if (!opts.id && !opts.all) {
    console.error("assets embed needs --id <assetId> or --all — nothing is embedded by accident");
    return 2;
  }
  const loaded = loadDocument(docFile);
  if (isFailure(loaded)) return reportFailure(loaded);

  const assets = loaded.doc.assets ?? [];
  const selected = opts.all ? assets : assets.filter((a) => a.id === opts.id);
  if (opts.id && selected.length === 0) {
    console.error(`no asset "${opts.id}" in ${loaded.src.file}`);
    return 2;
  }
  const targets = selected.filter((a) => a.uri && !a.uri.startsWith("data:"));
  if (targets.length === 0) {
    console.log(
      selected.length === 0
        ? `${loaded.src.file} has no assets`
        : `all ${selected.length} selected asset(s) are already embedded — nothing to do`
    );
    return 0;
  }

  const next = [...assets];
  const outcomes: { id: string; ok: boolean; detail: string }[] = [];
  for (const asset of targets) {
    const at = next.findIndex((a) => a.id === asset.id);
    if (!asset.uri || !isFetchableUri(asset.uri)) {
      outcomes.push({
        id: asset.id,
        ok: false,
        detail: `"${asset.uri}" is not a URL — embed fetches over http(s); a file on this machine goes through "assets import <file> <doc>"`
      });
      continue;
    }
    try {
      const embedded = await embedFirstAvailable([asset.uri], asset.name);
      next[at] = { ...asset, uri: embedded.uri, width: embedded.width, height: embedded.height };
      outcomes.push({
        id: asset.id,
        ok: true,
        detail: `${embedded.mime} ${embedded.width}×${embedded.height} · ${formatBytes(embedded.bytes)}`
      });
    } catch (err) {
      outcomes.push({ id: asset.id, ok: false, detail: message(err) });
    }
  }

  const changed = outcomes.some((o) => o.ok);
  const before = fs.statSync(loaded.src.file).size;
  if (changed) writeDocBack(loaded.src, { ...loaded.doc, assets: next });
  const after = fs.statSync(loaded.src.file).size;
  const failed = outcomes.filter((o) => !o.ok);
  const lossy = changed
    ? reportRepairs(loaded.repairs, loaded.src.file, REPAIRED_HINT, { info: false })
    : 0;
  const ok = failed.length === 0 && lossy === 0;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok,
          file: loaded.src.file,
          outcomes,
          before,
          after,
          ...(lossy > 0 ? { repairs: loaded.repairs } : {})
        },
        null,
        2
      )
    );
    return ok ? 0 : 1;
  }

  console.log(`${loaded.src.file} · ${targets.length} remote asset(s)`);
  for (const o of outcomes) console.log(`  ${o.ok ? "ok  " : "FAIL"} ${o.id} — ${o.detail}`);
  if (changed) console.log(`  document ${formatBytes(before)} → ${formatBytes(after)}`);
  if (failed.length > 0) console.log(`  ${failed.length} asset(s) left as remote URLs`);
  return ok ? 0 : 1;
}

function assetsPruneCommand(rest: string[], opts: AssetsCommandOpts): number {
  const docFile = rest[0];
  if (!docFile) {
    console.error("assets prune needs a document (e.g. `fish assets prune design.fish.html`)");
    return 2;
  }
  const loaded = loadDocument(docFile);
  if (isFailure(loaded)) return reportFailure(loaded);
  const assets = loaded.doc.assets ?? [];
  const before = fs.statSync(loaded.src.file).size;
  const { doc: next, dropped } = dropUnreferencedAssets(loaded.doc, assets.map((a) => a.id));

  if (dropped.length === 0) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, file: loaded.src.file, pruned: [], bytes: 0, before, after: before }, null, 2));
    } else {
      console.log(`${loaded.src.file} · ${assets.length} asset(s), every one referenced — nothing to prune`);
    }
    return 0;
  }

  const bytes = assets
    .filter((a) => dropped.includes(a.id))
    .reduce((sum, a) => sum + (a.uri ? (dataUriBytes(a.uri) ?? 0) : 0), 0);
  writeDocBack(loaded.src, next);
  const after = fs.statSync(loaded.src.file).size;
  const lossy = reportRepairs(
    loaded.repairs,
    loaded.src.file,
    REPAIRED_HINT,
    { info: false }
  );

  if (opts.json) {
    console.log(
      JSON.stringify(
        { ok: lossy === 0, file: loaded.src.file, pruned: dropped, bytes, before, after, ...(lossy > 0 ? { repairs: loaded.repairs } : {}) },
        null,
        2
      )
    );
    return lossy > 0 ? 1 : 0;
  }
  console.log(`${loaded.src.file} · pruned ${dropped.length} unreferenced asset(s): ${dropped.join(", ")}`);
  console.log(`  ${formatBytes(bytes)} of embedded bytes freed · ${assets.length} → ${next.assets?.length ?? 0} asset(s)`);
  return lossy > 0 ? 1 : 0;
}

declare const __FISH_LUCIDE_NAMES__: string | undefined;
const LUCIDE_DEFAULT_CREDIT = { name: "Lucide Icons · ISC", url: "https://lucide.dev/icons/" };

function lucideFallbackNames(): string[] | undefined {
  if (typeof __FISH_LUCIDE_NAMES__ === "string" && __FISH_LUCIDE_NAMES__.length > 0) {
    return __FISH_LUCIDE_NAMES__.split(",");
  }
  const iconsDir = path.join(process.cwd(), "node_modules/lucide-react/dist/esm/icons");
  try {
    if (fs.existsSync(iconsDir)) {
      return fs
        .readdirSync(iconsDir)
        .filter((f) => f.endsWith(".mjs"))
        .map((f) => f.slice(0, -4))
        .sort();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function installDiskIconifyCache(): void {
  const dir =
    process.env.FISH_ICONIFY_CACHE_DIR ||
    path.join(os.homedir() || os.tmpdir(), ".cache", "fish", "iconify");
  const fileFor = (key: string) => path.join(dir, `${key.replace(/[^a-zA-Z0-9._-]+/g, "_")}.json`);
  setIconifyStorage({
    getItem(key) {
      try {
        return fs.readFileSync(fileFor(key), "utf-8");
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(fileFor(key), value);
      } catch {
        try {
          const fallbackDir = path.join(os.tmpdir(), "fish-iconify-cache");
          fs.mkdirSync(fallbackDir, { recursive: true });
          fs.writeFileSync(path.join(fallbackDir, path.basename(fileFor(key))), value);
        } catch {}
      }
    }
  });
}

function resizeIconPathElement(
  element: PathElement,
  size: number | undefined,
  strokeWidthOverride: number | undefined
): PathElement {
  const validSize = size !== undefined && Number.isFinite(size) && size > 0 ? Math.round(size * 100) / 100 : undefined;
  const validSw =
    strokeWidthOverride !== undefined && Number.isFinite(strokeWidthOverride) && strokeWidthOverride > 0
      ? Math.round(strokeWidthOverride * 100) / 100
      : undefined;
  if (!validSize && !validSw) return element;

  const baseW = Number(element.width) || 24;
  const baseH = Number(element.height) || 24;
  const targetW = validSize ?? baseW;
  const targetH = validSize ? Math.round(((validSize * baseH) / baseW) * 100) / 100 : baseH;
  const ratio = baseW > 0 ? targetW / baseW : 1;
  const rawD = element.d ?? "";
  const scaledD = validSize ? scaleSvgPathData(rawD, { x: 0, y: 0, width: baseW, height: baseH }, targetW, targetH) : rawD;
  const strokes = element.strokes?.map((s) => ({
    ...s,
    width: validSw ?? Math.round((s.width ?? 2) * ratio * 100) / 100
  }));
  return {
    ...element,
    width: targetW,
    height: targetH,
    d: scaledD ?? rawD,
    ...(strokes ? { strokes } : {})
  };
}

async function assetsIconCommand(files: string[], opts: AssetsCommandOpts): Promise<number> {
  if (files.length === 0 && opts.source && opts.name) {
    return searchAssets(opts.name, { ...opts, limit: opts.limit ?? 1 });
  }
  if (files.length === 0) {
    console.error("assets icon needs one or more .svg files (e.g. `./fish assets icon ./chevron.svg --size 16`)");
    return 2;
  }
  const items: Array<{ file: string; name: string; element: DesignElement }> = [];
  for (const file of files) {
    if (!fs.existsSync(file)) {
      console.error(`cannot read SVG file: ${file}`);
      return 1;
    }
    const raw = fs.readFileSync(file, "utf8");
    const parsed = parseSvgIconDocument(raw, { size: opts.size, strokeWidth: opts.strokeWidth });
    if (!parsed) {
      console.error(
        `could not flatten "${file}" into one path element (gradients, mixed fill/stroke, or unsupported SVG tags)`
      );
      return 1;
    }
    const name = opts.name && files.length === 1 ? opts.name : path.basename(file, path.extname(file));
    const element = {
      id: createId("path"),
      type: "path" as const,
      name,
      x: 0,
      y: 0,
      width: parsed.width,
      height: parsed.height,
      d: parsed.d,
      ...(parsed.mode === "fill"
        ? { fills: [{ type: "solid" as const, color: "#000000" }] }
        : {
            strokes: [
              {
                color: "#000000",
                width: parsed.strokeWidth ?? 2,
                cap: parsed.cap ?? "round",
                join: parsed.join ?? "round"
              }
            ]
          }),
      ...(parsed.fillRule && parsed.fillRule !== "nonzero" ? { fillRule: parsed.fillRule } : {})
    } satisfies DesignElement;
    items.push({ file, name, element });
  }
  if (opts.json) {
    console.log(JSON.stringify({ count: items.length, results: items }, null, 2));
    return 0;
  }
  for (const item of items) {
    const el = item.element as { width: number; height: number };
    console.log(`${item.file} (${item.name}) — ${el.width}×${el.height} path:`);
    console.log(`  ${JSON.stringify(item.element)}`);
  }
  return 0;
}

async function searchAssets(query: string, opts: AssetsCommandOpts): Promise<number> {
  const source = (opts.source ?? "openverse").toLowerCase();
  const limit = opts.limit && Number.isFinite(opts.limit) && opts.limit > 0 ? Math.min(20, Math.floor(opts.limit)) : 5;

  if (source === "lucide" || source === "ri" || source === "remix") {
    installDiskIconifyCache();
    const isLucide = source === "lucide";
    const provider = isLucide ? lucideProvider : remixProvider;
    let results;
    try {
      results = await searchIconifySet(provider.id, query, limit, 0, {
        strict: true,
        ...(isLucide ? { fallbackNames: lucideFallbackNames(), defaultCredit: LUCIDE_DEFAULT_CREDIT } : {})
      });
    } catch (err) {
      const detail = message(err);
      if (opts.json) {
        console.log(JSON.stringify({ ok: false, source: provider.id, query, error: detail }, null, 2));
      } else {
        console.error(`${source} search failed: ${detail}`);
      }
      return 1;
    }
    const elements = results.map((r) => {
      const inserted = provider.insert(r, { x: 0, y: 0 });
      return Promise.resolve(inserted).then((res) => ({
        id: r.id,
        name: r.name,
        element: resizeIconPathElement(res.element as PathElement, opts.size, opts.strokeWidth),
        credit: r.credit
      }));
    });
    const resolved = await Promise.all(elements);
    if (opts.json) {
      console.log(JSON.stringify({ source: provider.id, query, count: resolved.length, results: resolved }, null, 2));
      return 0;
    }
    console.log(`${provider.name} · ${resolved.length} match(es) for "${query}"`);
    for (const [idx, item] of resolved.entries()) {
      const box = item.element as { width: number; height: number };
      console.log(`  [${idx}] ${item.id} (${item.name}) — ${box.width}×${box.height} path:`);
      console.log(`      ${JSON.stringify(item.element)}`);
    }
    return 0;
  }

  if (source !== "openverse" && source !== "wikimedia" && source !== "pixabay") {
    console.error(`unknown asset source "${source}" (supported: openverse, wikimedia, pixabay, lucide, ri)`);
    return 2;
  }

  let results;
  try {
    if (source === "wikimedia") {
      results = await searchWikimedia(query, limit);
    } else if (source === "pixabay") {
      const apiKey = readConfiguredPixabayKey();
      if (!apiKey) {
        console.error("pixabay search needs PIXABAY_API_KEY in the environment");
        return 2;
      }
      results = await searchPixabay(apiKey, query, limit);
    } else {
      results = await openverseProvider.search(query, limit);
    }
  } catch (err) {
    console.error(`${source} search failed: ${message(err)}`);
    return 1;
  }

  const sourceLabel = source === "wikimedia" ? "Wikimedia" : source === "pixabay" ? "Pixabay" : "Openverse";
  if (results.length === 0) {
    if (opts.json) console.log(JSON.stringify({ source, query, count: 0, results: [] }, null, 2));
    else console.log(`${sourceLabel} · 0 matches for "${query}"`);
    return 0;
  }

  if (opts.addTo) {
    const loaded = loadDocument(opts.addTo);
    if (isFailure(loaded)) return reportFailure(loaded);

    const pickIdx = opts.pick && Number.isFinite(opts.pick) && opts.pick >= 0 ? Math.min(results.length - 1, Math.floor(opts.pick)) : 0;
    const chosen = results[pickIdx];

    let asset: AssetRef;
    if (opts.embed) {
      let embedded: EmbeddedImage;
      try {
        embedded = await embedFirstAvailable([chosen.src, chosen.preview], chosen.name);
      } catch (err) {
        console.error(`could not embed "${chosen.name}": ${message(err)}`);
        console.error("  nothing was written — the document still has its previous assets");
        return 1;
      }
      asset = {
        id: createId("asset"),
        name: chosen.name,
        uri: embedded.uri,
        width: embedded.width,
        height: embedded.height,
        ...(chosen.credit ? { credit: { name: chosen.credit.name, url: chosen.credit.url } } : {})
      };
      if (!opts.json) {
        console.log(
          `  embedded ${embedded.mime} ${embedded.width}×${embedded.height} · ${formatBytes(embedded.bytes)}`
        );
      }
    } else {
      asset = {
        id: createId("asset"),
        name: chosen.name,
        uri: chosen.src || chosen.preview || "",
        ...(chosen.width ? { width: chosen.width } : {}),
        ...(chosen.height ? { height: chosen.height } : {}),
        ...(chosen.credit ? { credit: { name: chosen.credit.name, url: chosen.credit.url } } : {})
      };
    }

    const fill = { type: "image", assetId: asset.id, fit: "cover" } as ImagePaint;
    const replacedAssets = opts.to && opts.replace ? imageAssetIdsOn(loaded.doc, opts.to) : [];
    const registered: DesignDocument = { ...loaded.doc, assets: [...(loaded.doc.assets ?? []), asset] };
    const bound = opts.to ? bindAssetFill(registered, opts.to, fill, opts.replace ? "replace" : "append") : registered;
    if (!bound) {
      console.error(`no element "${opts.to}" in ${loaded.src.file} — nothing was written`);
      return 2;
    }
    const { doc: next, dropped } = dropUnreferencedAssets(bound, replacedAssets);

    const before = fs.statSync(loaded.src.file).size;
    writeDocBack(loaded.src, next);
    const after = fs.statSync(loaded.src.file).size;
    const lossy = reportRepairs(
      loaded.repairs,
      loaded.src.file,
      REPAIRED_HINT,
      { info: false }
    );
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            ok: lossy === 0,
            file: loaded.src.file,
            asset,
            fill,
            boundTo: opts.to ?? null,
            replaced: Boolean(opts.replace),
            droppedAssets: dropped,
            before,
            after,
            ...(lossy > 0 ? { repairs: loaded.repairs } : {})
          },
          null,
          2
        )
      );
    } else {
      console.log(`added asset "${asset.id}" (${asset.name}) to ${loaded.src.file}`);
      console.log(`  document ${formatBytes(before)} → ${formatBytes(after)}`);
      console.log(opts.to ? `  ${opts.replace ? "replaced the image on" : "filled"} "${opts.to}" with: ${JSON.stringify(fill)}` : `  use in fills: ${JSON.stringify(fill)}`);
      if (dropped.length > 0) console.log(`  dropped ${dropped.length} replaced asset(s): ${dropped.join(", ")}`);
    }
    return lossy > 0 ? 1 : 0;
  }

  if (opts.json) {
    console.log(JSON.stringify({ source, query, count: results.length, results }, null, 2));
    return 0;
  }

  console.log(`${sourceLabel} · ${results.length} match(es) for "${query}"`);
  for (const [idx, r] of results.entries()) {
    const dim = r.width && r.height ? `${r.width}×${r.height}` : "unmeasured";
    const by = r.credit?.name ? ` · Photo by ${r.credit.name}` : "";
    console.log(`  [${idx}] ${r.name} (${dim}${by})`);
    console.log(`      uri: ${r.src || r.preview}`);
  }
  console.log(
    `\n  Tip: add directly to a document with \`./fish assets search "${query}" --add-to <doc.fish.html> [--pick 0]\`\n` +
      "       add `--embed` to write the bytes into the document instead of a link, so it opens offline"
  );
  return 0;
}

const IMAGE_PATH_EXT_RE = /\.(?:png|jpe?g|webp|avif|gif|svg|bmp|ico)$/i;

function isLocalImagePath(raw: unknown, knownAssetIds: ReadonlySet<string>): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || isFetchableUri(trimmed) || trimmed.startsWith("data:") || knownAssetIds.has(trimmed)) return false;
  return trimmed.startsWith("./") || trimmed.startsWith("../") || trimmed.startsWith("/") || trimmed.includes("/") || trimmed.includes("\\") || IMAGE_PATH_EXT_RE.test(trimmed);
}

export async function embedLocalDocumentAssets(
  doc: unknown,
  baseDir: string
): Promise<{ count: number; error?: string }> {
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) return { count: 0 };
  const docRec = doc as Record<string, unknown>;
  const assets: unknown[] = Array.isArray(docRec.assets) ? docRec.assets : [];

  let count = 0;
  const knownIds = new Set<string>();
  const embeddedByPath = new Map<string, string>();

  for (const item of assets) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id === "string" && rec.id.trim()) knownIds.add(rec.id.trim());
    const rawFile =
      typeof rec.file === "string" && rec.file.trim()
        ? rec.file.trim()
        : typeof rec.path === "string" && rec.path.trim()
          ? rec.path.trim()
          : typeof rec.src === "string" && rec.src.trim() && !isFetchableUri(rec.src.trim()) && !rec.src.trim().startsWith("data:")
            ? rec.src.trim()
            : typeof rec.uri === "string" && rec.uri.trim() && !isFetchableUri(rec.uri.trim()) && !rec.uri.trim().startsWith("data:")
              ? rec.uri.trim()
              : null;

    if (!rawFile) continue;

    const resolved = path.isAbsolute(rawFile) ? rawFile : path.resolve(baseDir, rawFile);
    if (!fs.existsSync(resolved)) {
      return {
        count,
        error: `asset "${String(rec.id ?? "unknown")}": local file not found: ${rawFile} (resolved to ${resolved})`
      };
    }

    const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : path.basename(resolved).replace(/\.[^/.]+$/, "");
    try {
      const trim = rec.trim === true;
      const bytes = new Uint8Array(fs.readFileSync(resolved));
      const embedded = await embedImageBytes(bytes, null, name, { trim });
      rec.uri = embedded.uri;
      if ((trim || rec.width === undefined) && embedded.width > 0) rec.width = embedded.width;
      if ((trim || rec.height === undefined) && embedded.height > 0) rec.height = embedded.height;
      if (rec.name === undefined) rec.name = name;
      delete rec.file;
      delete rec.path;
      delete rec.src;
      delete rec.trim;
      if (typeof rec.id === "string" && rec.id.trim()) embeddedByPath.set(resolved, rec.id.trim());
      count++;
    } catch (err) {
      return {
        count,
        error: `asset "${String(rec.id ?? "unknown")}": failed to embed ${rawFile} — ${err instanceof Error ? err.message : err}`
      };
    }
  }

  const embedFillList = async (fills: unknown): Promise<string | null> => {
    if (!Array.isArray(fills)) return null;
    for (const entry of fills) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
      const fill = entry as Record<string, unknown>;
      const type = typeof fill.type === "string" ? fill.type.toLowerCase() : "";
      if (type !== "image" && type !== "img" && type !== "picture") continue;
      const rawLocal = isLocalImagePath(fill.src, knownIds)
        ? fill.src.trim()
        : isLocalImagePath(fill.assetId, knownIds)
          ? fill.assetId.trim()
          : isLocalImagePath(fill.file, knownIds)
            ? fill.file.trim()
            : null;
      if (!rawLocal) continue;

      const resolved = path.isAbsolute(rawLocal) ? rawLocal : path.resolve(baseDir, rawLocal);
      const existingId = embeddedByPath.get(resolved);
      if (existingId) {
        fill.assetId = existingId;
        delete fill.src;
        delete fill.file;
        continue;
      }
      if (!fs.existsSync(resolved)) {
        return `image fill local file not found: ${rawLocal} (resolved to ${resolved})`;
      }
      const name = path.basename(resolved).replace(/\.[^/.]+$/, "");
      try {
        const bytes = new Uint8Array(fs.readFileSync(resolved));
        const embedded = await embedImageBytes(bytes, null, name);
        const id = createId("asset");
        if (!Array.isArray(docRec.assets)) docRec.assets = assets;
        assets.push({ id, name, uri: embedded.uri, width: embedded.width, height: embedded.height });
        knownIds.add(id);
        embeddedByPath.set(resolved, id);
        fill.assetId = id;
        delete fill.src;
        delete fill.file;
        count++;
      } catch (err) {
        return `image fill failed to embed ${rawLocal} — ${err instanceof Error ? err.message : err}`;
      }
    }
    return null;
  };

  const walkElements = async (nodes: unknown): Promise<string | null> => {
    if (!Array.isArray(nodes)) return null;
    for (const node of nodes) {
      if (typeof node !== "object" || node === null || Array.isArray(node)) continue;
      const el = node as Record<string, unknown>;
      const err = await embedFillList(el.fills);
      if (err) return err;
      const childErr = await walkElements(el.children);
      if (childErr) return childErr;
    }
    return null;
  };

  if (Array.isArray(docRec.pages)) {
    for (const page of docRec.pages) {
      if (typeof page !== "object" || page === null || Array.isArray(page)) continue;
      const err = await walkElements((page as Record<string, unknown>).children);
      if (err) return { count, error: err };
    }
  }

  return { count };
}

