import * as preact from "preact";
import * as hooks from "preact/hooks";
import * as jsxRuntime from "preact/jsx-runtime";
import { createEmptyDocument } from "../data-bridge";
import { deepEqual } from "../deep-equal";
import { getFileId } from "../persistence/file-identity";
import { relayoutDocumentTree } from "../compile";
import { DEFAULT_CANVAS_BACKGROUND } from "../dsl/defaults";
import { getActivePage, updateActivePageElements, adoptTopLevelElements, findPage, withActivePage } from "../dsl/document-ops";
import { firstImagePaint } from "../dsl/image-fill";
import { normalizeInteraction } from "../dsl/interactions";
import { flattenLayout, layoutOf, toCssLine, withLayout } from "../dsl/layout-flat";
import { evalConstantPx, simplifyLengthExpr, splitTopLevelWhitespace } from "../dsl/length-expr";
import { parseLenientJson } from "../dsl/lenient-json";
import { normalizeLink } from "../dsl/link";
import { LIQUID_GLASS_DEFAULTS } from "../dsl/liquid-glass";
import { normalizeElement, isPositionAlias, positionAxisOf, unknownElementKey } from "../dsl/normalize/element";
import { normalizeRuntimeDocument } from "../dsl/normalize/runtime-document";
import { angleDegrees } from "../dsl/normalize/transform";
import { authoredKeyHint, flatKeyHint } from "../dsl/normalize/key-hints";
import {
  bindNumberToken,
  CORNER_SLOTS,
  numberTokenPropValue,
  PADDING_SLOTS,
  withoutNumberBinding,
  writeNumberValue
} from "../dsl/token-bindings";
import { expandFourSides, hasBoxSideLonghands } from "../dsl/normalize/auto-layout";
import { cornerRadiusInput, parseBorderShorthand, parseRadiusString } from "../dsl/normalize/stroke";
import {
  absolutePx,
  angleFromSide,
  backgroundLayers,
  isFullyTransparent,
  paintFromBackgroundImage,
  parseBoxShadows,
  parseCssColor,
  parseFilterValue,
  px
} from "../dsl/normalize/css-values";
import { overflowFields } from "../dsl/overflow";
import { DEFAULT_THEME } from "../dsl/token-value";
import { resolvePadding } from "../compile";
import { DEFAULT_FONT_FAMILY, declaresFallback, splitFontStack } from "../font-stack";
import { textFontStatus } from "../fonts/font-status";
import { readAffine } from "../geometry/affine";
import { performBooleanOperation, syncBooleanBounds } from "../geometry/boolean-ops";
import { composeColorAlpha, parseColorAlpha } from "../geometry/color-utils";
import { parseCssWideColor } from "../geometry/css-color-space";
import { linearGradientLineLength } from "../geometry/gradient-utils";
import { coverScale, cropFromPosition } from "../geometry/image-crop";
import { computePathBounds, normalizePathOrigin, parsePathData, serializePathData } from "../geometry/path-data";
import { hasExplicitCanvasSize, resolvePageExportBounds } from "../geometry/page-bounds";
import { resolveAxis } from "../geometry/resolve-axis";
import { scaleElementGeometry, scaleLetterSpacing } from "../geometry/scale-geometry";
import { resolveStrokeWeights } from "../geometry/stroke-utils";
import { baselineOffsetOf, fontMetricsOf, measureText } from "../geometry/text-measure";
import {
  collectDescendantIds,
  computeParentOrigin,
  countElements,
  elementWorldAABB,
  findElementById,
  findParentById,
  flattenElements,
  insertElementIntoContainer,
  isContainer,
  mapElements,
  removeElementFromTree
} from "../geometry/tree-ops";
import { cleanTangent, makeSegment, pathDataToNetwork, round2 } from "../geometry/vector-network";
import { geometryReport } from "../geometry-report";
import { createId, sanitizeElementId } from "../id";
import { remintFragmentWithMap } from "../interactions/clipboard-fragment";
import { FISH_CLIPBOARD_TAG } from "../interactions/clipboard-payload";
import { findMasterComponent } from "../interactions/component-inventory";
import {
  createComponentFromElement,
  createInstanceFromComponent,
  detachInstance,
  resetInstance
} from "../interactions/component-ops";
import {
  addVariant,
  addVariantProperty,
  addVariantPropertyToSet,
  setVariantValue
} from "../interactions/component-variants";
import { loadImageAsset } from "../interactions/image-loader";
import { commitInstanceOverrides, resolveInstanceChildren, resolveInstanceSelection } from "../interactions/instance-resolve";
import { instanceSizeResolver } from "../interactions/instance-size";
import { getDocumentModes, getDocumentNumberModes } from "../interactions/mode-ops";
import { createNumberToken } from "../interactions/number-token-ops";
import { overridableFor, overrideProblem } from "../interactions/override-audit";
import {
  addStyleToDoc,
  bindCompositeStrokeStyle,
  bindEffectStyle,
  bindFillStyle,
  bindTextStyle,
  createEffectStyle,
  createLayoutGuideStyle,
  createPaintStyle,
  createTextStyle,
  normalizeStyleDraft,
  syncDocumentBindings,
  updateStyleInDoc
} from "../interactions/style-ops";
import { colorTokenColor, createColorToken } from "../interactions/token-ops";
import { parseVariantName, variantName } from "../interactions/variant-naming";
import { resolveContentInsets } from "../layout/box";
import { resolveTracks } from "../layout/grid-layout";
import { resolveDynamicLineHeight, textSpec } from "../layout/text-sizing";
import { authoredCoordinates, laidOutDocument } from "../layout-report";
import { measureDocument, measureElement } from "../measure";
import { runCheckWith } from "../check-report-core";
import { validateDocument } from "../validate";
import { dragPayload } from "./drag";
import { insertRemoteImage } from "./remote-image";
import { compileCodeModule } from "../code";
import { buildCodeModule, createCodeElement, findCodeModule, upsertCodeModule } from "../interactions/code-loader";
import { injectPluginStyles } from "./plugin-styles";

type ShellIconNode = [string, Record<string, string | number>];

const SHELL_ICON_ALIASES: Readonly<Record<string, string>> = {
  add: "plus",
  remove: "minus",
  close: "x",
  tick: "check",
  edit: "edit-2",
  pencil: "edit-2",
  trash: "trash-2",
  delete: "trash-2",
  gear: "settings",
  cog: "settings",
  more: "more-horizontal",
  warn: "alert-triangle",
  warning: "alert-triangle",
  error: "alert-circle",
  refresh: "refresh-cw",
  reload: "refresh-cw",
  link: "link-2",
  unlock: "lock-open",
  sliders: "sliders-horizontal"
};

function escapeSvgAttr(val: string): string {
  return val.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function getShellIconBody(name: string): string | null {
  const registry = (globalThis as { __FISH_SHELL_ICON_NODES__?: Record<string, ShellIconNode[]> })
    .__FISH_SHELL_ICON_NODES__;
  if (!registry) return null;
  const key = name.trim().toLowerCase().replace(/\s+/g, "-");
  if (!key) return null;
  const nodes = registry[key] ?? registry[SHELL_ICON_ALIASES[key] ?? ""];
  if (!Array.isArray(nodes) || nodes.length === 0) return null;
  return nodes
    .map(([tag, attrs]) => {
      const pairs = Object.entries(attrs)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${k}="${escapeSvgAttr(String(v))}"`);
      return `<${tag} ${pairs.join(" ")} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
    })
    .join("");
}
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
    adoptTopLevelElements: typeof adoptTopLevelElements;
    findPage: typeof findPage;
    withActivePage: typeof withActivePage;
    mapElements: typeof mapElements;
    firstImagePaint: typeof firstImagePaint;
    createId: typeof createId;
    sanitizeElementId: typeof sanitizeElementId;
    isContainer: typeof isContainer;
    findElementById: typeof findElementById;
    findParentById: typeof findParentById;
    flattenElements: typeof flattenElements;
    countElements: typeof countElements;
    insertElementIntoContainer: typeof insertElementIntoContainer;
    removeElementFromTree: typeof removeElementFromTree;
    computeParentOrigin: typeof computeParentOrigin;
    elementWorldAABB: typeof elementWorldAABB;
    collectDescendantIds: typeof collectDescendantIds;
    relayoutDocumentTree: typeof relayoutDocumentTree;
    layoutOf: typeof layoutOf;
    withLayout: typeof withLayout;
    flattenLayout: typeof flattenLayout;
    toCssLine: typeof toCssLine;
    DEFAULT_CANVAS_BACKGROUND: typeof DEFAULT_CANVAS_BACKGROUND;
    createEmptyDocument: typeof createEmptyDocument;
    getFileId: typeof getFileId;
    parseLenientJson: typeof parseLenientJson;
    deepEqual: typeof deepEqual;
  };
  designSystem: {
    createColorToken: typeof createColorToken;
    createNumberToken: typeof createNumberToken;
    colorTokenColor: typeof colorTokenColor;
    getDocumentModes: typeof getDocumentModes;
    getDocumentNumberModes: typeof getDocumentNumberModes;
    DEFAULT_THEME: typeof DEFAULT_THEME;
    bindFillStyle: typeof bindFillStyle;
    bindEffectStyle: typeof bindEffectStyle;
    bindTextStyle: typeof bindTextStyle;
    bindCompositeStrokeStyle: typeof bindCompositeStrokeStyle;
    addStyleToDoc: typeof addStyleToDoc;
    updateStyleInDoc: typeof updateStyleInDoc;
    normalizeStyleDraft: typeof normalizeStyleDraft;
    createPaintStyle: typeof createPaintStyle;
    createTextStyle: typeof createTextStyle;
    createEffectStyle: typeof createEffectStyle;
    createLayoutGuideStyle: typeof createLayoutGuideStyle;
    resolvePadding: typeof resolvePadding;
    resolveContentInsets: typeof resolveContentInsets;
    textSpec: typeof textSpec;
    textFontStatus: typeof textFontStatus;
    declaresFallback: typeof declaresFallback;
    splitFontStack: typeof splitFontStack;
  };
  components: {
    createComponentFromElement: typeof createComponentFromElement;
    createInstanceFromComponent: typeof createInstanceFromComponent;
    detachInstance: typeof detachInstance;
    resetInstance: typeof resetInstance;
    resolveInstanceChildren: typeof resolveInstanceChildren;
    resolveInstanceSelection: typeof resolveInstanceSelection;
    commitInstanceOverrides: typeof commitInstanceOverrides;
    findMasterComponent: typeof findMasterComponent;
    overridableFor: typeof overridableFor;
    overrideProblem: typeof overrideProblem;
    addVariant: typeof addVariant;
    addVariantProperty: typeof addVariantProperty;
    addVariantPropertyToSet: typeof addVariantPropertyToSet;
    setVariantValue: typeof setVariantValue;
    variantName: typeof variantName;
  };
  check: {
    validateDocument: typeof validateDocument;
    runCheckWith: typeof runCheckWith;
    normalizeRuntimeDocument: typeof normalizeRuntimeDocument;
    normalizeElement: typeof normalizeElement;
    isPositionAlias: typeof isPositionAlias;
    positionAxisOf: typeof positionAxisOf;
    unknownElementKey: typeof unknownElementKey;
    measureElement: typeof measureElement;
    measureDocument: typeof measureDocument;
    laidOutDocument: typeof laidOutDocument;
    authoredCoordinates: typeof authoredCoordinates;
    geometryReport: typeof geometryReport;
    syncDocumentBindings: typeof syncDocumentBindings;
  };
  geometry: {
    parseColorAlpha: typeof parseColorAlpha;
    composeColorAlpha: typeof composeColorAlpha;
    parseCssWideColor: typeof parseCssWideColor;
    readAffine: typeof readAffine;
    coverScale: typeof coverScale;
    cropFromPosition: typeof cropFromPosition;
    resolveTracks: typeof resolveTracks;
    linearGradientLineLength: typeof linearGradientLineLength;
    angleDegrees: typeof angleDegrees;
    splitTopLevelWhitespace: typeof splitTopLevelWhitespace;
    evalConstantPx: typeof evalConstantPx;
    simplifyLengthExpr: typeof simplifyLengthExpr;
    hasExplicitCanvasSize: typeof hasExplicitCanvasSize;
    resolvePageExportBounds: typeof resolvePageExportBounds;
  };
  vector: {
    pathDataToNetwork: typeof pathDataToNetwork;
    makeSegment: typeof makeSegment;
    cleanTangent: typeof cleanTangent;
    round2: typeof round2;
    performBooleanOperation: typeof performBooleanOperation;
    syncBooleanBounds: typeof syncBooleanBounds;
    scaleElementGeometry: typeof scaleElementGeometry;
    resolveAxis: typeof resolveAxis;
    resolveStrokeWeights: typeof resolveStrokeWeights;
    computePathBounds: typeof computePathBounds;
    normalizePathOrigin: typeof normalizePathOrigin;
    parsePathData: typeof parsePathData;
    serializePathData: typeof serializePathData;
    measureText: typeof measureText;
    fontMetricsOf: typeof fontMetricsOf;
    baselineOffsetOf: typeof baselineOffsetOf;
    scaleLetterSpacing: typeof scaleLetterSpacing;
    resolveDynamicLineHeight: typeof resolveDynamicLineHeight;
  };
  figmaHelpers: {
    DEFAULT_FONT_FAMILY: typeof DEFAULT_FONT_FAMILY;
    parseVariantName: typeof parseVariantName;
    instanceSizeResolver: typeof instanceSizeResolver;
    remintFragmentWithMap: typeof remintFragmentWithMap;
    FISH_CLIPBOARD_TAG: typeof FISH_CLIPBOARD_TAG;
    normalizeInteraction: typeof normalizeInteraction;
    normalizeLink: typeof normalizeLink;
    LIQUID_GLASS_DEFAULTS: typeof LIQUID_GLASS_DEFAULTS;
    overflowFields: typeof overflowFields;
  };
  assets: {
    insertRemoteImage: typeof insertRemoteImage;
    dragPayload: typeof dragPayload;
    loadImageAsset: typeof loadImageAsset;
    getShellIconBody: typeof getShellIconBody;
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
  code: {
    compileCodeModule: typeof compileCodeModule;
    buildCodeModule: typeof buildCodeModule;
    createCodeElement: typeof createCodeElement;
    upsertCodeModule: typeof upsertCodeModule;
    findCodeModule: typeof findCodeModule;
    getErrors: (codeId: string) => ReadonlyArray<{ elementId?: string; codeId: string; phase: "compile" | "runtime"; message: string; line?: number; column?: number; stack?: string }>;
  };
  css: {
    parseCssColor: typeof parseCssColor;
    px: typeof px;
    absolutePx: typeof absolutePx;
    isFullyTransparent: typeof isFullyTransparent;
    paintFromBackgroundImage: typeof paintFromBackgroundImage;
    angleFromSide: typeof angleFromSide;
    backgroundLayers: typeof backgroundLayers;
    parseBoxShadows: typeof parseBoxShadows;
    parseFilterValue: typeof parseFilterValue;
    expandFourSides: typeof expandFourSides;
    hasBoxSideLonghands: typeof hasBoxSideLonghands;
    cornerRadiusInput: typeof cornerRadiusInput;
    parseBorderShorthand: typeof parseBorderShorthand;
    parseRadiusString: typeof parseRadiusString;
    authoredKeyHint: typeof authoredKeyHint;
    flatKeyHint: typeof flatKeyHint;
    bindNumberToken: typeof bindNumberToken;
    withoutNumberBinding: typeof withoutNumberBinding;
    writeNumberValue: typeof writeNumberValue;
    numberTokenPropValue: typeof numberTokenPropValue;
    CORNER_SLOTS: typeof CORNER_SLOTS;
    PADDING_SLOTS: typeof PADDING_SLOTS;
  };
}

export const HOST_BRIDGE_GLOBAL = "__FISH_HOST__";

type CodeErrorReader = (codeId: string) => ReadonlyArray<{
  elementId?: string;
  codeId: string;
  phase: "compile" | "runtime";
  message: string;
  line?: number;
  column?: number;
  stack?: string;
}>;

let readCodeErrors: CodeErrorReader = () => [];

export function registerCodeErrorReader(reader: CodeErrorReader): void {
  readCodeErrors = reader;
}

export function installHostBridge(): FishHostBridge {
  const bridge: FishHostBridge = {
    apiVersion: HOST_API_VERSION,
    preact,
    hooks,
    jsxRuntime,
    doc: {
      getActivePage,
      updateActivePageElements,
      adoptTopLevelElements,
      findPage,
      withActivePage,
      mapElements,
      firstImagePaint,
      createId,
      sanitizeElementId,
      isContainer,
      findElementById,
      findParentById,
      flattenElements,
      countElements,
      insertElementIntoContainer,
      removeElementFromTree,
      computeParentOrigin,
      elementWorldAABB,
      collectDescendantIds,
      relayoutDocumentTree,
      layoutOf,
      withLayout,
      flattenLayout,
      toCssLine,
      DEFAULT_CANVAS_BACKGROUND,
      createEmptyDocument,
      getFileId,
      parseLenientJson,
      deepEqual
    },
    designSystem: {
      createColorToken,
      createNumberToken,
      colorTokenColor,
      getDocumentModes,
      getDocumentNumberModes,
      DEFAULT_THEME,
      bindFillStyle,
      bindEffectStyle,
      bindTextStyle,
      bindCompositeStrokeStyle,
      addStyleToDoc,
      updateStyleInDoc,
      normalizeStyleDraft,
      createPaintStyle,
      createTextStyle,
      createEffectStyle,
      createLayoutGuideStyle,
      resolvePadding,
      resolveContentInsets,
      textSpec,
      textFontStatus,
      declaresFallback,
      splitFontStack
    },
    components: {
      createComponentFromElement,
      createInstanceFromComponent,
      detachInstance,
      resetInstance,
      resolveInstanceChildren,
      resolveInstanceSelection,
      commitInstanceOverrides,
      findMasterComponent,
      overridableFor,
      overrideProblem,
      addVariant,
      addVariantProperty,
      addVariantPropertyToSet,
      setVariantValue,
      variantName
    },
    check: {
      validateDocument,
      runCheckWith,
      normalizeRuntimeDocument,
      normalizeElement,
      isPositionAlias,
      positionAxisOf,
      unknownElementKey,
      measureElement,
      measureDocument,
      laidOutDocument,
      authoredCoordinates,
      geometryReport,
      syncDocumentBindings
    },
    geometry: {
      parseColorAlpha,
      composeColorAlpha,
      parseCssWideColor,
      readAffine,
      coverScale,
      cropFromPosition,
      resolveTracks,
      linearGradientLineLength,
      angleDegrees,
      splitTopLevelWhitespace,
      evalConstantPx,
      simplifyLengthExpr,
      hasExplicitCanvasSize,
      resolvePageExportBounds
    },
    vector: {
      pathDataToNetwork,
      makeSegment,
      cleanTangent,
      round2,
      performBooleanOperation,
      syncBooleanBounds,
      scaleElementGeometry,
      resolveAxis,
      resolveStrokeWeights,
      computePathBounds,
      normalizePathOrigin,
      parsePathData,
      serializePathData,
      measureText,
      fontMetricsOf,
      baselineOffsetOf,
      scaleLetterSpacing,
      resolveDynamicLineHeight
    },
    figmaHelpers: {
      DEFAULT_FONT_FAMILY,
      parseVariantName,
      instanceSizeResolver,
      remintFragmentWithMap,
      FISH_CLIPBOARD_TAG,
      normalizeInteraction,
      normalizeLink,
      LIQUID_GLASS_DEFAULTS,
      overflowFields
    },
    assets: { insertRemoteImage, dragPayload, loadImageAsset, getShellIconBody },
    image: { assetUri: canvasDataUri, displayUriFor, assetDisplayUri, onAssetUrlReady },
    styles: { inject: injectPluginStyles },
    code: {
      compileCodeModule,
      buildCodeModule,
      createCodeElement,
      upsertCodeModule,
      findCodeModule,
      getErrors: (codeId: string) => readCodeErrors(codeId)
    },
    css: {
      parseCssColor,
      px,
      absolutePx,
      isFullyTransparent,
      paintFromBackgroundImage,
      angleFromSide,
      backgroundLayers,
      parseBoxShadows,
      parseFilterValue,
      expandFourSides,
      hasBoxSideLonghands,
      cornerRadiusInput,
      parseBorderShorthand,
      parseRadiusString,
      authoredKeyHint,
      flatKeyHint,
      bindNumberToken,
      withoutNumberBinding,
      writeNumberValue,
      numberTokenPropValue,
      CORNER_SLOTS,
      PADDING_SLOTS
    }
  };
  (globalThis as unknown as Record<string, unknown>)[HOST_BRIDGE_GLOBAL] = bridge;
  return bridge;
}
