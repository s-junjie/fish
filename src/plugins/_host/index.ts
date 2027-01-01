import type { FishHostBridge } from "../../core/plugins/host-bridge";

export type { FishHostBridge };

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
export const adoptTopLevelElements = bridge.doc.adoptTopLevelElements;
export const findPage = bridge.doc.findPage;
export const withActivePage = bridge.doc.withActivePage;
export const mapElements = bridge.doc.mapElements;
export const firstImagePaint = bridge.doc.firstImagePaint;
export const createId = bridge.doc.createId;
export const sanitizeElementId = bridge.doc.sanitizeElementId;
export const isContainer = bridge.doc.isContainer;
export const findElementById = bridge.doc.findElementById;
export const findParentById = bridge.doc.findParentById;
export const flattenElements = bridge.doc.flattenElements;
export const countElements = bridge.doc.countElements;
export const insertElementIntoContainer = bridge.doc.insertElementIntoContainer;
export const removeElementFromTree = bridge.doc.removeElementFromTree;
export const computeParentOrigin = bridge.doc.computeParentOrigin;
export const elementWorldAABB = bridge.doc.elementWorldAABB;
export const collectDescendantIds = bridge.doc.collectDescendantIds;
export const relayoutDocumentTree = bridge.doc.relayoutDocumentTree;
export const layoutOf = bridge.doc.layoutOf;
export const withLayout = bridge.doc.withLayout;
export const flattenLayout = bridge.doc.flattenLayout;
export const toCssLine = bridge.doc.toCssLine;
export const DEFAULT_CANVAS_BACKGROUND = bridge.doc.DEFAULT_CANVAS_BACKGROUND;
export const createEmptyDocument = bridge.doc.createEmptyDocument;
export const getFileId = bridge.doc.getFileId;
export const parseLenientJson = bridge.doc.parseLenientJson;
export const deepEqual = bridge.doc.deepEqual;

export const createColorToken = bridge.designSystem.createColorToken;
export const createNumberToken = bridge.designSystem.createNumberToken;
export const colorTokenColor = bridge.designSystem.colorTokenColor;
export const getDocumentModes = bridge.designSystem.getDocumentModes;
export const getDocumentNumberModes = bridge.designSystem.getDocumentNumberModes;
export const DEFAULT_THEME = bridge.designSystem.DEFAULT_THEME;
export const bindFillStyle = bridge.designSystem.bindFillStyle;
export const bindEffectStyle = bridge.designSystem.bindEffectStyle;
export const bindTextStyle = bridge.designSystem.bindTextStyle;
export const bindCompositeStrokeStyle = bridge.designSystem.bindCompositeStrokeStyle;
export const addStyleToDoc = bridge.designSystem.addStyleToDoc;
export const updateStyleInDoc = bridge.designSystem.updateStyleInDoc;
export const normalizeStyleDraft = bridge.designSystem.normalizeStyleDraft;
export const createPaintStyle = bridge.designSystem.createPaintStyle;
export const createTextStyle = bridge.designSystem.createTextStyle;
export const createEffectStyle = bridge.designSystem.createEffectStyle;
export const createLayoutGuideStyle = bridge.designSystem.createLayoutGuideStyle;
export const resolvePadding = bridge.designSystem.resolvePadding;
export const resolveContentInsets = bridge.designSystem.resolveContentInsets;
export const textSpec = bridge.designSystem.textSpec;
export const textFontStatus = bridge.designSystem.textFontStatus;
export const declaresFallback = bridge.designSystem.declaresFallback;
export const splitFontStack = bridge.designSystem.splitFontStack;

export const createComponentFromElement = bridge.components.createComponentFromElement;
export const createInstanceFromComponent = bridge.components.createInstanceFromComponent;
export const detachInstance = bridge.components.detachInstance;
export const resetInstance = bridge.components.resetInstance;
export const resolveInstanceChildren = bridge.components.resolveInstanceChildren;
export const resolveInstanceSelection = bridge.components.resolveInstanceSelection;
export const commitInstanceOverrides = bridge.components.commitInstanceOverrides;
export const findMasterComponent = bridge.components.findMasterComponent;
export const overridableFor = bridge.components.overridableFor;
export const overrideProblem = bridge.components.overrideProblem;
export const addVariant = bridge.components.addVariant;
export const addVariantProperty = bridge.components.addVariantProperty;
export const addVariantPropertyToSet = bridge.components.addVariantPropertyToSet;
export const setVariantValue = bridge.components.setVariantValue;
export const variantName = bridge.components.variantName;

export const validateDocument = bridge.check.validateDocument;
export const runCheckWith = bridge.check.runCheckWith;
export const normalizeRuntimeDocument = bridge.check.normalizeRuntimeDocument;
export const normalizeElement = bridge.check.normalizeElement;
export const isPositionAlias = bridge.check.isPositionAlias;
export const positionAxisOf = bridge.check.positionAxisOf;
export const unknownElementKey = bridge.check.unknownElementKey;
export const measureElement = bridge.check.measureElement;
export const measureDocument = bridge.check.measureDocument;
export const laidOutDocument = bridge.check.laidOutDocument;
export const authoredCoordinates = bridge.check.authoredCoordinates;
export const geometryReport = bridge.check.geometryReport;
export const syncDocumentBindings = bridge.check.syncDocumentBindings;

export const parseColorAlpha = bridge.geometry.parseColorAlpha;
export const composeColorAlpha = bridge.geometry.composeColorAlpha;
export const parseCssWideColor = bridge.geometry.parseCssWideColor;
export const readAffine = bridge.geometry.readAffine;
export const coverScale = bridge.geometry.coverScale;
export const cropFromPosition = bridge.geometry.cropFromPosition;
export const resolveTracks = bridge.geometry.resolveTracks;
export const linearGradientLineLength = bridge.geometry.linearGradientLineLength;
export const angleDegrees = bridge.geometry.angleDegrees;
export const splitTopLevelWhitespace = bridge.geometry.splitTopLevelWhitespace;
export const evalConstantPx = bridge.geometry.evalConstantPx;
export const simplifyLengthExpr = bridge.geometry.simplifyLengthExpr;
export const hasExplicitCanvasSize = bridge.geometry.hasExplicitCanvasSize;
export const resolvePageExportBounds = bridge.geometry.resolvePageExportBounds;

export const pathDataToNetwork = bridge.vector.pathDataToNetwork;
export const makeSegment = bridge.vector.makeSegment;
export const cleanTangent = bridge.vector.cleanTangent;
export const round2 = bridge.vector.round2;
export const performBooleanOperation = bridge.vector.performBooleanOperation;
export const syncBooleanBounds = bridge.vector.syncBooleanBounds;
export const scaleElementGeometry = bridge.vector.scaleElementGeometry;
export const resolveAxis = bridge.vector.resolveAxis;
export const resolveStrokeWeights = bridge.vector.resolveStrokeWeights;
export const computePathBounds = bridge.vector.computePathBounds;
export const normalizePathOrigin = bridge.vector.normalizePathOrigin;
export const parsePathData = bridge.vector.parsePathData;
export const serializePathData = bridge.vector.serializePathData;
export const measureText = bridge.vector.measureText;
export const fontMetricsOf = bridge.vector.fontMetricsOf;
export const baselineOffsetOf = bridge.vector.baselineOffsetOf;
export const scaleLetterSpacing = bridge.vector.scaleLetterSpacing;
export const resolveDynamicLineHeight = bridge.vector.resolveDynamicLineHeight;

export const DEFAULT_FONT_FAMILY = bridge.figmaHelpers.DEFAULT_FONT_FAMILY;
export const parseVariantName = bridge.figmaHelpers.parseVariantName;
export const instanceSizeResolver = bridge.figmaHelpers.instanceSizeResolver;
export const remintFragmentWithMap = bridge.figmaHelpers.remintFragmentWithMap;
export const FISH_CLIPBOARD_TAG = bridge.figmaHelpers.FISH_CLIPBOARD_TAG;
export const normalizeInteraction = bridge.figmaHelpers.normalizeInteraction;
export const normalizeLink = bridge.figmaHelpers.normalizeLink;
export const LIQUID_GLASS_DEFAULTS = bridge.figmaHelpers.LIQUID_GLASS_DEFAULTS;
export const overflowFields = bridge.figmaHelpers.overflowFields;

export const insertRemoteImage = bridge.assets.insertRemoteImage;
export const dragPayload = bridge.assets.dragPayload;
export const loadImageAsset = bridge.assets.loadImageAsset;
export const getShellIconBody = bridge.assets.getShellIconBody;

export const assetUri = bridge.image.assetUri;
export const displayUriFor = bridge.image.displayUriFor;
export const assetDisplayUri = bridge.image.assetDisplayUri;
export const onAssetUrlReady = bridge.image.onAssetUrlReady;

export const compileCodeModule = bridge.code.compileCodeModule;
export const buildCodeModule = bridge.code.buildCodeModule;
export const createCodeElement = bridge.code.createCodeElement;
export const upsertCodeModule = bridge.code.upsertCodeModule;
export const findCodeModule = bridge.code.findCodeModule;
export const getCodeModuleErrors = bridge.code.getErrors;
export const injectPluginStyles = bridge.styles.inject;

export const parseCssColor = bridge.css.parseCssColor;
export const px = bridge.css.px;
export const absolutePx = bridge.css.absolutePx;
export const isFullyTransparent = bridge.css.isFullyTransparent;
export const paintFromBackgroundImage = bridge.css.paintFromBackgroundImage;
export const angleFromSide = bridge.css.angleFromSide;
export const backgroundLayers = bridge.css.backgroundLayers;
export const parseBoxShadows = bridge.css.parseBoxShadows;
export const parseFilterValue = bridge.css.parseFilterValue;
export const expandFourSides = bridge.css.expandFourSides;
export const hasBoxSideLonghands = bridge.css.hasBoxSideLonghands;
export const cornerRadiusInput = bridge.css.cornerRadiusInput;
export const parseBorderShorthand = bridge.css.parseBorderShorthand;
export const parseRadiusString = bridge.css.parseRadiusString;
export const authoredKeyHint = bridge.css.authoredKeyHint;
export const flatKeyHint = bridge.css.flatKeyHint;
export const bindNumberToken = bridge.css.bindNumberToken;
export const withoutNumberBinding = bridge.css.withoutNumberBinding;
export const writeNumberValue = bridge.css.writeNumberValue;
export const numberTokenPropValue = bridge.css.numberTokenPropValue;
export const CORNER_SLOTS = bridge.css.CORNER_SLOTS;
export const PADDING_SLOTS = bridge.css.PADDING_SLOTS;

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
