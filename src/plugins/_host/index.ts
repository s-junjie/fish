import type * as Preact from "preact";
import type * as PreactHooks from "preact/hooks";
import type * as JsxRuntime from "preact/jsx-runtime";
import type * as DocOps from "../../core/dsl/document-ops";
import type * as TreeEdit from "../../core/geometry/tree-edit";
import type * as ImageFill from "../../core/dsl/image-fill";
import type * as IdModule from "../../core/id";
import type * as DragModule from "../../core/plugins/drag";
import type * as RemoteImageModule from "../../core/plugins/remote-image";
import type * as StylesModule from "../../core/plugins/plugin-styles";
import type * as EncodeModule from "../../core/assets/encode-policy";
import type * as AssetUrlModule from "../../core/assets/asset-url";

type HooksModule = typeof PreactHooks;
type JsxModule = typeof JsxRuntime;
type PreactModule = typeof Preact;

export interface FishHostBridge {
  apiVersion: string;
  preact: PreactModule;
  hooks: HooksModule;
  jsxRuntime: JsxModule;
  doc: {
    getActivePage: typeof DocOps.getActivePage;
    updateActivePageElements: typeof DocOps.updateActivePageElements;
    mapElements: typeof TreeEdit.mapElements;
    firstImagePaint: typeof ImageFill.firstImagePaint;
    createId: typeof IdModule.createId;
  };
  assets: {
    insertRemoteImage: typeof RemoteImageModule.insertRemoteImage;
    dragPayload: typeof DragModule.dragPayload;
  };
  image: {
    assetUri: typeof EncodeModule.canvasDataUri;
    displayUriFor: typeof AssetUrlModule.displayUriFor;
    assetDisplayUri: typeof AssetUrlModule.assetDisplayUri;
    onAssetUrlReady: typeof AssetUrlModule.onAssetUrlReady;
  };
  styles: {
    inject: typeof StylesModule.injectPluginStyles;
  };
}

export function host(): FishHostBridge {
  const bridge = (globalThis as unknown as { __FISH_HOST__?: FishHostBridge }).__FISH_HOST__;
  if (!bridge) {
    throw new Error("FISH host bridge is missing — a plugin was evaluated before the shell installed it");
  }
  return bridge;
}

const bridge = host();

export const useState = bridge.hooks.useState;
export const useEffect = bridge.hooks.useEffect;
export const useRef = bridge.hooks.useRef;
export const useMemo = bridge.hooks.useMemo;
export const useCallback = bridge.hooks.useCallback;
export const jsx = bridge.jsxRuntime.jsx;
export const jsxs = bridge.jsxRuntime.jsxs;
export const Fragment = bridge.jsxRuntime.Fragment;

export const getActivePage = bridge.doc.getActivePage;
export const updateActivePageElements = bridge.doc.updateActivePageElements;
export const mapElements = bridge.doc.mapElements;
export const firstImagePaint = bridge.doc.firstImagePaint;
export const createId = bridge.doc.createId;
export const insertRemoteImage = bridge.assets.insertRemoteImage;
export const dragPayload = bridge.assets.dragPayload;
export const assetUri = bridge.image.assetUri;
export const displayUriFor = bridge.image.displayUriFor;
export const assetDisplayUri = bridge.image.assetDisplayUri;
export const onAssetUrlReady = bridge.image.onAssetUrlReady;
export const injectPluginStyles = bridge.styles.inject;

export function useAssetDisplayUri(uri: string | null | undefined): {
  value: string | undefined;
  host: (el: Element | null) => void;
} {
  const [rev, setRev] = useState(0);
  const off = useRef<(() => void) | null>(null);
  const host = useCallback((el: Element | null) => {
    off.current?.();
    off.current = null;
    if (el) off.current = onAssetUrlReady(() => setRev((n) => n + 1));
  }, []);
  void rev;
  return { value: uri ? displayUriFor(uri) : undefined, host };
}
