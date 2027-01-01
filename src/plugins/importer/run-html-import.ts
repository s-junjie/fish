import type { AssetRef, DesignDocument, DesignElement } from "../../core/dsl/types";
import type { PluginHandoffPlacement, PluginHostContext } from "../../core/plugins/plugin-contract";
import {
  collectDescendantIds,
  findElementById,
  getActivePage,
  isContainer,
  layoutOf,
  mapElements,
  relayoutDocumentTree,
  updateActivePageElements
} from "../_host";
import { refuseClipboardText, refuseFile } from "../_shared/import-common/import-limits";
import { withImportedDesignSystem } from "../_shared/import-common/imported-tokens";
import {
  attachMissingAssets,
  indexFolder,
  matchAsset,
  readFolderImage,
  type FolderFile,
  type ResolvedAsset
} from "../_shared/html-import/html-asset-folder";
import { parseHtmlClip } from "../_shared/html-import/html-clip";
import { importHtmlDocument } from "../_shared/html-import/html-import";
import type { ImportResult } from "../_shared/html-import/html-types";
import { getStrings } from "./i18n";
import type { PendingMissingAssets } from "./MissingAssetsBar";
import type { ImportSummary } from "./run-figma-import";

export type HtmlStage = "mount" | "assets" | "measure" | "build";

export interface HtmlImportOutcome {
  summary: ImportSummary;
  pendingAssets: PendingMissingAssets | null;
}

function documentIds(doc: DesignDocument): string[] {
  return doc.pages.flatMap((page) => page.children.flatMap((el) => [el.id, ...collectDescendantIds(el)]));
}

function mergeImportedAssets(
  existingAssets: readonly AssetRef[],
  importedAssets: readonly AssetRef[],
  elements: DesignElement[]
): { elements: DesignElement[]; newAssets: AssetRef[] } {
  if (importedAssets.length === 0) return { elements, newAssets: [] };
  const byUri = new Map<string, string>();
  for (const a of existingAssets) {
    if (a.uri && !byUri.has(a.uri)) byUri.set(a.uri, a.id);
  }
  const remap = new Map<string, string>();
  const newAssets: AssetRef[] = [];
  for (const asset of importedAssets) {
    const matchId = asset.uri ? byUri.get(asset.uri) : undefined;
    if (matchId) {
      remap.set(asset.id, matchId);
    } else {
      newAssets.push(asset);
      if (asset.uri) byUri.set(asset.uri, asset.id);
    }
  }
  if (remap.size === 0) return { elements, newAssets };
  const patchPaint = (p: unknown): unknown => {
    if (typeof p === "object" && p !== null && "assetId" in p) {
      const id = (p as { assetId?: unknown }).assetId;
      if (typeof id === "string" && remap.has(id)) return { ...p, assetId: remap.get(id)! };
    }
    return p;
  };
  const walk = (list: DesignElement[]): DesignElement[] =>
    list.map((el) => {
      let next: DesignElement = el;
      const loose = next as unknown as Record<string, unknown>;
      if (typeof loose.assetId === "string" && remap.has(loose.assetId)) {
        next = { ...next, assetId: remap.get(loose.assetId)! } as DesignElement;
      }
      if (Array.isArray(loose.fills)) {
        const fills = loose.fills.map(patchPaint);
        if (fills.some((f, i) => f !== (loose.fills as unknown[])[i])) {
          next = { ...next, fills } as DesignElement;
        }
      }
      if (Array.isArray(loose.strokes)) {
        const strokes = loose.strokes.map((row) => {
          if (typeof row !== "object" || row === null || !("paint" in row)) return row;
          const paint = patchPaint((row as { paint: unknown }).paint);
          return paint === (row as { paint: unknown }).paint ? row : { ...row, paint };
        });
        if (strokes.some((s, i) => s !== (loose.strokes as unknown[])[i])) {
          next = { ...next, strokes } as DesignElement;
        }
      }
      if (isContainer(next) && next.children) {
        next = { ...next, children: walk(next.children) } as DesignElement;
      }
      return next;
    });
  return { elements: walk(elements), newAssets };
}

function buildSummary(
  context: PluginHostContext,
  name: string,
  result: ImportResult
): { summary: ImportSummary; pendingAssets: PendingMissingAssets | null } {
  const s = getStrings(context.locale);
  const { elementCount, downgraded, unmapped, styleBindings, tokensCreated } = result.report;
  const message =
    downgraded.length > 0
      ? s.htmlDonePartial(elementCount, name, downgraded.length)
      : s.htmlDone(elementCount, name);
  const notes = [
    tokensCreated > 0 ? s.htmlTokenNote(tokensCreated) : "",
    styleBindings > 0 ? s.htmlBoundNote(styleBindings) : "",
    unmapped.length > 0 ? s.htmlUnmappedNote(unmapped.length) : ""
  ].filter(Boolean);
  const fullMessage = notes.length > 0 ? `${message} · ${notes.join(" · ")}` : message;

  if (unmapped.length > 0) {
    console.groupCollapsed(`HTML import: ${unmapped.length} unmapped propert${unmapped.length === 1 ? "y" : "ies"}`);
    for (const gap of unmapped) console.info(`${gap.path} — ${gap.property}: ${gap.value}`);
    console.groupEnd();
  }

  const pendingAssets =
    result.missing.length > 0 ? { name, elements: elementCount, missing: result.missing } : null;

  return {
    summary: {
      source: "HTML",
      message: fullMessage,
      elements: elementCount,
      tokens: tokensCreated,
      styles: 0,
      downgraded: downgraded.length
    },
    pendingAssets
  };
}

export async function runHtmlFileImport(
  context: PluginHostContext,
  file: File,
  options: {
    signal: AbortSignal;
    placement?: PluginHandoffPlacement;
    onProgress?: (stage: HtmlStage, percent: number) => void;
  }
): Promise<HtmlImportOutcome> {
  const s = getStrings(context.locale);
  const oversize = refuseFile(file.size);
  if (oversize) throw new Error(s.refusalMessage(oversize));

  const text = await file.text();
  if (options.signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (!text.trim()) throw new Error(s.htmlEmptyFile);

  const name = (file.name || "").replace(/\.[^/.]+$/, "").trim() || s.htmlUntitled;
  options.onProgress?.("mount", 15);

  const result = await importHtmlDocument(text, {
    rootName: name,
    viewportWidth: options.placement?.layoutWidth
      ? Math.max(24, Math.round(options.placement.layoutWidth))
      : Math.max(320, window.innerWidth),
    viewportHeight: options.placement?.layoutHeight
      ? Math.max(24, Math.round(options.placement.layoutHeight))
      : Math.max(320, window.innerHeight),
    skipTokens: options.placement?.skipTokens,
    styles: context.docRef.current.styles ?? [],
    tokens: context.docRef.current.tokens ?? [],
    takenIds: documentIds(context.docRef.current),
    signal: options.signal,
    onProgress: (stage, percent) => {
      if (!options.signal.aborted) options.onProgress?.(stage, percent ?? 15);
    }
  });

  if (options.signal.aborted) throw new DOMException("Aborted", "AbortError");

  const current = context.docRef.current;
  const activePage = getActivePage(current);
  const root = result.elements[0];
  let placedElements = result.elements;
  if (root && options.placement) {
    const target =
      options.placement.x !== undefined && options.placement.y !== undefined
        ? { x: options.placement.x, y: options.placement.y }
        : options.placement.positionSize
          ? context.dropTopLeft({ width: root.width, height: root.height })
          : undefined;
    if (target) {
      const dx = target.x - root.x;
      const dy = target.y - root.y;
      placedElements = result.elements.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy }));
    }
  }

  const mergedAssets = mergeImportedAssets(current.assets ?? [], result.assets, placedElements);
  context.commitSnapshot({
    ...updateActivePageElements(current, [...activePage.children, ...mergedAssets.elements]),
    ...withImportedDesignSystem(current, result.tokens),
    ...(mergedAssets.newAssets.length > 0 ? { assets: [...(current.assets || []), ...mergedAssets.newAssets] } : {})
  });
  context.select(new Set(mergedAssets.elements.map((el) => el.id)));
  if (options.placement?.focus !== false) context.focusElements(mergedAssets.elements);

  return buildSummary(context, name, result);
}

export async function runHtmlClipImport(
  context: PluginHostContext,
  payloadText: string,
  options: {
    signal: AbortSignal;
    placement?: PluginHandoffPlacement;
    onProgress?: (stage: HtmlStage, percent: number) => void;
  }
): Promise<HtmlImportOutcome> {
  const s = getStrings(context.locale);
  const oversize = refuseClipboardText(payloadText);
  if (oversize) throw new Error(s.refusalMessage(oversize));

  const { html, title, mode } = parseHtmlClip(payloadText);
  if (options.signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (!html.trim()) throw new Error(s.htmlEmptyFile);

  options.onProgress?.("mount", 15);

  const result = await importHtmlDocument(html, {
    rootName: title,
    viewportWidth: Math.max(320, window.innerWidth),
    viewportHeight: Math.max(320, window.innerHeight),
    styles: context.docRef.current.styles ?? [],
    tokens: context.docRef.current.tokens ?? [],
    takenIds: documentIds(context.docRef.current),
    signal: options.signal,
    onProgress: (stage, percent) => {
      if (!options.signal.aborted) options.onProgress?.(stage, percent ?? 15);
    }
  });

  if (options.signal.aborted) throw new DOMException("Aborted", "AbortError");

  const current = context.docRef.current;
  const activePage = getActivePage(current);
  const root = result.elements[0];
  let placedElements = result.elements;
  if (root) {
    const vp = options.placement?.viewport;
    const target = vp
      ? {
          x: Math.round(vp.x + Math.max(0, (vp.width - root.width) / 2)),
          y: Math.round(vp.y + Math.max(0, (vp.height - root.height) / 2))
        }
      : context.dropTopLeft({ width: root.width, height: root.height });
    const dx = target.x - root.x;
    const dy = target.y - root.y;
    placedElements = result.elements.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy }));
  }

  let nextElements: DesignElement[];
  const targetContainerId = options.placement?.containerId;
  const targetContainer = targetContainerId ? findElementById(activePage.children, targetContainerId) : null;

  if (targetContainer && isContainer(targetContainer) && mode === "element") {
    nextElements = mapElements(activePage.children, (el) => {
      if (el.id === targetContainer.id && isContainer(el)) {
        return { ...el, children: [...(el.children || []), ...placedElements] };
      }
      return el;
    });
    if (layoutOf(targetContainer)) nextElements = relayoutDocumentTree(nextElements);
  } else {
    nextElements = [...activePage.children, ...placedElements];
  }

  context.commitSnapshot({
    ...updateActivePageElements(current, nextElements),
    ...withImportedDesignSystem(current, result.tokens),
    ...(result.assets.length > 0 ? { assets: [...(current.assets || []), ...result.assets] } : {})
  });
  context.select(new Set(placedElements.map((el) => el.id)));
  if (!options.placement?.viewport && options.placement?.focus !== false) {
    context.focusElements(placedElements);
  }

  return buildSummary(context, title, result);
}

export async function attachHtmlAssetFolder(
  context: PluginHostContext,
  pending: PendingMissingAssets,
  files: FileList | readonly File[]
): Promise<PendingMissingAssets | null> {
  const s = getStrings(context.locale);
  const entries: FolderFile[] = Array.from(files).map((file) => ({
    path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    file
  }));
  if (entries.length === 0) return pending;

  const index = indexFolder(entries);
  const folder = entries[0].path.includes("/") ? entries[0].path.split("/")[0] : s.assetsFolderFallback;

  const resolved: ResolvedAsset[] = [];
  for (const url of new Set(pending.missing.map((entry) => entry.url))) {
    const file = matchAsset(url, index);
    if (!file) continue;
    const bytes = await readFolderImage(file);
    if (!bytes) continue;
    resolved.push({ url, name: file.name, ...bytes });
  }

  if (resolved.length === 0) {
    context.notify(s.assetsNoMatch(folder));
    return pending;
  }

  const applied = attachMissingAssets(context.docRef.current, pending.missing, resolved);
  context.commitSnapshot(applied.doc);
  const left = applied.remaining.length;
  context.notify(
    left > 0 ? s.assetsAttachedPartial(applied.attached, folder, left) : s.assetsAttached(applied.attached, folder)
  );
  return left > 0 ? { ...pending, missing: applied.remaining } : null;
}
