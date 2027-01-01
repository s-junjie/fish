import { AssetRef, CodeModuleDef, ComponentElement, DesignDocument, DesignElement, DesignStyle, DesignToken, InstanceElement } from "../dsl/types";
import { STYLE_BINDING_FIELDS } from "../dsl/constants";
import { paintLayers } from "../dsl/image-fill";
import { directTokenRefs } from "../dsl/token-value";
import { isAssetMarker, sliceDataUri } from "../assets/asset-source";
import { findMasterComponent } from "./component-inventory";
import { heldMaster } from "./detached-masters";
import { isContainer, flattenElements } from "../geometry/tree-ops";


export const FISH_CLIPBOARD_TAG = "fish-clipboard@2";

export interface FishClipboardPayload {
  tag: string;
  clipId: string;
  elements: DesignElement[];

  masters: ComponentElement[];
  assets: AssetRef[];
  styles: DesignStyle[];
  tokens?: DesignToken[];
  codeModules?: CodeModuleDef[];
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export function collectReferencedMasters(
  doc: DesignDocument,
  sources: readonly DesignElement[]
): ComponentElement[] {
  const found = new Map<string, ComponentElement>();

  const visitChildren = (el: DesignElement, insideSet: boolean): void => {
    if (!isContainer(el)) return;
    const inSet = insideSet || el.type === "componentSet";
    for (const child of el.children || []) visit(child, inSet);
  };

  const visit = (el: DesignElement, travelsInSet = false): void => {
    if (el.type === "component") {
      if (travelsInSet) {
        visitChildren(el, true);
        return;
      }
      if (found.has(el.id)) return;
      found.set(el.id, el as ComponentElement);
      visitChildren(el, false);
      return;
    }
    if (el.type === "instance") {
      const componentId = (el as InstanceElement).componentId;
      if (!found.has(componentId)) {
        const master = findMasterComponent(doc, componentId) ?? heldMaster(componentId);
        if (master) visit(master);
      }
      return;
    }
    visitChildren(el, travelsInSet);
  };

  for (const src of sources) visit(src);
  return [...found.values()];
}

export function collectReferencedAssets(
  allAssets: readonly AssetRef[],
  elements: readonly DesignElement[]
): AssetRef[] {
  const byId = new Map(allAssets.map((a) => [a.id, a]));
  const found = new Map<string, AssetRef>();
  for (const el of flattenElements([...elements])) {
    for (const paint of paintLayers(el as { fills?: []; fill?: never })) {
      if (paint.type !== "image") continue;
      const ref = byId.get((paint as { assetId?: string }).assetId || "");
      if (ref) found.set(ref.id, ref);
    }
    const posterId = (el as { posterAssetId?: string }).posterAssetId;
    if (posterId) {
      const ref = byId.get(posterId);
      if (ref) found.set(ref.id, ref);
    }
  }
  return [...found.values()];
}

export function collectReferencedStyles(
  allStyles: readonly DesignStyle[] | undefined,
  elements: readonly DesignElement[]
): DesignStyle[] {
  if (!allStyles || allStyles.length === 0) return [];
  const wanted = new Set<string>();
  for (const el of flattenElements([...elements])) {
    const bound = el as unknown as Record<string, unknown>;
    for (const key of STYLE_BINDING_FIELDS) {
      const id = bound[key];
      if (typeof id === "string" && id) wanted.add(id);
    }
    if (el.type === "instance" && Array.isArray((el as InstanceElement).overrides)) {
      for (const ov of (el as InstanceElement).overrides!) {
        if (
          (ov.property === "fillStyleId" ||
            ov.property === "strokeStyleId" ||
            ov.property === "textStyleId" ||
            ov.property === "effectStyleId") &&
          typeof ov.value === "string" &&
          ov.value
        ) {
          wanted.add(ov.value);
        }
      }
    }
  }
  return allStyles.filter((s) => wanted.has(s.id));
}

export function collectReferencedTokens(
  allTokens: readonly DesignToken[] | undefined,
  elements: readonly DesignElement[]
): DesignToken[] {
  if (!allTokens || allTokens.length === 0) return [];
  const wanted = new Set<string>();
  const want = (id: unknown): void => {
    if (typeof id === "string" && id) wanted.add(id);
  };
  for (const el of flattenElements([...elements])) {
    for (const paint of el.fills ?? []) want((paint as { tokenId?: string }).tokenId);
    for (const stroke of el.strokes ?? []) {
      want(stroke.tokenId);
      want(stroke.paint?.tokenId);
    }
    for (const effect of el.effects ?? []) {
      want((effect as { tokenId?: string }).tokenId);
      for (const id of Object.values(effect.tokenBindings ?? {})) want(id);
    }
    for (const id of Object.values(el.tokenBindings ?? {})) want(id);
    if (el.type === "text") {
      for (const id of Object.values(el.style?.tokenBindings ?? {})) want(id);
    }
  }
  const byId = new Map(allTokens.map((t) => [t.id, t]));
  const queue = [...wanted];
  while (queue.length > 0) {
    const id = queue.pop()!;
    const tok = byId.get(id);
    if (!tok) continue;
    for (const refId of directTokenRefs(tok)) {
      if (!wanted.has(refId)) {
        wanted.add(refId);
        queue.push(refId);
      }
    }
  }
  return allTokens.filter((token) => wanted.has(token.id));
}

export function collectReferencedCodeModules(
  allModules: readonly CodeModuleDef[] | undefined,
  elements: readonly DesignElement[]
): CodeModuleDef[] {
  if (!allModules || allModules.length === 0) return [];
  const wanted = new Set<string>();
  for (const el of flattenElements([...elements])) {
    if (el.type === "code" && el.codeId) wanted.add(el.codeId);
  }
  return allModules.filter((m) => wanted.has(m.id));
}

function assembleClipboardPayload(
  doc: DesignDocument,
  sources: readonly DesignElement[],
  clipId: string,
  assets: AssetRef[]
): FishClipboardPayload {
  const masters = collectReferencedMasters(doc, sources);
  const travelling = [...sources, ...masters];
  const codeModules = collectReferencedCodeModules(doc.codeModules, travelling);
  return {
    tag: FISH_CLIPBOARD_TAG,
    clipId,
    elements: sources.map((s) => deepClone(s)),
    masters: masters.map((m) => deepClone(m)),
    assets: collectReferencedAssets(assets, travelling),
    styles: collectReferencedStyles(doc.styles, travelling),
    tokens: collectReferencedTokens(doc.tokens, travelling),
    ...(codeModules.length > 0 ? { codeModules: codeModules.map((m) => deepClone(m)) } : {})
  };
}

export function buildClipboardPayload(
  doc: DesignDocument,
  sources: readonly DesignElement[],
  clipId: string
): string {
  return JSON.stringify(assembleClipboardPayload(doc, sources, clipId, doc.assets || []));
}

export async function buildClipboardPayloadAsync(
  doc: DesignDocument,
  sources: readonly DesignElement[],
  clipId: string
): Promise<string> {
  const base = assembleClipboardPayload(doc, sources, clipId, doc.assets || []);
  if (base.assets.length > 0) {
    base.assets = await Promise.all(
      base.assets.map(async (asset) => {
        if (!isAssetMarker(asset.uri ?? "")) return asset;
        const resolved = await sliceDataUri(asset.uri);
        return resolved ? { ...asset, uri: resolved } : asset;
      })
    );
  }
  return JSON.stringify(base);
}

export function parseClipboardPayload(text: string): FishClipboardPayload | null {
  if (!text || !text.includes(FISH_CLIPBOARD_TAG)) {
    return null;
  }
  try {
    const data = JSON.parse(text) as FishClipboardPayload;
    if (!data || !Array.isArray(data.elements)) return null;
    if (data.tag === FISH_CLIPBOARD_TAG) return data;
  } catch {
  }
  return null;
}
