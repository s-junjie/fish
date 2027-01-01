import type { Overflow } from "./overflow";
export type { Overflow } from "./overflow";
import type {
  BOOLEAN_OPS,
  INTERACTION_ACTIONS,
  INTERACTION_TRIGGERS,
  OVERLAY_BACKDROPS,
  OVERLAY_CLOSE_TRIGGERS,
  OVERLAY_POSITIONS,
  PATTERN_ALIGNMENTS,
  PATTERN_MOTIFS,
  PATTERN_TILE_TYPES
} from "./schema-enums";
import type { STYLE_BINDING_FIELDS } from "./constants";

export type DesignElement =
  | FrameElement
  | ComponentElement
  | ComponentSetElement
  | BooleanElement
  | InstanceElement
  | TextElement
  | RectElement
  | EllipseElement
  | PolygonElement
  | StarElement
  | PathElement
  | LineElement
  | ArrowElement
  | VideoElement
  | CodeElement;

export type ContainerElement =
  | FrameElement
  | ComponentElement
  | ComponentSetElement
  | BooleanElement;

export interface FontSpec {
  family: string;
  src?: string;
  weight?: number | "normal" | "bold";
  style?: "normal" | "italic";
}

export interface Page {
  id: string;
  name: string;
  background?: Paint;
  presentBackground?: boolean;
  presentBackdrop?: Paint;
  canvas?: CanvasSpec;
  startFrameId?: string;
  children: DesignElement[];
  metadata?: {
    viewport?: { x: number; y: number; zoom: number };
    [key: string]: unknown;
  };
}

export type DocumentVersion = string;

export interface DesignDocument {
  $schema?: string;
  docId?: string;
  version: DocumentVersion;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  canvas?: CanvasSpec;
  pages: Page[];
  activePageId: string;
  styles?: DesignStyle[];

  tokens?: DesignToken[];
  assets?: AssetRef[];

  codeModules?: CodeModuleDef[];
  shaders?: ShaderDef[];
  fonts?: FontSpec[];
  thumbnailNodeId?: string;

  metadata?: Record<string, unknown>;

  variables?: Record<string, string | number>;

  activeTheme?: "light" | "dark" | string;

  modes?: DocumentMode[];

  activeNumberMode?: string;

  numberModes?: DocumentMode[];
  [key: string]: unknown;
}

export interface DocumentMode {
  id: string;
  name: string;
}

export interface CanvasSpec {
  width?: number;
  height?: number;
  background?: Paint;
  unit?: "px";

  presentBackground?: boolean;

  presentBackdrop?: Paint;
}

export type CornerRadius = number | [number, number, number, number];

export interface DropShadowEffect {
  type: "drop-shadow";
  color: string;
  offset: { x: number; y: number };
  blur: number;
  spread?: number;
  blendMode?: BlendMode;
  enabled?: boolean;
  tokenId?: string;
  tokenBindings?: Record<string, string>;
}

export interface InnerShadowEffect {
  type: "inner-shadow";
  color: string;
  offset: { x: number; y: number };
  blur: number;
  spread?: number;
  blendMode?: BlendMode;
  enabled?: boolean;
  tokenId?: string;
  tokenBindings?: Record<string, string>;
}

export interface LayerBlurEffect {
  type: "layer-blur";
  blur: number;
  enabled?: boolean;
  tokenBindings?: Record<string, string>;
}

export interface BackdropBlurEffect {
  type: "backdrop-blur";
  blur: number;
  enabled?: boolean;
  tokenBindings?: Record<string, string>;
}

export interface LiquidGlassEffect {
  type: "liquid-glass";

  frost: number;

  refraction: number;

  depth: number;

  dispersion: number;

  lightAngle: number;

  lightIntensity: number;

  splay: number;
  enabled?: boolean;
  tokenBindings?: Record<string, string>;
}

export type Effect =
  | DropShadowEffect
  | InnerShadowEffect
  | LayerBlurEffect
  | BackdropBlurEffect
  | LiquidGlassEffect
  | TearEffect;

export interface TearCommon {

  side?: EdgeSide;

  at?: number | [number, number];

  scale: number;
  seed: number;

  form?: TearForm;

  inset?: number | EdgeInsets;
}

export type EdgeInsets = [number, number, number, number];

export type TearForm = "edge" | "hole" | "scrap";

export interface TornFields {

  roughness: number;

  fiber: number;
}

export interface TearInput extends TearCommon {
  profile?: EdgeProfile;
  roughness?: number;
  fiber?: number;
}

export type EdgeSide = "top" | "right" | "bottom" | "left";

export type EdgeProfile = "torn" | "scallop" | "zigzag";

export type EdgeFinish = "none" | "paper";

export interface TearEffectMeta {
  type: "tear";
  enabled?: boolean;
  tokenId?: string;
  tokenBindings?: Record<string, string>;
}

export type TearEffect = TearCommon &
  TearEffectMeta &
  (
    | ({ profile: "torn" } & TornFields)
    | ({ profile: "scallop" })
    | ({ profile: "zigzag" })
  );

export interface ColorFilter {

  exposure?: number;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  hueRotate?: number;
  temperature?: number;
  tint?: number;
  highlights?: number;
  shadows?: number;
  grayscale?: number;
  invert?: number;
}

export type TrackSize = number | { fr: number };

export interface AutoLayout {
  mode: "flex" | "grid";

  direction?: "row" | "column";
  gap?: number;
  padding?: number | [number, number, number, number];
  justify?: "start" | "center" | "end" | "space-between" | "space-around" | "space-evenly";

  align?: "start" | "center" | "end" | "stretch" | "baseline";

  alignContent?: "start" | "center" | "end" | "stretch" | "space-between" | "space-around" | "space-evenly";
  wrap?: "nowrap" | "wrap";
  columns?: number;
  rows?: number;

  columnSizes?: TrackSize[];

  rowSizes?: TrackSize[];

  columnGap?: number;
  rowGap?: number;
  cellAlign?: "stretch" | "start" | "center" | "end";
  placement?: "row" | "column";

  masonry?: boolean;

  columnsMode?: "fixed" | "auto";
  columnWidthMin?: number;
}

export interface AutoLayoutFields {

  display?: "flex" | "grid";
  "flex-direction"?: "row" | "column";
  "justify-content"?: "flex-start" | "center" | "flex-end" | "space-between" | "space-around" | "space-evenly";

  "align-items"?: "flex-start" | "center" | "flex-end" | "start" | "end" | "stretch" | "baseline";
  "align-content"?: "flex-start" | "center" | "flex-end" | "stretch" | "space-between" | "space-around" | "space-evenly";
  "flex-wrap"?: "nowrap" | "wrap";
  gap?: number;
  "row-gap"?: number;
  "column-gap"?: number;
  padding?: number | [number, number, number, number];

  "grid-template-columns"?: number | TrackSize[];
  "grid-template-rows"?: number | TrackSize[];
  "grid-auto-flow"?: "row" | "column";

  masonry?: boolean;

  "columns-mode"?: "fixed" | "auto";
  "column-width-min"?: number;
}

export type LayoutGuideKind = "columns" | "rows" | "grid";

export type LayoutGuideAlign = "start" | "center" | "end" | "stretch";

export interface LayoutGuide {
  kind: LayoutGuideKind;

  count?: number;

  align?: LayoutGuideAlign;

  width?: number;

  height?: number;

  size?: number;

  gutter?: number;

  margin?: number;

  color?: string;

  visible?: boolean;
}

export interface LayoutGuideFields {
  layoutGuides?: LayoutGuide[];

  layoutGuideStyleId?: string;
}

export interface OverlapFields {
  overlap?: "allowed";
}

export type StyleBindingField = (typeof STYLE_BINDING_FIELDS)[number];

export interface LayoutCell {
  column?: number;
  row?: number;
  columnSpan?: number;
  rowSpan?: number;
}

export type SizeMode = "fixed" | "fit-content" | "max-content" | "fill";

export interface ElementSizing {

  width?: SizeMode;
  height?: Exclude<SizeMode, "max-content">;

  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;

  widthExpr?: string;
  heightExpr?: string;
  minWidthExpr?: string;
  maxWidthExpr?: string;
  minHeightExpr?: string;
  maxHeightExpr?: string;
}

export type ElementType =
  | "frame"
  | "component"
  | "componentSet"
  | "boolean"
  | "instance"
  | "text"
  | "rect"
  | "ellipse"
  | "polygon"
  | "star"
  | "path"
  | "line"
  | "arrow"
  | "video"
  | "code";

export type SlideTransition = "none" | "dissolve" | "push" | "slide" | "morph";

export type SlideEasing = "linear" | "ease-in" | "ease-out" | "ease-in-out";

export type SlideDirection = "left" | "right" | "up" | "down";

export interface SlideSpec {
  transition?: SlideTransition;
  durationMs?: number;
  easing?: SlideEasing;
  direction?: SlideDirection;
}

export interface SlideFrameSpec extends SlideSpec {

  skip?: boolean;
}

export type InteractionTrigger = (typeof INTERACTION_TRIGGERS)[number];
export type InteractionAction = (typeof INTERACTION_ACTIONS)[number];
export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number];
export type OverlayBackdrop = (typeof OVERLAY_BACKDROPS)[number];
export type OverlayCloseTrigger = (typeof OVERLAY_CLOSE_TRIGGERS)[number];

export interface OverlaySpec {
  position?: OverlayPosition;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  backdrop?: OverlayBackdrop;
  closeOn?: OverlayCloseTrigger[];
}

export interface Interaction extends SlideSpec {
  trigger?: InteractionTrigger;
  action: InteractionAction;
  frame?: string;
  url?: string;
  variant?: Record<string, string>;
  target?: string;
  overlay?: OverlaySpec;
  delayMs?: number;
  offset?: { x?: number; y?: number };
  description?: string;
}

export interface SlideHost {
  slide?: SlideFrameSpec;
}

export type ElementScrollBehavior = "scroll" | "fixed" | "sticky";

export type ElementStateName = "hover" | "pressed";

export interface ElementStateStyle {
  fills?: PaintStack;
  fillEnabled?: boolean;
  strokes?: Stroke[];
  effects?: Effect[];
  opacity?: number;
  blendMode?: BlendMode;
  borderRadius?: CornerRadius;
  borderRadiusY?: CornerRadius;
  cornerSmoothing?: number;
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  skewX?: number;
  skewY?: number;
  rotateX?: number;
  rotateY?: number;
  perspective?: number;
  offsetX?: number;
  offsetY?: number;
  scaleX?: number;
  scaleY?: number;
  sweep?: number;
  startAngle?: number;
  innerRadius?: number;
  gap?: number;
  sides?: number;
  points?: number;
  color?: string;
  style?: Partial<TextStyle>;
  fillStyleId?: string | null;
  strokeStyleId?: string | null;
  textStyleId?: string | null;
  effectStyleId?: string | null;
}

export interface ElementStateTransition {
  durationMs?: number;
  easing?: SlideEasing;
}

export interface BaseElement {
  id: string;
  type: ElementType;
  name?: string;
  scrollBehavior?: ElementScrollBehavior;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  offsetX?: number;
  offsetY?: number;
  scaleX?: number;
  scaleY?: number;

  skewX?: number;
  skewY?: number;

  rotateX?: number;

  rotateY?: number;

  perspective?: number;
  opacity?: number;
  sizing?: ElementSizing;
  borderRadiusY?: CornerRadius;
  borderRadiusExpr?: string;

  "flex-grow"?: number;
  position?: "absolute";

  "align-self"?: "flex-start" | "center" | "flex-end" | "stretch" | "baseline";

  margin?: number | [number, number, number, number];

  "grid-area"?: LayoutCell;
  visible?: boolean;
  locked?: boolean;
  blendMode?: BlendMode;
  fillEnabled?: boolean;
  fills?: PaintStack;
  fillStyleId?: string | null;
  strokes?: Stroke[];
  strokeStyleId?: string | null;
  isMask?: boolean;
  maskMode?: MaskMode;

  maskInvert?: boolean;
  effects?: Effect[];
  effectStyleId?: string | null;
  adjust?: ColorFilter;

  constraints?: LayoutConstraints;
  interactions?: Interaction[];
  hover?: ElementStateStyle;
  pressed?: ElementStateStyle;
  stateTransition?: ElementStateTransition;
  followParentState?: boolean;
  metadata?: Record<string, unknown>;
  tokenBindings?: Record<string, string>;

  themeMode?: string;

  numberMode?: string;
  __masterNodeId?: string;

  __instanceId?: string;

  __masterChain?: readonly string[];
}

export interface FrameElement extends BaseElement, SlideHost, AutoLayoutFields, LayoutGuideFields, OverlapFields {
  type: "frame";

  section?: boolean;
  children: DesignElement[];

  fills?: PaintStack;

  overflow?: Overflow;

  overflowX?: Overflow;
  overflowY?: Overflow;
  scrollX?: number;
  scrollY?: number;
  borderRadius?: CornerRadius;
  isThumbnail?: boolean;

  cornerSmoothing?: number;
}

export type OverridableProperty =
  | "content"
  | "style"

  | "spans"
  | "fills"
  | "strokes"
  | "effects"
  | "adjust"
  | "borderRadius"
  | "cornerSmoothing"
  | "blendMode"
  | "interactions"
  | "visible"
  | "opacity"

  | "fillEnabled"
  | "assetId"

  | "locked"

  | "overflow"

  | "componentId"

  | "fillStyleId"
  | "strokeStyleId"
  | "textStyleId"
  | "effectStyleId"

  | "tokenBindings"

  | "themeMode"

  | "numberMode"
  | "scrollX"
  | "scrollY"
  | "scrollBehavior"
  ;

export interface ComponentOverride {
  targetId: string;
  property: OverridableProperty;
  value: unknown;
}

export interface ComponentElement extends BaseElement, SlideHost, AutoLayoutFields, LayoutGuideFields, OverlapFields {
  type: "component";
  children: DesignElement[];
  fills?: PaintStack;
  overflow?: Overflow;
  overflowX?: Overflow;
  overflowY?: Overflow;
  scrollX?: number;
  scrollY?: number;
  borderRadius?: CornerRadius;
  cornerSmoothing?: number;

  setId?: string;

  variantProperties?: Record<string, string>;
}

export type BooleanOp = (typeof BOOLEAN_OPS)[number];

export interface BooleanElement extends BaseElement {
  type: "boolean";
  booleanOp: BooleanOp;
  children: DesignElement[];
  fills?: PaintStack;
  borderRadius?: number;
}

export interface ComponentSetElement extends BaseElement, SlideHost, AutoLayoutFields {
  type: "componentSet";
  children: DesignElement[];

  collapsed?: boolean;

  variantGroupProperties?: Record<string, string[]>;

  overflow?: undefined;
  scrollX?: number;
  scrollY?: number;
}

export interface InstanceElement extends BaseElement, SlideHost {
  type: "instance";
  componentId: string;
  overrides?: ComponentOverride[];
  borderRadius?: CornerRadius;
  cornerSmoothing?: number;

  overflow?: Overflow;
  overflowX?: Overflow;
  overflowY?: Overflow;
  scrollX?: number;
  scrollY?: number;

  sizeOverride?: true;

  instanceScale?: { x: number; y: number };
}

export interface TextElement extends BaseElement {
  type: "text";
  content: string;
  style: TextStyle;
  spans?: TextSpan[];
  textStyleId?: string | null;

  noSoftWrap?: boolean;

  outline?: {

    d: string;

    fillRule?: "nonzero" | "evenodd";
  };

  onPath?: {
    pathId: string;

    startOffset?: number;

    side?: "in" | "out";
  };
}

export interface VideoElement extends BaseElement {
  type: "video";
  assetId: string;
  autoplay?: boolean;
  loop?: boolean;
  muted?: boolean;
  controls?: boolean;
  posterAssetId?: string;
  borderRadius?: CornerRadius;
}

export type CodeLanguage = "tsx" | "html";

export type CodePropDef =
  | { name: string; label?: string; kind: "string"; default: string; multiline?: boolean }
  | { name: string; label?: string; kind: "number"; default: number; min?: number; max?: number; step?: number }
  | { name: string; label?: string; kind: "boolean"; default: boolean }
  | { name: string; label?: string; kind: "color"; default: string }
  | { name: string; label?: string; kind: "choice"; options: string[]; default: string };

export interface CodeModuleDef {
  id: string;
  name: string;
  lang: CodeLanguage;
  source: string;
  compiledJs?: string;
  compiledCss?: string;
  props?: CodePropDef[];
  allowNetwork?: boolean;
}

export interface CodeElement extends BaseElement, SlideHost {
  type: "code";
  codeId: string;
  props?: Record<string, string | number | boolean>;
  borderRadius?: CornerRadius;
  posterAssetId?: string;
  alwaysLive?: boolean;
}

export interface RectElement extends BaseElement {
  type: "rect";
  fills?: PaintStack;
  borderRadius?: CornerRadius;

  cornerSmoothing?: number;
}

export interface EllipseElement extends BaseElement {
  type: "ellipse";
  fills?: PaintStack;

  sweep?: number;

  innerRadius?: number;

  startAngle?: number;

  gap?: number;
}

export interface PolygonElement extends BaseElement {
  type: "polygon";
  sides: number;
  borderRadius?: number;
  cornerSmoothing?: number;
  fills?: PaintStack;
}

export interface StarElement extends BaseElement {
  type: "star";

  points: number;

  innerRadius?: number;
  borderRadius?: number;
  cornerSmoothing?: number;
  fills?: PaintStack;
}

export type HandleMirroring = "none" | "angle" | "all";

export type VertexStrokeCap = "butt" | "round" | "square" | "arrow-lines" | "arrow-triangle";

export type VertexStrokeJoin = "miter" | "round" | "bevel";

export interface VectorPt {
  x: number;
  y: number;
}

export interface VectorVertex {
  x: number;
  y: number;
  mirror?: HandleMirroring;
  cornerRadius?: number;
  strokeCap?: VertexStrokeCap;
  strokeJoin?: VertexStrokeJoin;
}

export interface VectorSegment {
  start: number;
  end: number;
  tangentStart?: VectorPt;
  tangentEnd?: VectorPt;
}

export interface VectorRegion {
  windingRule?: "nonzero" | "evenodd";
  loops: number[][];
  fills?: PaintStack;
}

export interface VectorNetwork {
  vertices: VectorVertex[];
  segments: VectorSegment[];
  regions?: VectorRegion[];
}

export interface PathElement extends BaseElement {
  type: "path";

  d?: string;
  network?: VectorNetwork;
  fills?: PaintStack;

  fillRule?: "nonzero" | "evenodd";
}

export interface LineElement extends BaseElement {
  type: "line";

  dx: number;
  dy: number;
  strokes: Stroke[];
}

export interface ArrowElement extends BaseElement {
  type: "arrow";

  dx: number;
  dy: number;
  strokes: Stroke[];

}

export type TextDecorationLine = "underline" | "line-through";

export type LineHeight = number | `${number}px`;

export type LetterSpacing = number | `${number}px` | `${number}em`;

export interface TextStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight?: number | "normal" | "bold";
  fontStyle?: "normal" | "italic";

  fontVariantNumeric?: "normal" | "tabular-nums";
  lineHeight?: LineHeight;
  letterSpacing?: LetterSpacing;
  align?: "left" | "center" | "right" | "justify";
  verticalAlign?: "top" | "middle" | "bottom";

  color?: string;

  textDecoration?: TextDecorationLine[];
  textTransform?: "none" | "uppercase" | "lowercase" | "capitalize";

  maxLines?: number;
  textOverflow?: "clip" | "ellipsis";

  textShadow?: string;
  tokenBindings?: Record<string, string>;
}

export interface TextSpan {
  text: string;
  style?: Partial<Pick<TextStyle, "fontFamily" | "fontSize" | "fontWeight" | "fontStyle" | "letterSpacing" | "color" | "textDecoration">>;
}

export type BlendMode =
  | "normal"
  | "darken"
  | "multiply"
  | "color-burn"
  | "lighten"
  | "screen"
  | "plus-lighter"
  | "color-dodge"
  | "overlay"
  | "soft-light"
  | "hard-light"
  | "difference"
  | "exclusion"
  | "hue"
  | "saturation"
  | "color"
  | "luminosity";

export type MaskMode = "alpha" | "luminance";

interface PaintCommon {
  blendMode?: BlendMode;

  opacity?: number;

  enabled?: boolean;

  tokenId?: string;
}

export interface GradientStop {
  color: string;
  offset: number;

  tokenId?: string;
}

export type PatternMotif = (typeof PATTERN_MOTIFS)[number];
export type PatternTileType = (typeof PATTERN_TILE_TYPES)[number];
export type PatternAlignment = (typeof PATTERN_ALIGNMENTS)[number];

export type PatternPaint = PaintCommon & {
  type: "pattern";
  motif: PatternMotif;

  tile: { width: number; height: number };

  scale?: number;

  spacing?: { x?: number; y?: number };

  tileType?: PatternTileType;
  alignment?: PatternAlignment;

  angle?: number;

  weight?: number;
  foreground: string;
  background?: string;
};

export type Paint =
  | (PaintCommon & { type: "solid"; color: string })
  | (PaintCommon & {
    type: "linear-gradient";
    from: string;
    to: string;
    angle: number;
    fromOffset?: number;
    toOffset?: number;
    stops?: GradientStop[];

    start?: { x: number; y: number };
    end?: { x: number; y: number };
  })
  | (PaintCommon & {
    type: "radial-gradient";

    from: string;

    to: string;
    fromOffset?: number;
    toOffset?: number;
    stops?: GradientStop[];

    center?: { x: number; y: number };

    radius?: number;

    rx?: number;
    ry?: number;

    angle?: number;
  })
  | (PaintCommon & {
    type: "angular-gradient";

    from: string;

    to: string;
    fromOffset?: number;
    toOffset?: number;
    stops?: GradientStop[];

    center?: { x: number; y: number };

    angle?: number;
  })
  | (PaintCommon & {
    type: "diamond-gradient";

    from: string;

    to: string;
    fromOffset?: number;
    toOffset?: number;
    stops?: GradientStop[];

    center?: { x: number; y: number };

    radius?: number;

    rx?: number;
    ry?: number;

    angle?: number;
  })
  | (PaintCommon & {
    type: "image";
    assetId: string;
    fit?: "cover" | "contain" | "fill" | "crop";

    adjust?: ColorFilter;
    focalPoint?: { x: number; y: number };

    crop?: ImageCrop;
  })
  | PatternPaint
  | ShaderPaint;

export type ShaderParamValue = number | string | [number, number];

export type ShaderInput =
  | { name: string; label?: string; kind: "number"; default: number; min?: number; max?: number; step?: number }
  | { name: string; label?: string; kind: "color"; default: string }
  | { name: string; label?: string; kind: "point"; default: [number, number] }
  | { name: string; label?: string; kind: "choice"; options: string[]; default: string };

export interface ShaderDef {
  id: string;
  name: string;
  kind: "fill";
  lang: "glsl";
  source: string;
  inputs?: ShaderInput[];
}

export type ShaderPaint = PaintCommon & {
  type: "shader";
  shader: string;
  params?: Record<string, ShaderParamValue>;
  seed?: number;
  time?: number;
  speed?: number;
};

export interface ImageCrop {
  x: number;
  y: number;
  scale: number;

  rotation?: number;
}

export type PaintStack = Paint[];

export type ImagePaint = Extract<Paint, { type: "image" }>;

export type StrokeSide = "all" | "top" | "right" | "bottom" | "left" | "custom";

export interface StrokeSideWeights {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface Stroke {
  color?: string;
  width: number;
  tokenId?: string;

  style?: "solid" | "dashed" | "dotted";
  align?: "inside" | "center" | "outside";

  cap?: "butt" | "round" | "square";

  join?: "miter" | "round" | "bevel";

  miterLimit?: number;

  dashArray?: number[];

  dashOffset?: number;
  enabled?: boolean;
  opacity?: number;

  paint?: Paint;
  side?: StrokeSide;
  sides?: StrokeSideWeights;
}

export interface LayoutConstraints {
  preserveAspectRatio?: boolean;
  horizontal?: "left" | "right" | "center" | "stretch" | "scale";
  vertical?: "top" | "bottom" | "center" | "stretch" | "scale";
}

export type StyleType = "paint" | "text" | "effect" | "stroke" | "layoutGuide";

export interface BaseStyle {
  id: string;
  name: string;
  description?: string;
  styleType: StyleType;
}

export interface PaintStyle extends BaseStyle {
  styleType: "paint";
  paints: PaintStack;
}

export interface TextStyleDeclaration {
  fontFamily: string;
  fontSize: number;
  fontWeight?: number | "normal" | "bold";
  fontStyle?: "normal" | "italic";
  lineHeight?: LineHeight;
  letterSpacing?: LetterSpacing;

  textDecoration?: TextDecorationLine[];
  textTransform?: "none" | "uppercase" | "lowercase" | "capitalize";

  tokenBindings?: Record<string, string>;
}

export interface TextStyleDefinition extends BaseStyle {
  styleType: "text";
  style: TextStyleDeclaration;
}

export interface EffectStyle extends BaseStyle {
  styleType: "effect";
  effects: Effect[];
}

export interface StrokeStyle extends BaseStyle {
  styleType: "stroke";
  strokes: Stroke[];
}

export type NumberTokenCategory = "spacing" | "radius" | "stroke" | "size" | "typography" | "effect";

export interface LayoutGuideStyle extends BaseStyle {
  styleType: "layoutGuide";
  guides: LayoutGuide[];
}

export type DesignStyle = PaintStyle | TextStyleDefinition | EffectStyle | StrokeStyle | LayoutGuideStyle;

export interface TokenAliasRef {
  ref: string;
}

export type ColorTokenValue = string | TokenAliasRef;
export type NumberTokenValue = number | TokenAliasRef;

export interface BaseToken {
  id: string;
  name: string;
  description?: string;

  modes?: Record<string, ColorTokenValue | NumberTokenValue>;
}

export interface ColorToken extends BaseToken {
  type: "color";

  value: ColorTokenValue;
  modes?: Record<string, ColorTokenValue>;
}

export interface NumberToken extends BaseToken {
  type: "number";

  value: NumberTokenValue;
  category?: NumberTokenCategory;
  modes?: Record<string, NumberTokenValue>;
}

export type DesignToken = ColorToken | NumberToken;

export interface AssetRef {
  id: string;
  name: string;
  uri: string;
  width?: number;
  height?: number;

  duration?: number;

  credit?: { name: string; url: string };
}
