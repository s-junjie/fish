import { AssetRef, CodeModuleDef, ComponentElement, DesignDocument, DesignElement, DesignStyle, DesignToken, InstanceElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { STYLE_BINDING_FIELDS } from "../dsl/constants";
import { createId } from "../id";
import {
  isContainer,
  flattenElements,
  computeParentOrigin,
  findElementById,
  mapElements
} from "../geometry/tree-ops";
import { elementAABB } from "../geometry/element-bounds";
import type { Rect } from "../geometry/bounds";
import { relayoutDocumentTree } from "../compile";
import {
  cloneWithNewIds,
  offsetCenteringSourcesIn,
  resolvePastePlacement,
  translateTreeInPlace,
  visibleLocalBox
} from "./clipboard";
import type { FishClipboardPayload } from "./clipboard-payload";
import { syncDualStorage } from "./style-ops";
import { layoutOf } from "../dsl/layout-flat";

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

const MASTER_ROW_GAP = 40;
const MASTER_ITEM_GAP = 12;


export interface ClipboardFragment {
  sources: DesignElement[];
  masters: ComponentElement[];
  assets: AssetRef[];
  styles: DesignStyle[];
  tokens?: DesignToken[];
  codeModules?: CodeModuleDef[];
}

function mintFreeId(taken: Set<string>, prefix: string): string {
  let id = createId(prefix);
  while (taken.has(id)) id = createId(prefix);
  taken.add(id);
  return id;
}

function mapTargetPath(target: string, idMap: Map<string, string>): string {
  if (!target.includes("/")) return idMap.get(target) ?? target;
  return target
    .split("/")
    .map((step) => idMap.get(step) ?? step)
    .join("/");
}

function remapReferences(
  el: DesignElement,
  idMap: Map<string, string>,
  styleIdMap: Map<string, string>
): DesignElement {
  const next: DesignElement = { ...el, id: idMap.get(el.id) ?? el.id };
  const loose = next as unknown as Record<string, unknown>;

  if (next.type === "instance") {
    const inst = next as InstanceElement;
    const remapped = idMap.get(inst.componentId);
    if (remapped) inst.componentId = remapped;
    if (Array.isArray(inst.overrides)) {
      inst.overrides = inst.overrides.map((o) => {
        const targetId = mapTargetPath(o.targetId, idMap);
        let value = o.value;
        if (
          (o.property === "fillStyleId" ||
            o.property === "strokeStyleId" ||
            o.property === "textStyleId" ||
            o.property === "effectStyleId") &&
          typeof o.value === "string" &&
          styleIdMap.has(o.value)
        ) {
          value = styleIdMap.get(o.value)!;
        }
        return targetId === o.targetId && value === o.value ? o : { ...o, targetId, value };
      });
    }
  }

  const onPath = loose.onPath as { pathId?: string } | undefined;
  if (onPath && typeof onPath.pathId === "string" && idMap.has(onPath.pathId)) {
    loose.onPath = { ...onPath, pathId: idMap.get(onPath.pathId)! };
  }

  if (next.type === "component" && typeof loose.setId === "string" && idMap.has(loose.setId)) {
    loose.setId = idMap.get(loose.setId);
  }

  if (Array.isArray(next.interactions) && next.interactions.length > 0) {
    let changed = false;
    const mapped = next.interactions.map((item) => {
      const nextFrame = item.frame && idMap.has(item.frame) ? idMap.get(item.frame)! : item.frame;
      const nextTarget = item.target && idMap.has(item.target) ? idMap.get(item.target)! : item.target;
      if (nextFrame === item.frame && nextTarget === item.target) return item;
      changed = true;
      return {
        ...item,
        ...(nextFrame !== undefined ? { frame: nextFrame } : {}),
        ...(nextTarget !== undefined ? { target: nextTarget } : {})
      };
    });
    if (changed) next.interactions = mapped;
  }

  for (const key of STYLE_BINDING_FIELDS) {
    const bound = loose[key];
    if (typeof bound === "string" && styleIdMap.has(bound)) {
      loose[key] = styleIdMap.get(bound);
    }
  }

  return isContainer(next) && next.children
    ? { ...next, children: next.children.map((c) => remapReferences(c, idMap, styleIdMap)) }
    : next;
}

function remapAssetRefs(el: DesignElement, assetIdMap: Map<string, string>): DesignElement {
  const next: DesignElement = { ...el };
  const loose = next as unknown as Record<string, unknown>;

  const remapLayer = (p: unknown): unknown => {
    if (!p || typeof p !== "object") return p;
    const paint = p as { type?: string; assetId?: string };
    if (paint.type !== "image" || !paint.assetId || !assetIdMap.has(paint.assetId)) return p;
    return { ...paint, assetId: assetIdMap.get(paint.assetId) };
  };

  if (Array.isArray(loose.fills)) loose.fills = (loose.fills as unknown[]).map(remapLayer);
  if (typeof loose.posterAssetId === "string" && assetIdMap.has(loose.posterAssetId)) {
    loose.posterAssetId = assetIdMap.get(loose.posterAssetId);
  }

  return isContainer(next) && next.children
    ? { ...next, children: next.children.map((c) => remapAssetRefs(c, assetIdMap)) }
    : next;
}

export function remintFragmentWithMap(
  doc: DesignDocument,
  payload: FishClipboardPayload
): { fragment: ClipboardFragment; idMap: ReadonlyMap<string, string> } {
  const taken = new Set<string>();
  for (const page of doc.pages || []) {
    for (const el of flattenElements(page.children || [])) taken.add(el.id);
  }
  for (const el of flattenElements(getActivePage(doc).children)) taken.add(el.id);
  for (const asset of doc.assets || []) taken.add(asset.id);
  for (const style of doc.styles || []) taken.add(style.id);

  const idMap = new Map<string, string>();
  const assetIdMap = new Map<string, string>();
  const styleIdMap = new Map<string, string>();

  const mint = (sourceId: string, prefix: string, map: Map<string, string>): string => {
    const existing = map.get(sourceId);
    if (existing) return existing;
    const id = mintFreeId(taken, prefix);
    map.set(sourceId, id);
    return id;
  };

  for (const asset of payload.assets || []) mint(asset.id, "asset", assetIdMap);
  for (const style of payload.styles || []) mint(style.id, "style", styleIdMap);

  const primeIds = (list: readonly DesignElement[]): void => {
    for (const el of list) {
      if (!idMap.has(el.id)) idMap.set(el.id, mintFreeId(taken, el.type));
      if (isContainer(el)) primeIds(el.children || []);
    }
  };
  primeIds(payload.masters || []);
  primeIds(payload.elements || []);

  const remintedStyles = (payload.styles || []).map((s) => ({ ...s, id: styleIdMap.get(s.id) ?? s.id }));
  const remintedTokens = (payload.tokens || []).map((t) => ({ ...t }));
  const codeIdMap = new Map<string, string>();
  const carriedCodeModules: CodeModuleDef[] = [];
  const existingCodeById = new Map((doc.codeModules || []).map((m) => [m.id, m]));
  const takenCodeIds = new Set(existingCodeById.keys());
  for (const mod of payload.codeModules || []) {
    const existing = existingCodeById.get(mod.id);
    if (existing && existing.lang === mod.lang && existing.source === mod.source && existing.allowNetwork === mod.allowNetwork) {
      codeIdMap.set(mod.id, existing.id);
    } else if (!existing) {
      codeIdMap.set(mod.id, mod.id);
      takenCodeIds.add(mod.id);
      carriedCodeModules.push(deepClone(mod));
    } else {
      let nextId = createId("code_mod");
      while (takenCodeIds.has(nextId)) nextId = createId("code_mod");
      takenCodeIds.add(nextId);
      codeIdMap.set(mod.id, nextId);
      carriedCodeModules.push({ ...deepClone(mod), id: nextId });
    }
  }
  const tables = {
    tokens: [...(doc.tokens || []), ...remintedTokens],
    styles: [...(doc.styles || []), ...remintedStyles]
  };

  const remapCodeRefs = (el: DesignElement): DesignElement => {
    let next = el;
    if (next.type === "code" && codeIdMap.has(next.codeId)) {
      const mapped = codeIdMap.get(next.codeId)!;
      if (mapped !== next.codeId) next = { ...next, codeId: mapped };
    }
    if (isContainer(next) && next.children) {
      next = { ...next, children: next.children.map(remapCodeRefs) };
    }
    return next;
  };

  const remint = (list: readonly DesignElement[]): DesignElement[] =>
    list.map((el) =>
      syncDualStorage(
        remapCodeRefs(remapAssetRefs(remapReferences(deepClone(el), idMap, styleIdMap), assetIdMap)),
        tables
      )
    );

  return {
    fragment: {
      sources: remint(payload.elements || []),
      masters: remint(payload.masters || []) as ComponentElement[],
      assets: (payload.assets || []).map((a) => ({ ...a, id: assetIdMap.get(a.id) ?? a.id })),
      styles: remintedStyles,
      ...(remintedTokens.length > 0 ? { tokens: remintedTokens } : {}),
      ...(carriedCodeModules.length > 0 ? { codeModules: carriedCodeModules } : {})
    },
    idMap
  };
}

export function remintFragment(
  doc: DesignDocument,
  payload: FishClipboardPayload
): ClipboardFragment {
  return remintFragmentWithMap(doc, payload).fragment;
}

export interface PasteFragmentOptions {
  viewport: Rect;
}

export function pasteFragmentIntoDoc(
  doc: DesignDocument,
  fragment: ClipboardFragment,
  selectedIds: readonly string[],
  options: PasteFragmentOptions
): { doc: DesignDocument; newIds: string[]; carriedMasters: number } {
  const active = getActivePage(doc).children;
  const placement = resolvePastePlacement(active, fragment.sources, selectedIds, { viewport: options.viewport });
  const sources = fragment.sources.map(toPastedContent);
  const rootIdBySource = new Map(sources.map((s, i) => [fragment.sources[i].id, s.id]));

  let nextElements: DesignElement[];
  let newIds: string[];

  if (placement.kind === "into") {
    nextElements = active;
    const allNew: string[] = [];
    for (let i = 0; i < placement.containerIds.length; i++) {
      const containerId = placement.containerIds[i];
      const batch = i === 0 ? sources.map((s) => deepClone(s)) : sources.map((s) => cloneWithNewIds(s).clone);
      const target = findElementById(nextElements, containerId);
      const moved =
        target && isContainer(target) && layoutOf(target)
          ? batch
          : centerIn(nextElements, batch, containerId, options.viewport);
      nextElements = appendIntoContainer(nextElements, containerId, moved);
      allNew.push(...moved.map((s) => s.id));
    }
    newIds = allNew;
  } else {
    const delta = offsetCenteringSourcesIn(sources, options.viewport);
    const moved = sources.map((s) => shifted(s, delta));
    nextElements = [...active, ...moved];
    newIds = moved.map((s) => s.id);
  }

  if (fragment.masters.length > 0) {
    nextElements = parkMastersAbove(
      nextElements,
      [...rootIdBySource.values()],
      fragment.masters,
      placement.kind === "into" ? placement.containerIds[0] : null
    );
  }

  return {
    doc: {
      ...updateActivePageElements(doc, relayoutDocumentTree(nextElements)),
      assets: [...(doc.assets || []), ...fragment.assets],
      styles: [...(doc.styles || []), ...fragment.styles],
      ...(fragment.tokens?.length ? { tokens: [...(doc.tokens || []), ...fragment.tokens] } : {}),
      ...(fragment.codeModules?.length
        ? { codeModules: [...(doc.codeModules || []), ...fragment.codeModules] }
        : {})
    },
    newIds,
    carriedMasters: fragment.masters.length
  };
}

function toPastedContent(el: DesignElement): DesignElement {
  if (el.type !== "component") return el;
  return {
    id: createId("inst"),
    type: "instance",
    name: el.name,
    componentId: el.id,
    x: el.x,
    y: el.y,
    width: el.width,
    height: el.height,
    rotation: el.rotation ?? 0,
    opacity: el.opacity ?? 1,
    visible: el.visible ?? true,
    overrides: []
  } as InstanceElement;
}

function shifted(el: DesignElement, delta: { x: number; y: number }): DesignElement {
  const copy = deepClone(el);
  translateTreeInPlace(copy, delta.x, delta.y);
  return copy;
}

function centerIn(
  elements: DesignElement[],
  sources: readonly DesignElement[],
  containerId: string,
  viewport?: Rect
): DesignElement[] {
  const container = findElementById(elements, containerId);
  if (!container || !isContainer(container) || layoutOf(container)) return [...sources];
  const delta = offsetCenteringSourcesIn(sources, visibleLocalBox(elements, container, viewport));
  if (delta.x === 0 && delta.y === 0) return [...sources];
  return sources.map((s) => shifted(s, delta));
}

function appendIntoContainer(
  elements: DesignElement[],
  containerId: string,
  nodes: readonly DesignElement[]
): DesignElement[] {
  const target = findElementById(elements, containerId);
  if (!target || !isContainer(target)) return [...elements, ...nodes];
  return mapElements(elements, (el) =>
    el.id === containerId && isContainer(el) ? { ...el, children: [...(el.children || []), ...nodes] } : el
  );
}

function parkMastersAbove(
  elements: DesignElement[],
  pastedIds: readonly string[],
  masters: readonly ComponentElement[],
  intoContainerId: string | null
): DesignElement[] {
  let referenceX = 0;
  let referenceY = 0;
  if (intoContainerId) {
    const container = findElementById(elements, intoContainerId);
    if (container) {
      const origin = computeParentOrigin(elements, intoContainerId);
      referenceX = origin.x + container.x;
      referenceY = origin.y + container.y;
    }
  } else {
    const first = pastedIds.length > 0 ? findElementById(elements, pastedIds[0]) : null;
    if (first) {
      const box = elementAABB(first);
      referenceX = box.x;
      referenceY = box.y;
    }
  }

  const rowHeight = masters.reduce((h, m) => h + m.height + MASTER_ITEM_GAP, 0);
  let cursorX = referenceX;
  let cursorY = referenceY - rowHeight - MASTER_ROW_GAP;
  const placed = masters.map((m) => {
    const next: ComponentElement = { ...m, x: cursorX, y: cursorY };
    cursorX += m.width + MASTER_ITEM_GAP;
    cursorY += m.height + MASTER_ITEM_GAP;
    return next;
  });

  const anchorId = intoContainerId ?? (pastedIds.length > 0 ? pastedIds[0] : null);
  const anchor = anchorId ? topLevelAncestorId(elements, anchorId) : null;
  if (!anchor) return [...elements, ...placed];

  const at = elements.findIndex((el) => el.id === anchor);
  return [...elements.slice(0, at), ...placed, ...elements.slice(at)];
}

function topLevelAncestorId(elements: readonly DesignElement[], id: string): string | null {
  const walk = (list: readonly DesignElement[], ancestorId: string | null): string | null => {
    for (const el of list) {
      if (el.id === id) return ancestorId ?? el.id;
      if (isContainer(el)) {
        const found = walk(el.children || [], ancestorId ?? el.id);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(elements, null);
}
