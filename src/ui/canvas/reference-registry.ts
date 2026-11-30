import {
  AssetRef,
  ComponentElement,
  DesignDocument,
  DesignElement,
  DesignStyle,
  InstanceElement
} from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { paintLayers } from "../../core/dsl/image-fill";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { heldMaster } from "../../core/interactions/detached-masters";

export interface ReferenceRegistry {
  components: Map<string, ComponentElement>;
  designStyles: Map<string, DesignStyle>;
  assets: Map<string, AssetRef>;
  variables: Map<string, unknown>;
  reverseReferences: Map<string, Set<string>>;

  getComponent(id: string): ComponentElement | undefined;
  getAsset(id: string): AssetRef | undefined;
  getStyle(id: string): DesignStyle | undefined;
  getStyles(): DesignStyle[];
  getDependents(targetId: string): Set<string>;
}

const registryCache = new WeakMap<DesignDocument, ReferenceRegistry>();

export function buildReferenceRegistry(doc: DesignDocument): ReferenceRegistry {
  const cached = registryCache.get(doc);
  if (cached) return cached;
  const built = buildRegistry(doc);
  registryCache.set(doc, built);
  return built;
}

function buildRegistry(doc: DesignDocument): ReferenceRegistry {
  const components = new Map<string, ComponentElement>();
  const designStyles = new Map<string, DesignStyle>();
  const assets = new Map<string, AssetRef>();
  const variables = new Map<string, unknown>();
  const reverseReferences = new Map<string, Set<string>>();

  const addReverseRef = (targetId: string, sourceElementId: string) => {
    let set = reverseReferences.get(targetId);
    if (!set) {
      set = new Set();
      reverseReferences.set(targetId, set);
    }
    set.add(sourceElementId);
  };

  if (doc.styles && Array.isArray(doc.styles)) {
    for (const s of doc.styles) {
      if (s && s.id) {
        designStyles.set(s.id, s);
      }
    }
  }

  if (doc.assets && Array.isArray(doc.assets)) {
    for (const asset of doc.assets) {
      if (asset && asset.id) {
        assets.set(asset.id, asset);
      }
    }
  }

  const walkElement = (el: DesignElement) => {
    if (el.type === "component") {
      components.set(el.id, el as ComponentElement);
    }

    if (el.type === "instance") {
      const inst = el as InstanceElement;
      if (inst.componentId) {
        addReverseRef(inst.componentId, inst.id);
      }
    }

    if (el.fillStyleId) {
      addReverseRef(el.fillStyleId, el.id);
    }
    if (el.strokeStyleId) {
      addReverseRef(el.strokeStyleId, el.id);
    }
    if (el.effectStyleId) {
      addReverseRef(el.effectStyleId, el.id);
    }
    if ((el as any).textStyleId) {
      addReverseRef((el as any).textStyleId, el.id);
    }

    for (const paint of paintLayers(el as any)) {
      if (paint.type === "image" && paint.assetId) {
        addReverseRef(paint.assetId, el.id);
      }
    }

    if ("children" in el && Array.isArray((el as any).children)) {
      for (const child of (el as any).children) {
        walkElement(child);
      }
    }
  };

  const pages = doc.pages && doc.pages.length > 0 ? doc.pages : [{ id: "p1", name: "Page 1", canvas: doc.canvas, children: getActivePage(doc).children || [] }];
  for (const page of pages) {
    if (Array.isArray(page.children)) {
      for (const el of page.children) {
        walkElement(el);
      }
    }
  }

  return {
    components,
    designStyles,
    assets,
    variables,
    reverseReferences,

    getComponent(id: string) {
      return components.get(id);
    },
    getAsset(id: string) {
      return assets.get(id);
    },
    getStyle(id: string) {
      return designStyles.get(id);
    },
    getStyles() {
      return Array.from(designStyles.values());
    },
    getDependents(targetId: string) {
      return reverseReferences.get(targetId) ?? new Set();
    }
  };
}

export function findMasterComponentFast(
  doc: DesignDocument,
  componentId: string,
  registry?: ReferenceRegistry
): ComponentElement | null {
  if (registry) {
    return registry.getComponent(componentId) ?? heldMaster(componentId);
  }
  return findMasterComponent(doc, componentId) ?? heldMaster(componentId);
}
