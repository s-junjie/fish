
import type { DesignElement, DesignStyle, DesignToken, Page } from "../../../core/dsl/types";
import type { ImportedTokens } from "../../_shared/import-common/imported-tokens";
import type { VerifyBox as Rect } from "../../_shared/import-common/import-verify";

export interface FigmaColor {
  r: number;
  g: number;
  b: number;
  a?: number;
}

export interface FigmaColorStop {
  color: FigmaColor;
  position: number;
}

export interface FigmaPaint {
  type?: string;
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  color?: FigmaColor;
  gradientStops?: FigmaColorStop[];
  gradientTransform?: number[][];
  imageRef?: string;
  videoRef?: string;
  scaleMode?: string;
  rotation?: number;
  imageTransform?: number[][];
  [key: string]: unknown;
}

export interface FigmaEffect {
  type: string;
  visible?: boolean;
  radius?: number;
  color?: FigmaColor;
  offset?: { x: number; y: number };
  spread?: number;
  blendMode?: string;
  [key: string]: unknown;
}

export interface FigmaTypeStyle {
  fontFamily?: string;
  fontPostScriptName?: string;
  fontWeight?: number;
  fontSize?: number;
  letterSpacing?: number;
  lineHeightPx?: number;
  lineHeightPercent?: number;
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  textTruncation?: string;
  maxLines?: number;
  italic?: boolean;
  textCase?: string;
  textDecoration?: string;
  hyperlink?: FigmaHyperlink;
}

export interface FigmaVectorPath {
  path: string;
  windingRule?: string;
}

export interface FigmaVectorVertex {
  x: number;
  y: number;
  strokeCap?: string;
  strokeJoin?: string;
  cornerRadius?: number;
  handleMirroring?: string;
}

export interface FigmaVectorSegment {
  start: number;
  end: number;
  tangentStart?: { x: number; y: number };
  tangentEnd?: { x: number; y: number };
}

export interface FigmaVectorRegion {
  windingRule?: string;
  loops?: number[][];
}

export interface FigmaVectorNetwork {
  vertices: FigmaVectorVertex[];
  segments: FigmaVectorSegment[];
  regions?: FigmaVectorRegion[];
}

export interface FigmaGridTrack {
  type: "FLEX" | "FIXED" | "HUG";
  value?: number;
}

export interface FigmaLayoutGrid {
  pattern?: string;
  visible?: boolean;
  alignment?: string;
  gutterSize?: number;
  offset?: number;
  count?: number;
  sectionSize?: number;
  color?: FigmaColor;
}

export interface FigmaFlowStartingPoint {
  nodeId: string;
  name?: string;
}

export interface FigmaOverlayBackground {
  type?: string;
  color?: FigmaColor;
}

export interface FigmaTransition {
  type?: string;
  direction?: string;
  duration?: number;
  easing?: { type?: string };
  matchLayers?: boolean;
}

export interface FigmaAction {
  type?: string;
  url?: string;
  destinationId?: string | null;
  navigation?: string;
  preserveScrollPosition?: boolean;
  resetScrollPosition?: boolean;
  resetVideoPosition?: boolean;
  resetInteractiveComponents?: boolean;
  overlayRelativePosition?: { x: number; y: number };
  transition?: FigmaTransition | null;
}

export interface FigmaTrigger {
  type?: string;
  timeout?: number;
  delay?: number;
  device?: string;
  keyCodes?: number[];
}

export interface FigmaReaction {
  trigger?: FigmaTrigger | null;
  action?: FigmaAction | null;
  actions?: FigmaAction[];
}

export interface FigmaArcData {
  startingAngle?: number;
  endingAngle?: number;
  innerRadius?: number;
}

export interface FigmaHyperlink {
  type?: string;
  value?: string;
  url?: string;
  nodeID?: string;
}

export interface FigmaComponentPropertyDef {
  type?: string;
  defaultValue?: unknown;
  variantOptions?: string[];
}

export interface FigmaNode {
  id: string;
  name?: string;
  type: string;
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  children?: FigmaNode[];

  absoluteBoundingBox?: { x: number; y: number; width: number; height: number };
  size?: { x: number; y: number };
  constraints?: { vertical?: string; horizontal?: string };
  preserveRatio?: boolean;

  clipsContent?: boolean;
  cornerRadius?: number;
  rectangleCornerRadii?: number[];
  cornerSmoothing?: number;
  layoutGrids?: FigmaLayoutGrid[];

  fills?: FigmaPaint[];
  strokes?: FigmaPaint[];
  strokeWeight?: number;
  individualStrokeWeights?: { top?: number; right?: number; bottom?: number; left?: number };
  strokeAlign?: string;
  strokeDashes?: number[];
  strokeCap?: string;
  strokeJoin?: string;
  effects?: FigmaEffect[];

  fillGeometry?: FigmaVectorPath[];
  strokeGeometry?: FigmaVectorPath[];
  vectorNetwork?: FigmaVectorNetwork;
  fillWeight?: number;

  characters?: string;
  style?: FigmaTypeStyle;
  characterStyleOverrides?: number[];
  styleOverrideTable?: Record<string, FigmaTypeStyle>;
  textAutoResize?: string;
  textTruncation?: string;
  maxLines?: number;

  layoutMode?: string;
  itemSpacing?: number;
  counterAxisSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  primaryAxisAlignItems?: string;
  counterAxisAlignItems?: string;
  primaryAxisAlignContent?: string;
  primaryAxisSizingMode?: string;
  counterAxisSizingMode?: string;
  layoutWrap?: string;
  layoutAlign?: string;
  layoutGrow?: number;
  layoutPositioning?: string;
  layoutSizingHorizontal?: string;
  layoutSizingVertical?: string;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;

  gridRowCount?: number;
  gridColumnCount?: number;
  gridRowGap?: number;
  gridColumnGap?: number;
  gridColumnsSizing?: string;
  gridRowsSizing?: string;
  gridChildHorizontalAlign?: string;
  gridChildVerticalAlign?: string;
  gridRowSpan?: number;
  gridColumnSpan?: number;
  gridRowAnchorIndex?: number;
  gridColumnAnchorIndex?: number;

  gridRowSizes?: FigmaGridTrack[];
  gridColumnSizes?: FigmaGridTrack[];

  componentId?: string;
  isMask?: boolean;
  maskType?: string;

  relativeTransform?: number[][];
  rotation?: number;
  booleanOperation?: string;

  slideTransition?: { style?: string; duration?: number; curve?: string; timing?: { type?: string; delay?: number } };
  isSkippedSlide?: boolean;

  reactions?: FigmaReaction[];
  overflowDirection?: string;
  scrollBehavior?: string;
  isFixed?: boolean;
  overlayPositionType?: string;
  overlayBackground?: FigmaOverlayBackground;
  overlayBackgroundInteraction?: string;
  flowStartingPoints?: FigmaFlowStartingPoint[];
  prototypeStartNodeID?: string | null;
  prototypeBackground?: FigmaColor;
  prototypeBackgrounds?: FigmaPaint[];
  counterAxisAlignContent?: string;
  arcData?: FigmaArcData;
  variantProperties?: Record<string, string>;
  componentPropertyDefinitions?: Record<string, FigmaComponentPropertyDef>;
  hyperlink?: FigmaHyperlink;
  explicitVariableModes?: Record<string, string>;

  boundVariables?: Record<string, FigmaVariableAlias | Array<FigmaVariableAlias | null> | null>;

  styles?: FigmaNodeStyles;

  [key: string]: unknown;
}

export interface FigmaNodeStyles {
  fill?: string;
  stroke?: string;
  text?: string;
  effect?: string;
  grid?: string;
}

export interface FigmaStyle {
  id: string;
  key?: string;
  name?: string;
  styleType?: string;
  remote?: boolean;
  paints?: FigmaPaint[];
  effects?: FigmaEffect[];
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  italic?: boolean;
  lineHeightPx?: number;
  lineHeightPercent?: number;
  letterSpacing?: number;
  textCase?: string;
  textDecoration?: string;
  fills?: FigmaPaint[];
  layoutGrids?: FigmaLayoutGrid[];
  boundVariables?: Record<string, FigmaVariableAlias | Array<FigmaVariableAlias | null> | null>;
  [key: string]: unknown;
}

export interface FigmaVariableAlias {
  type?: "VARIABLE_ALIAS";
  id: string;
}

export type FigmaVariableValue = FigmaVariableAlias | FigmaColor | string | number | boolean;

export interface FigmaVariable {
  id: string;
  name?: string;
  key?: string;
  remote?: boolean;
  resolvedType?: string;
  variableCollectionId?: string;
  valuesByMode?: Record<string, FigmaVariableValue>;
}

export interface FigmaVariableMode {
  modeId: string;
  name?: string;
}

export interface FigmaVariableCollection {
  id: string;
  name?: string;
  defaultModeId?: string;
  modes?: FigmaVariableMode[];
}

export interface FigmaFileResponse {
  name?: string;
  document: FigmaNode;
  components?: Record<string, { key: string; name: string; description: string }>;
  componentSets?: Record<string, { key: string; name: string; description: string }>;
  styles?: Record<string, FigmaStyle> | FigmaStyle[];
  variables?: FigmaVariable[];
  variableCollections?: FigmaVariableCollection[];
  lastModified?: string;
  version?: string;
  schemaVersion?: number;
  thumbnailUrl?: string;
  [key: string]: unknown;
}

export interface FigmaImportOptions {
  rootName?: string;
  styles?: readonly DesignStyle[];
  tokens?: readonly DesignToken[];
  maxElements?: number;
  imageFills?: Readonly<Record<string, string>>;
  imageBlobs?: ReadonlyMap<string, Blob>;
  onProgress?: (stage: "images", done: number, total: number) => void;
}

export interface FigmaGap {
  id: string;
  name: string;
  property: string;
  value?: string;
  count?: number;
}

export interface FigmaImportReport {
  elementCount: number;
  pageCount: number;
  downgraded: Array<{ id: string; name: string; maxDelta: number }>;
  unmapped: FigmaGap[];
  maxDelta: number;
  maxTextDelta: number;
  styleBindings: number;
  tokensCreated: number;
  stylesCreated: number;
  styleLinks: number;
  tokenBindings: number;
}

export interface FigmaImportResult {
  pages: Page[];
  activePageIndex: number;
  elements: DesignElement[];
  imageFills: Record<string, string>;
  tokens?: ImportedTokens;
  report: FigmaImportReport;
}

export const FIGMA_PAGE_MARGIN = 40;

export const DEFAULT_MAX_ELEMENTS = 20000;

export type { Rect };