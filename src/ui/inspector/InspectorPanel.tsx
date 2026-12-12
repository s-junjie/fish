import { useCallback, useRef, useState } from "preact/hooks";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import { setPickerOpen } from "../hooks/picker-focus";
import { useDismiss } from "../hooks/useDismiss";
import { memo } from "../memo";
import { tabClass } from "../panel-tabs-style";
import { AutoLayoutFields, BaseElement, DesignElement, DesignDocument, ElementType, HandleMirroring, InstanceElement, Paint, TextElement, VectorNetwork } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { layoutOf } from "../../core/dsl/layout-flat";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import {
  clearElementState,
  elementHasStateOverrides,
  resolveElementStateTransition,
  resolveInspectorElement,
  toggleFollowParentState,
  updateElementStateTransition,
  writeElementStatePatch,
  type ElementEditState
} from "../../core/prototype/element-states";
import { selectionParent } from "./selection-parent";
import type { InspectorTab } from "./inspector-tab";
import { ElementStateBar } from "./ElementStateBar";
import { ElementStateControl } from "./ElementStateControl";
import { NO_STATE_OVERRIDES, hasStateOverride, masterOf, stateOverrideKeys } from "./state-overrides";
import { BooleanOp } from "../../core/geometry/boolean-ops";
import type { VectorEditTool } from "../../core/tools";
import type { FramePreset } from "../../core/frame-presets";
import { AlignmentType } from "../../core/interactions/alignment";
import { childrenOf, isContainer, isSectionElement, mapElements } from "../../core/geometry/tree-ops";
import { editableIds } from "../../core/geometry/lock";
import { flattenElement } from "../../core/geometry/path-ops";
import { relayoutDocumentTree } from "../../core/compile";
import {
  DEFAULT_THEME,
  getDocumentModes,
  getDocumentNumberModes,
  getElementInheritedNumberMode,
  getElementInheritedTheme,
  setElementNumberMode,
  setElementThemeMode
} from "../../core/interactions/mode-ops";
import { styleTables } from "../../core/interactions/style-tables";
import { TransformSection } from "./TransformSection";
import { AutoLayoutSection } from "./AutoLayoutSection";
import { ShapeGeometrySection } from "./ShapeGeometrySection";
import { LayoutGuideSection } from "./LayoutGuideSection";
import { AppearanceSection } from "./AppearanceSection";
import { FillSection } from "./FillSection";
import { StrokeSection } from "./StrokeSection";
import { EffectsSection } from "./EffectsSection";
import { MaskSection } from "./MaskSection";
import type { ActiveTextRange } from "../hooks/useInlineEditing";
import { TypographySection } from "./TypographySection";
import { InteractionsSection } from "./InteractionsSection";
import { FlowSection } from "./FlowSection";
import { PrototypeBackgroundSection } from "./PrototypeBackgroundSection";
import { ExportSection } from "./ExportSection";
import { CanvasBackgroundSection } from "./CanvasBackgroundSection";
import { DesignSystemSection } from "./DesignSystemSection";
import { TokensTablePanel } from "../tokens/TokensTablePanel";
import { VectorSection } from "./VectorSection";
import { ComponentSection } from "./ComponentSection";
import { InstanceChildSection } from "./InstanceChildSection";
import { PathElement } from "../../core/dsl/types";
import { installFieldTabOrder } from "../field-tab-order";
import { installInspectorActivityWatcher } from "../hooks/inspector-activity";
import { useMutate } from "./mutate-channel";
import { SelectedColorsStrip } from "../SelectedColorsStrip";
import { ScaleSection } from "./ScaleSection";
import { SlideSection } from "./SlideSection";
import { FramePresetList } from "./FramePresetList";
import { VideoSection } from "./VideoSection";
import { HtmlEmbedSection } from "./HtmlEmbedSection";
import { BooleanSection } from "./BooleanSection";
import { ScaleAnchor, DEFAULT_SCALE_ANCHOR } from "../../core/interactions/scale-ops";
import { t } from "../../i18n";
import { TITLE_BAR_HEIGHT } from "../toolbar/titlebar-layout";
import {
  Contrast,
  SquaresUnite,
  SquaresSubtract,
  SquaresIntersect,
  SquaresExclude,
  ChevronDown,
  SwatchBook,
  Check
} from "lucide-react";
import { MENU_ITEM_CLASS, MENU_ITEM_ON_CLASS, MENU_SURFACE_CLASS } from "../menu-style";
import { ROW_DENSE_CLASS } from "../row-style";

const MENU_GROUP_LABEL_CLASS = "px-2.5 pt-1 pb-1 text-micro uppercase text-ink-muted";

const NO_ANCHORS = new Set<number>();
const noop = () => { };

export interface InspectorPanelProps {
  hidden?: boolean;
  doc: DesignDocument;
  setDoc: (updater: (d: DesignDocument) => DesignDocument) => void;
  docRef: { current: DesignDocument };
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  selectedElements: DesignElement[];
  primarySelected: DesignElement | null;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
  is4Corners: boolean;
  onToggle4Corners: (val: boolean) => void;
  showMorphLines?: boolean;
  onToggleMorphLines?: (val: boolean) => void;
  onHoverMorphPair?: (id: string | null) => void;
  onAlign: (type: AlignmentType) => void;
  onSelectByColor?: (ids: string[]) => void;
isScaleToolActive?: boolean;
isFrameToolActive?: boolean;
onCreateFramePreset?: (preset: FramePreset) => void;
  scaleAnchor?: ScaleAnchor;
  onScaleAnchorChange?: (anchor: ScaleAnchor) => void;
scaleReference?: { width: number; height: number } | null;
  onLeaveScaleTool?: () => void;
  onBooleanAction: (op: BooleanOp) => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
onLocateComponent?: (componentId: string) => void;
onHint?: (message: string) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  canvasContainerRef: { current: HTMLDivElement | null };
  editingPathElement?: PathElement | null;
  selectedVertexIds?: Set<number>;
  selectedRegionIdxs?: Set<number>;
  onSelectOnlyVertex?: (idx: number) => void;
  vectorTool?: VectorEditTool;
  onVectorToolChange?: (tool: VectorEditTool) => void;
  onCommitNetwork?: (net: VectorNetwork, transient?: boolean) => void;
  onJoinSelection?: () => void;
  onSetMirrorMode?: (vIdx: number, mode: HandleMirroring) => void;
  onExitPathEdit?: (forceExit?: boolean) => void;
activeTextSelection?: ActiveTextRange | null;
  editingState?: ElementEditState;
  onChangeEditingState?: (state: ElementEditState) => void;
}

function InspectorPanelBase({
  hidden = false,
  doc,
  setDoc,
  docRef,
  tab,
  onTabChange,
  selectedElements,
  primarySelected,
  selectedIds,
  setSelectedIds,
  multiBounds,
  is4Corners,
  onToggle4Corners,
  showMorphLines = true,
  onToggleMorphLines,
  onHoverMorphPair,
  onAlign,
  onSelectByColor,
  isScaleToolActive = false,
  isFrameToolActive = false,
  onCreateFramePreset,
  scaleAnchor = DEFAULT_SCALE_ANCHOR,
  onScaleAnchorChange,
  scaleReference = null,
  onLeaveScaleTool,
  onBooleanAction,
  onCommitSnapshot,
  onLocateComponent,
  onHint,
  onDragStart,
  onDragEnd,
  canvasContainerRef,
  editingPathElement,
  selectedVertexIds,
  selectedRegionIdxs,
  onSelectOnlyVertex,
  vectorTool = "move",
  onVectorToolChange = noop,
  onCommitNetwork,
  onJoinSelection,
  onSetMirrorMode,
  onExitPathEdit,
  activeTextSelection,
  editingState = "default",
  onChangeEditingState
}: InspectorPanelProps) {
  const [booleanMenuOpen, setBooleanMenuOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const booleanTriggerRef = useRef<HTMLButtonElement>(null);
  const booleanMenuRef = useRef<HTMLDivElement>(null);
  const themeTriggerRef = useRef<HTMLButtonElement>(null);
  const themeMenuRef = useRef<HTMLDivElement>(null);
  const closeBooleanMenu = useCallback(() => setBooleanMenuOpen(false), []);
  const closeThemeMenu = useCallback(() => setThemeMenuOpen(false), []);
  const booleanMenuHost = useRefEffect<HTMLDivElement>((el) => {
    booleanMenuRef.current = el;
    setPickerOpen(true);
    return () => setPickerOpen(false);
  });
  const themeMenuHost = useRefEffect<HTMLDivElement>((el) => {
    themeMenuRef.current = el;
    setPickerOpen(true);
    return () => setPickerOpen(false);
  });
  const booleanDismissHost = useDismiss(closeBooleanMenu, booleanMenuRef, booleanTriggerRef);
  const themeDismissHost = useDismiss(closeThemeMenu, themeMenuRef, themeTriggerRef);
const [tokensTableOpen, setTokensTableOpen] = useState(false);
  const [transformMore, setTransformMore] = useState<{ anchor: HTMLElement; key: string } | null>(null);

  installFieldTabOrder();
  installInspectorActivityWatcher();
  const onMutate = useMutate();

const hasNestedColors = selectedElements.some(
    (el) => childrenOf(el).length > 0 || el.type === "instance"
  );

const isInstanceChild = Boolean(primarySelected?.__instanceId);

const isComponentSet = primarySelected?.type === "componentSet";
  const canEditElementState = !isComponentSet && !isInstanceChild && !editingPathElement && selectedElements.length > 0 && Boolean(onChangeEditingState);
  const activeState: ElementEditState = canEditElementState && tab === "design" ? editingState : "default";
  const changeTab = (next: InspectorTab) => {
    if (onChangeEditingState) onChangeEditingState("default");
    onTabChange(next);
  };

  const stateDisplayElements = selectedElements.map((el) => resolveInspectorElement(el, activeState, docRef.current));
  const displaySelected = stateDisplayElements[0] ?? primarySelected;

  const stateMutate =
    activeState === "default"
      ? onMutate
      : (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) =>
        onMutate(
          (el) =>
            writeElementStatePatch(
              el,
              activeState,
              updater,
              el.type === "instance" ? findMasterComponent(docRef.current, (el as InstanceElement).componentId) : null
            ),
          commitImmediately
        );

  const primaryMaster =
    primarySelected?.type === "instance"
      ? findMasterComponent(docRef.current, (primarySelected as InstanceElement).componentId)
      : null;
const hoverOverridden = selectedElements.some((el) => elementHasStateOverrides(el, "hover", masterOf(docRef.current, el)));
  const pressedOverridden = selectedElements.some((el) => elementHasStateOverrides(el, "pressed", masterOf(docRef.current, el)));
  const activeTransition = primarySelected ? resolveElementStateTransition(primarySelected, primaryMaster) : { durationMs: 150, easing: "ease-out" as const };
  const overriddenKeys =
    activeState === "default"
      ? NO_STATE_OVERRIDES
      : stateOverrideKeys(selectedElements, activeState, docRef.current);
  const activeStateHasOwnOverrides =
    activeState !== "default" &&
    selectedElements.some((el) => {
      const own = el as unknown as Record<string, unknown>;
      const style = own[activeState] as Record<string, unknown> | undefined;
      return Boolean(
        (style && Object.keys(style).length > 0) ||
        own.stateTransition ||
        own.followParentState === true
      );
    });
  const canFollowParent =
    canEditElementState &&
    activeState !== "default" &&
    selectedElements.every((el) => Boolean(selectionParent(docRef.current, el)));
  const followParent =
    canFollowParent &&
    selectedElements.every((el) => (el as BaseElement).followParentState === true);

  const selectionKey = multiBounds
    ? selectedElements.map((e) => e.id).sort().join(",")
    : primarySelected?.id;

  const transformMoreKey = `${selectionKey ?? ""}:${activeState}`;
  const activeTransformMoreAnchor =
    transformMore && transformMore.key === transformMoreKey ? transformMore.anchor : null;
  const toggleTransformMore = (anchor: HTMLElement | null) => {
    if (!anchor) {
      setTransformMore(null);
      return;
    }
    setTransformMore((prev) =>
      prev && prev.key === transformMoreKey && prev.anchor === anchor
        ? null
        : { anchor, key: transformMoreKey }
    );
  };

  const hasContainerSelection = selectedElements.some((el) => isContainer(el) || el.type === "instance");
  const docModes = getDocumentModes(docRef.current);
  const inheritedThemeId = primarySelected
    ? getElementInheritedTheme(docRef.current, primarySelected.id)
    : DEFAULT_THEME;
  const inheritedModeName = docModes.find((m) => m.id === inheritedThemeId)?.name || inheritedThemeId;
  const currentThemeMode = primarySelected?.themeMode;

const docNumberModes = getDocumentNumberModes(docRef.current);
  const inheritedNumberModeId = primarySelected
    ? getElementInheritedNumberMode(docRef.current, primarySelected.id)
    : DEFAULT_THEME;
  const inheritedNumberModeName =
    docNumberModes.find((m) => m.id === inheritedNumberModeId)?.name || inheritedNumberModeId;
  const currentNumberMode = primarySelected?.numberMode;
  const currentThemeModeName =
    docModes.find((m) => m.id === currentThemeMode)?.name || currentThemeMode;
  const currentNumberModeName =
    docNumberModes.find((m) => m.id === currentNumberMode)?.name || currentNumberMode;
const colorModeSummary = currentThemeModeName || t("tokens.inheritedTheme", { name: inheritedModeName });
  const numberModeSummary =
    currentNumberModeName || t("tokens.inheritedTheme", { name: inheritedNumberModeName });
  const showsColorModes = docModes.length > 1;
  const showsNumberModes = docNumberModes.length > 1;
  const showsModeMenu = hasContainerSelection && (showsColorModes || showsNumberModes);
  const bothAxes = showsColorModes && showsNumberModes;

  const setAxisMode = (axis: "color" | "number", mode: string | undefined) => {
    const currentDoc = docRef.current;
    const tables = styleTables(currentDoc);
    onMutate((el) => {
      if (!isContainer(el) && el.type !== "instance") return el;
      const inheritedTheme = getElementInheritedTheme(currentDoc, el.id);
      const inheritedNumberMode = getElementInheritedNumberMode(currentDoc, el.id);
      return axis === "color"
        ? setElementThemeMode(el, mode, tables, inheritedTheme, inheritedNumberMode)
        : setElementNumberMode(el, mode, tables, inheritedTheme, inheritedNumberMode);
    }, true);
    setThemeMenuOpen(false);
  };

  const renderAxisItems = (
    axis: "color" | "number",
    modes: typeof docModes,
    inheritedId: string,
    current: string | undefined
  ) => {
    const inheritedName = modes.find((m) => m.id === inheritedId)?.name || inheritedId;
    return (
      <>
        <button
          type="button"
          onClick={() => setAxisMode(axis, undefined)}
          className={`flex items-center justify-between w-full ${MENU_ITEM_CLASS} ${!current ? MENU_ITEM_ON_CLASS : ""
            }`}
        >
          <span className="truncate">{t("tokens.inheritedTheme", { name: inheritedName })}</span>
          {!current && <Check size={12} className="shrink-0 ml-1 text-brand group-hover:text-brand-ink" />}
        </button>

        {modes.map((mode) => {
          const isSelected = current === mode.id;
          return (
            <button
              key={mode.id}
              type="button"
              onClick={() => setAxisMode(axis, mode.id)}
              className={`flex items-center justify-between w-full ${MENU_ITEM_CLASS} ${isSelected ? MENU_ITEM_ON_CLASS : ""
                }`}
            >
              <span className="truncate">{mode.name}</span>
              {isSelected && <Check size={12} className="shrink-0 ml-1 text-brand group-hover:text-brand-ink" />}
            </button>
          );
        })}
      </>
    );
  };

  return (
    <div
      data-ui-panel="right"
      data-field-tab-scope="inspector"
      data-inspector-activity="true"
      style={{ top: TITLE_BAR_HEIGHT }}
      className={`absolute right-0 bottom-0 w-72 bg-panel border-l border-rule flex flex-col z-20 shrink-0 text-ui overflow-hidden transition-transform duration-slide ease-slide ${hidden ? "translate-x-full" : "translate-x-0"
        }`}
    >
      <div className="h-10 px-2.5 border-b border-rule flex items-stretch gap-1 pt-2 shrink-0 bg-panel">
        <button
          type="button"
          data-testid="inspector-tab-design"
          onClick={() => changeTab("design")}
          title={t("properties.tabDesign")}
          className={tabClass(tab === "design")}
        >
          {t("properties.tabDesign")}
        </button>
        <button
          type="button"
          data-testid="inspector-tab-prototype"
          onClick={() => changeTab("prototype")}
          title={t("prototype.tab")}
          className={tabClass(tab === "prototype")}
        >
          {t("prototype.tab")}
        </button>
      </div>

      {tab === "design" && selectedElements.length > 0 && (
        <>
          <div className="h-9 px-3 border-b border-rule flex items-center justify-between gap-1.5 shrink-0 bg-panel">
            <span className="text-row font-semibold text-ink truncate min-w-0 flex-1">
              {selectedElements.length > 1
                ? t("properties.selectedCount", { n: selectedElements.length })
                : primarySelected
                  ? primarySelected.name || primarySelected.type
                  : ""}
            </span>

            <div className={ROW_DENSE_CLASS}>
              {canEditElementState && (
                <ElementStateControl
                  state={activeState}
                  overridden={hoverOverridden || pressedOverridden}
                  onChange={(val) => onChangeEditingState?.(val)}
                />
              )}

              <button
                onClick={() => {
                  const cur = !!primarySelected?.isMask;
                  onMutate((el) => ({ ...el, isMask: !cur }), true);
                }}
                className={`p-1.5 rounded-ctl transition-colors ${primarySelected?.isMask
                  ? "bg-brand-wash text-brand"
                  : "hover:bg-raised text-ink-dim hover:text-ink"
                  }`}
                title={primarySelected?.isMask ? t("mask.remove") : t("mask.use")}
              >
                <Contrast size={14} />
              </button>

              {selectedElements.length >= 2 && (
                <div className="relative">
                  <button
                    ref={booleanTriggerRef}
                    onClick={() => setBooleanMenuOpen((prev) => !prev)}
                    className="flex items-center gap-0.5 p-1.5 hover:bg-raised text-ink-dim hover:text-ink rounded-ctl transition-colors"
                    title={t("boolean.label")}
                    aria-label={t("boolean.label")}
                  >
                    <SquaresUnite size={14} />
                    <ChevronDown size={10} />
                  </button>

                  {booleanMenuOpen && (
                    <div
                      ref={mergeRefs(booleanMenuHost, booleanDismissHost)}
                      className={`absolute right-0 top-8 ${MENU_SURFACE_CLASS}`}
                    >
                      <button
                        onClick={() => {
                          onBooleanAction("union");
                          setBooleanMenuOpen(false);
                        }}
                        className={MENU_ITEM_CLASS}
                      >
                        <SquaresUnite size={13} />
                        <span>{t("boolean.union")}</span>
                      </button>
                      <button
                        onClick={() => {
                          onBooleanAction("subtract");
                          setBooleanMenuOpen(false);
                        }}
                        className={MENU_ITEM_CLASS}
                      >
                        <SquaresSubtract size={13} />
                        <span>{t("boolean.subtract")}</span>
                      </button>
                      <button
                        onClick={() => {
                          onBooleanAction("intersect");
                          setBooleanMenuOpen(false);
                        }}
                        className={MENU_ITEM_CLASS}
                      >
                        <SquaresIntersect size={13} />
                        <span>{t("boolean.intersect")}</span>
                      </button>
                      <button
                        onClick={() => {
                          onBooleanAction("exclude");
                          setBooleanMenuOpen(false);
                        }}
                        className={MENU_ITEM_CLASS}
                      >
                        <SquaresExclude size={13} />
                        <span>{t("boolean.exclude")}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {showsModeMenu && (
                <div className="relative">
                  <button
                    ref={themeTriggerRef}
                    type="button"
                    data-testid="container-theme-toggle"
                    onClick={() => setThemeMenuOpen((prev) => !prev)}
                    className={`p-1.5 rounded-ctl transition-colors ${currentThemeMode || currentNumberMode
                      ? "bg-brand-wash text-brand"
                      : "hover:bg-raised text-ink-dim hover:text-ink"
                      }`}
                    title={
                      bothAxes
                        ? `${t("tokens.colorMode")}: ${colorModeSummary} · ${t("tokens.numberMode")}: ${numberModeSummary}`
                        : showsColorModes
                          ? `${t("tokens.colorMode")}: ${colorModeSummary}`
                          : `${t("tokens.numberMode")}: ${numberModeSummary}`
                    }
                    aria-label={t("tokens.themeMode")}
                  >
                    <SwatchBook size={14} />
                  </button>

                  {themeMenuOpen && (
                    <div
                      ref={mergeRefs(themeMenuHost, themeDismissHost)}
                      className={`absolute right-0 top-8 z-40 ${MENU_SURFACE_CLASS}`}
                    >
                      {showsColorModes && (
                        <>
                          {bothAxes && (
                            <div className={MENU_GROUP_LABEL_CLASS}>{t("tokens.colorMode")}</div>
                          )}
                          {renderAxisItems("color", docModes, inheritedThemeId, currentThemeMode)}
                        </>
                      )}
                      {bothAxes && <div className="my-1 border-t border-rule" />}
                      {showsNumberModes && (
                        <>
                          {bothAxes && (
                            <div className={MENU_GROUP_LABEL_CLASS}>{t("tokens.numberMode")}</div>
                          )}
                          {renderAxisItems("number", docNumberModes, inheritedNumberModeId, currentNumberMode)}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          {canEditElementState && activeState !== "default" && (
            <ElementStateBar
              state={activeState}
              durationMs={activeTransition.durationMs}
              easing={activeTransition.easing}
            hasOverrides={activeStateHasOwnOverrides}
            hoverOverridden={hoverOverridden}
            pressedOverridden={pressedOverridden}
            canFollowParent={canFollowParent}
            onChangeState={(next) => onChangeEditingState?.(next)}
              followParent={followParent}
              onToggleFollowParent={() => onMutate(toggleFollowParentState, true)}
              onUpdateTransition={(patch, discrete) =>
                onMutate((el) => updateElementStateTransition(el, patch), discrete)
              }
              onReset={() => onMutate((el) => clearElementState(el, activeState), true)}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
            />
          )}
        </>
      )}

      {tab === "prototype" ? (
        <div className="px-3 pt-1 pb-4 flex-1 overflow-y-auto space-y-2">
          <PrototypeBackgroundSection
            doc={doc}
            setDoc={setDoc}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
          />

          <FlowSection doc={doc} setDoc={setDoc} />

          {selectedElements.length > 0 && (
            <>
              <SlideSection
                primarySelected={primarySelected}
                doc={doc}
                onMutate={onMutate}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                showMorphLines={showMorphLines}
                onToggleMorphLines={onToggleMorphLines}
                onHoverPair={onHoverMorphPair}
                onSelectLayer={(id) => setSelectedIds(new Set([id]))}
              />

              <InteractionsSection
                elements={selectedElements}
                primarySelected={primarySelected}
                doc={doc}
                onMutate={onMutate}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
              />
            </>
          )}
        </div>
      ) : (
        <div className="px-3 pt-1 pb-4 flex-1 overflow-y-auto space-y-2">
          {isScaleToolActive && (
            <ScaleSection
              selectedElements={selectedElements}
              docRef={docRef}
              anchor={scaleAnchor}
              onAnchorChange={(next) => onScaleAnchorChange?.(next)}
              onClose={() => onLeaveScaleTool?.()}
              reference={scaleReference}
              onCommitSnapshot={onCommitSnapshot}
              setDoc={setDoc}
              onHint={onHint}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
            />
          )}

          {isFrameToolActive && onCreateFramePreset ? (
<FramePresetList onCreate={onCreateFramePreset} />
          ) : selectedElements.length > 0 ? (
            <>
              <MaskSection elements={stateDisplayElements} primarySelected={displaySelected} onMutate={onMutate} />

              {!editingPathElement &&
                activeState === "default" &&
                primarySelected &&
                !isSectionElement(primarySelected) && (
                <div data-inspector-section="component">
                  {primarySelected && isInstanceChild && (
                    <InstanceChildSection
                      primarySelected={primarySelected}
                      docRef={docRef}
                      onCommitSnapshot={onCommitSnapshot}
                      setSelectedIds={setSelectedIds}
                      onLocateComponent={onLocateComponent}
                      onHint={onHint}
                    />
                  )}

                  {primarySelected && !isInstanceChild && (
                    <ComponentSection
                      primarySelected={primarySelected}
                      selectedElements={selectedElements}
                      docRef={docRef}
                      onCommitSnapshot={onCommitSnapshot}
                      setSelectedIds={setSelectedIds}
                      onLocateComponent={onLocateComponent}
                      onHint={onHint}
                    />
                  )}
                </div>
              )}

              {primarySelected?.type === "video" && activeState === "default" && (
                <VideoSection
                  primarySelected={displaySelected ?? primarySelected}
                  docRef={docRef}
                  onMutate={onMutate}
                  onCommitSnapshot={onCommitSnapshot}
                />
              )}

              {primarySelected?.type === "html" && activeState === "default" && (
                <HtmlEmbedSection primarySelected={displaySelected ?? primarySelected} doc={doc} onMutate={onMutate} />
              )}

              {editingPathElement && (
                <VectorSection
                  pathElement={editingPathElement}
                  selectedVertexIds={selectedVertexIds ?? NO_ANCHORS}
                  onSelectOnlyVertex={onSelectOnlyVertex ?? noop}
                  vectorTool={vectorTool}
                  onVectorToolChange={onVectorToolChange}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  onCommitNetwork={onCommitNetwork ?? noop}
                  onJoinSelection={onJoinSelection ?? noop}
                  onSetMirrorMode={onSetMirrorMode ?? noop}
                  onSetFillRule={(rule) => {
                    onMutate((el) => {
                      if (el.type !== "path") return el;
                      const p = el as PathElement;
                      const regions = p.network?.regions?.map((r) => ({ ...r, windingRule: rule }));
                      return {
                        ...p,
                        fillRule: rule,
                        ...(p.network ? { network: { ...p.network, ...(regions ? { regions } : {}) } } : {})
                      };
                    }, true);
                  }}
                  onExitPathEdit={onExitPathEdit ?? noop}
                />
              )}

              {!editingPathElement && activeState === "default" && (
                <BooleanSection
                  elements={selectedElements}
                  docRef={docRef}
                  onCommitSnapshot={onCommitSnapshot}
                />
              )}

              {!editingPathElement && (
                <TransformSection
                  key={`transform:${selectionKey}`}
                  primarySelected={displaySelected}
                  selectedElements={stateDisplayElements}
                  selectedIds={selectedIds}
                  docRef={docRef}
                  multiBounds={multiBounds}
                  onAlign={onAlign}
                  onMutate={stateMutate}
                  onCommitSnapshot={onCommitSnapshot}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  locked={isInstanceChild}
                  layoutLocked={activeState !== "default"}
                  stateModified={hasStateOverride(overriddenKeys, "transform")}
                  moreAnchor={activeTransformMoreAnchor}
                  onToggleMore={toggleTransformMore}
                />
              )}

              {activeState !== "default" && !isComponentSet && !editingPathElement && (
                <ShapeGeometrySection
                  elements={stateDisplayElements}
                  showPolygonSides
                  stateModified={hasStateOverride(overriddenKeys, "shape")}
                  onMutate={stateMutate}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                />
              )}

              {activeState === "default" && (
                <AutoLayoutSection
                  key={`layout:${selectionKey}`}
                  primarySelected={primarySelected}
                  selectedElements={selectedElements}
                  doc={doc}
                  docRef={docRef}
                  showSize={!editingPathElement && !isScaleToolActive && (!isComponentSet || Boolean(layoutOf(primarySelected as AutoLayoutFields)))}
                  multiBounds={multiBounds}
                  onMutate={onMutate}
                  onCommitSnapshot={onCommitSnapshot}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  onOpenTransformMore={toggleTransformMore}
                />
              )}

              {!isComponentSet && (
                <AppearanceSection
                  elements={stateDisplayElements}
                  primarySelected={displaySelected}
                  doc={doc}
                  docRef={docRef}
                  showCorners={!editingPathElement}
                  is4Corners={is4Corners}
                  onToggle4Corners={onToggle4Corners}
                  onMutate={stateMutate}
                  onCommitSnapshot={onCommitSnapshot}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  stateModified={hasStateOverride(overriddenKeys, "appearance")}
                />
              )}

              {!isComponentSet && (() => {
                const regions = editingPathElement?.network?.regions;
                const regionIdxs =
                  editingPathElement && regions && selectedRegionIdxs && selectedRegionIdxs.size > 0
                    ? [...selectedRegionIdxs].filter((idx) => idx >= 0 && idx < regions.length)
                    : [];
                const editingRegion = regionIdxs.length > 0 && editingPathElement && regions;
                const fillElements = editingRegion
                  ? regionIdxs.map((idx) => ({
                      ...editingPathElement,
                      fills: regions[idx].fills ?? editingPathElement.fills ?? []
                    }))
                  : stateDisplayElements;
                const fillPrimary = editingRegion ? fillElements[0] : displaySelected;
                const fillMutate = editingRegion
                  ? (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => {
                      const net = editingPathElement!.network!;
                      const idSet = new Set(regionIdxs);
                      const nextRegions = (net.regions ?? []).map((r, idx) => {
                        if (!idSet.has(idx)) return r;
                        const proxy = {
                          ...editingPathElement!,
                          fills: r.fills ?? editingPathElement!.fills ?? []
                        };
                        const updated = updater(proxy) as PathElement;
                        return { ...r, fills: (updated.fills ?? []) as Paint[] };
                      });
                      onCommitNetwork?.({ ...net, regions: nextRegions }, !commitImmediately);
                    }
                  : stateMutate;
                return (
                  <FillSection
                    key={`fill:${displaySelected?.id ?? ""}:${editingRegion ? regionIdxs.join(",") : ""}`}
                    elements={fillElements}
                    primarySelected={fillPrimary}
                    activeSelection={activeTextSelection}
                    docRef={docRef}
                    onMutate={fillMutate}
                    onCommitSnapshot={onCommitSnapshot}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                    onHint={onHint}
                    stateModified={hasStateOverride(overriddenKeys, "fills")}
                    editingState={activeState}
                  />
                );
              })()}

              {!isComponentSet && (
                <StrokeSection
                  key={`stroke:${displaySelected?.id ?? ""}`}
                  elements={stateDisplayElements}
                  primarySelected={displaySelected}
                  docRef={docRef}
                  onMutate={stateMutate}
                  onCommitSnapshot={onCommitSnapshot}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  stateModified={hasStateOverride(overriddenKeys, "stroke")}
                  editingState={activeState}
                />
              )}

              {!isComponentSet && (
                <EffectsSection
                  elements={stateDisplayElements}
                  primarySelected={displaySelected}
                  docRef={docRef}
                  onMutate={stateMutate}
                  onCommitSnapshot={onCommitSnapshot}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  stateModified={hasStateOverride(overriddenKeys, "effects")}
                  editingState={activeState}
                />
              )}

              {(selectedElements.length > 1 || hasNestedColors) && !isComponentSet && activeState === "default" && (
                <SelectedColorsStrip
                  elements={selectedElements}
                  docRef={docRef}
                  onSelectByColor={onSelectByColor}
                  onWrite={(nextDoc, discrete) =>
                    discrete === false ? setDoc(() => nextDoc) : onCommitSnapshot(nextDoc)
                  }
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                />
              )}

              {primarySelected?.type === "text" && (
                <TypographySection
                  textElement={(displaySelected ?? primarySelected) as TextElement}
                  elements={stateDisplayElements}
                  activeSelection={activeState === "default" ? activeTextSelection : null}
                  docRef={docRef}
                  onMutate={stateMutate}
                  onCommitSnapshot={onCommitSnapshot}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  stateEditing={activeState !== "default"}
                  stateModified={hasStateOverride(overriddenKeys, "typography")}
                  editingState={activeState}
                />
              )}

              {activeState === "default" && (
                <LayoutGuideSection
                  primarySelected={primarySelected}
                  doc={doc}
                  docRef={docRef}
                  onMutate={onMutate}
                  onCommitSnapshot={onCommitSnapshot}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                />
              )}

              {!isInstanceChild && activeState === "default" && (
                <ExportSection
                  doc={doc}
                  docRef={docRef}
                  canvasContainerRef={canvasContainerRef}
                  selectedElements={selectedElements}
                />
              )}
            </>
          ) : (
            <>
              <CanvasBackgroundSection
                doc={doc}
                setDoc={setDoc}
                docRef={docRef}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
              />
              <DesignSystemSection
                doc={doc}
                docRef={docRef}
                commitSnapshot={onCommitSnapshot}
                isTableOpen={tokensTableOpen}
                onToggleTable={() => setTokensTableOpen((prev) => !prev)}
              />
            </>
          )}
        </div>
      )}

      <TokensTablePanel
        doc={doc}
        docRef={docRef}
        commitSnapshot={onCommitSnapshot}
        setDoc={setDoc}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        isOpen={tokensTableOpen}
        onClose={() => setTokensTableOpen(false)}
      />

    </div>
  );
}

export function inspectorPanelPropsEqual(
  prev: InspectorPanelProps,
  next: InspectorPanelProps
): boolean {
  return (
    prev.hidden === next.hidden &&
    prev.doc === next.doc &&
    prev.tab === next.tab &&
    prev.selectedElements === next.selectedElements &&
    prev.primarySelected === next.primarySelected &&
    prev.selectedIds === next.selectedIds &&
    prev.multiBounds === next.multiBounds &&
    prev.is4Corners === next.is4Corners &&
    prev.showMorphLines === next.showMorphLines &&
    prev.isScaleToolActive === next.isScaleToolActive &&
    prev.isFrameToolActive === next.isFrameToolActive &&
    prev.onCreateFramePreset === next.onCreateFramePreset &&
    prev.scaleAnchor === next.scaleAnchor &&
    prev.scaleReference === next.scaleReference &&
    prev.vectorTool === next.vectorTool &&
    prev.editingPathElement === next.editingPathElement &&
    prev.selectedVertexIds === next.selectedVertexIds &&
    prev.selectedRegionIdxs === next.selectedRegionIdxs &&
    prev.activeTextSelection === next.activeTextSelection &&
    prev.editingState === next.editingState
  );
}

export const InspectorPanel = memo(InspectorPanelBase, inspectorPanelPropsEqual);

