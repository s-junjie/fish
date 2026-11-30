import * as preact from "preact";
import * as hooks from "preact/hooks";
import * as jsxRuntime from "preact/jsx-runtime";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { mapElements } from "../geometry/tree-edit";
import { firstImagePaint } from "../dsl/image-fill";
import { createId } from "../id";
import { dragPayload } from "./drag";
import { insertRemoteImage } from "./remote-image";
import { injectPluginStyles } from "./plugin-styles";
import { canvasDataUri } from "../assets/encode-policy";
import { assetDisplayUri, displayUriFor, onAssetUrlReady } from "../assets/asset-url";
import { HOST_API_VERSION } from "./manifest";

export interface FishHostBridge {
  apiVersion: string;
  preact: typeof preact;
  hooks: typeof hooks;
  jsxRuntime: typeof jsxRuntime;
  doc: {
    getActivePage: typeof getActivePage;
    updateActivePageElements: typeof updateActivePageElements;
    mapElements: typeof mapElements;
    firstImagePaint: typeof firstImagePaint;
    createId: typeof createId;
  };
  assets: {
    insertRemoteImage: typeof insertRemoteImage;
    dragPayload: typeof dragPayload;
  };
  image: {
    assetUri: typeof canvasDataUri;
    displayUriFor: typeof displayUriFor;
    assetDisplayUri: typeof assetDisplayUri;
    onAssetUrlReady: typeof onAssetUrlReady;
  };
  styles: {
    inject: typeof injectPluginStyles;
  };
}

export const HOST_BRIDGE_GLOBAL = "__FISH_HOST__";

export function installHostBridge(): FishHostBridge {
  const bridge: FishHostBridge = {
    apiVersion: HOST_API_VERSION,
    preact,
    hooks,
    jsxRuntime,
    doc: { getActivePage, updateActivePageElements, mapElements, firstImagePaint, createId },
    assets: { insertRemoteImage, dragPayload },
    image: { assetUri: canvasDataUri, displayUriFor, assetDisplayUri, onAssetUrlReady },
    styles: { inject: injectPluginStyles }
  };
  (globalThis as unknown as Record<string, unknown>)[HOST_BRIDGE_GLOBAL] = bridge;
  return bridge;
}
