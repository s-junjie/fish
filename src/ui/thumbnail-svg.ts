import { render, h } from "preact";
import type { DesignDocument, DesignElement, ComponentElement, InstanceElement } from "../core/dsl/types";
import { flattenElements } from "../core/geometry/tree-ops";
import { findMasterComponent } from "../core/interactions/component-inventory";
import { buildReferenceRegistry } from "./canvas/reference-registry";
import { renderNodeList } from "./canvas/SvgNodeRenderer";
import { CanvasDefs } from "./canvas/CanvasDefs";
import { thumbnailContext } from "./assets/asset-cards";
import { findThumbnailTargetFrame } from "../core/thumbnail-target";
import { convertForeignObjectsToSvg } from "../core/export-text";
import { proxyInlineUri, restoreSourceUris, sourceUriFor, withStoredUris } from "../core/assets/render-uri";
import { materializeAssetRefs } from "../core/assets/asset-source";
import { DEFAULT_CANVAS_BACKGROUND } from "../core/dsl/defaults";

export interface ThumbnailArt {
  svg: string;
  width: number;
  height: number;
  background: string;
}

interface ThumbnailRender {
  container: HTMLDivElement;
  svg: SVGSVGElement;
  width: number;
  height: number;
  background: string;
}

const THUMBNAIL_PROXY_EDGE = 2048;

export function thumbnailBackground(doc: DesignDocument): string {
  return typeof doc.canvas?.background === "object" && doc.canvas.background.type === "solid"
    ? doc.canvas.background.color
    : DEFAULT_CANVAS_BACKGROUND;
}

export function buildThumbnailSvg(doc: DesignDocument): ThumbnailArt | null {
  const art = renderThumbnail(doc);
  if (!art) return null;
  try {
    restoreSourceUris(art.svg);
  } catch (err) {
    console.warn("FISH: failed to restore source URIs for thumbnail:", err);
  }
  return finishThumbnail(art);
}

export async function buildThumbnailArt(doc: DesignDocument): Promise<ThumbnailArt | null> {
  const art = renderThumbnail(await withCoverAssetBytes(doc));
  if (!art) return null;
  try {
    await inlineProxies(art.svg);
  } catch (err) {
    console.warn("FISH: failed to inline proxy images for thumbnail:", err);
  }
  return finishThumbnail(art);
}

async function withCoverAssetBytes(doc: DesignDocument): Promise<DesignDocument> {
  const frame = findThumbnailTargetFrame(doc);
  if (!frame) return doc;
  const ids = new Set<string>();
  for (const el of flattenElements([frame])) {
    const assetId = (el as { fill?: { assetId?: string } }).fill?.assetId;
    if (assetId) ids.add(assetId);
    for (const fill of (el as { fills?: { assetId?: string }[] }).fills ?? []) {
      if (fill?.assetId) ids.add(fill.assetId);
    }
    const poster = (el as { posterAssetId?: string }).posterAssetId;
    if (poster) ids.add(poster);
  }
  if (ids.size === 0 || !doc.assets?.length) return doc;
  const wanted = doc.assets.filter((ref) => ids.has(ref.id));
  const real = await materializeAssetRefs(wanted);
  if (!real || real === wanted) return doc;
  const byId = new Map(real.map((ref) => [ref.id, ref]));
  return { ...doc, assets: doc.assets.map((ref) => byId.get(ref.id) ?? ref) };
}

async function inlineProxies(root: ParentNode): Promise<void> {
  const nodes = root.querySelectorAll("image, feImage");
  const resolved = new Map<string, Promise<string | null>>();
  const jobs: Promise<void>[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i];
    const attr = el.getAttribute("href") !== null ? "href" : "xlink:href";
    const value = el.getAttribute(attr);
    if (!value) continue;
    const isHandle = value.startsWith("blob:");
    if (!isHandle && !value.startsWith("data:")) continue;
    const source = isHandle ? sourceUriFor(value) : value;
    let pending = resolved.get(source);
    if (!pending) {
      pending = source.startsWith("data:")
        ? proxyInlineUri(source, THUMBNAIL_PROXY_EDGE)
        : Promise.resolve(null);
      resolved.set(source, pending);
    }
    jobs.push(pending.then((uri) => el.setAttribute(attr, uri ?? source)));
  }
  await Promise.all(jobs);
}

function finishThumbnail(art: ThumbnailRender): ThumbnailArt | null {
  try {
    const markup = art.container.innerHTML;
    if (!markup || !markup.includes("<svg")) return null;
    return { svg: markup, width: art.width, height: art.height, background: art.background };
  } finally {
    render(null, art.container);
  }
}

function renderThumbnail(doc: DesignDocument): ThumbnailRender | null {
  if (typeof document === "undefined") return null;
  const targetFrame = findThumbnailTargetFrame(doc);
  if (!targetFrame) return null;

  const bw = Math.max(1, targetFrame.width || 1);
  const bh = Math.max(1, targetFrame.height || 1);
  const x = targetFrame.x || 0;
  const y = targetFrame.y || 0;

  const own = flattenElements([targetFrame]);
  const ids = new Set(own.map((e) => e.id));
  const masters: ComponentElement[] = [];
  let frontier: DesignElement[] = own;
  for (let depth = 0; depth < 4 && frontier.length > 0; depth++) {
    const next: DesignElement[] = [];
    for (const e of frontier) {
      if (e.type !== "instance") continue;
      const cid = (e as InstanceElement).componentId;
      if (!cid || ids.has(cid)) continue;
      const master = findMasterComponent(doc, cid);
      if (!master) continue;
      ids.add(cid);
      masters.push(master);
      next.push(master);
    }
    frontier = next;
  }
  const defElements = masters.length > 0 ? [...own, ...flattenElements(masters)] : own;

  const docRef = { current: doc };
  const ctx = thumbnailContext(docRef);
  ctx.registry = buildReferenceRegistry(doc);

  const container = document.createElement("div");
  try {
    withStoredUris(() =>
      render(
        h(
          "svg",
          {
            xmlns: "http://www.w3.org/2000/svg",
            viewBox: `0 0 ${bw} ${bh}`,
            style: "width:100%;height:100%;max-width:100vw;max-height:100vh;display:block",
            preserveAspectRatio: "xMidYMid meet"
          },
          h(CanvasDefs, {
            allElements: defElements,
            viewportBox: null,
            selectedIds: new Set<string>(),
            assets: doc.assets
          }),
          h("g", { transform: `translate(${-x}, ${-y})` }, renderNodeList([targetFrame], ctx, true))
        ),
        container
      )
    );
  } catch (err) {
    render(null, container);
    throw err;
  }

  const svg = container.querySelector("svg") as SVGSVGElement | null;
  if (!svg) {
    render(null, container);
    return null;
  }
  try {
    convertForeignObjectsToSvg(svg, doc);
  } catch (err) {
    console.warn("FISH: preview text could not be converted to SVG text:", err);
  }
  return { container, svg, width: bw, height: bh, background: thumbnailBackground(doc) };
}
