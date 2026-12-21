import { useMemo, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import {
  DesignDocument,
  DesignStyle,
  EffectStyle,
  LayoutGuide,
  LayoutGuideStyle,
  Paint,
  PaintStyle,
  Stroke,
  StrokeStyle,
  StyleType,
  TextStyle,
  TextStyleDeclaration,
  TextStyleDefinition,
  Effect
} from "../../core/dsl/types";
import {
  createPaintStyle,
  createStrokeStyle,
  createTextStyle,
  createEffectStyle,
  createLayoutGuideStyle
} from "../../core/interactions/style-ops";
import { t } from "../../i18n";
import { createEffect } from "../EffectRows";
import { StyleListView } from "./StyleListView";
import { StyleEditorView } from "./StyleEditorView";
import { EffectTypeMenu } from "./EffectTypeMenu";
import { paintImageUri } from "./paint-preview";
import { loadImageFromFile } from "../../core/interactions/image-loader";
import { NEW_SOLID, DEFAULT_TEXT_STYLE, DEFAULT_STROKE_ROW } from "./style-draft-defaults";
import { toTextStyleDeclaration } from "../../core/dsl/text-style-declarations";
import { createId } from "../../core/id";
import { useStylePreview } from "./style-preview-channel";
import { ColorPanel } from "../ColorPanel";
import {
  useAnchoredPosition,
  placementStyle,
  sidePanelCompute
} from "../hooks/useAnchoredPosition";
import { useDismiss } from "../hooks/useDismiss";
import { useDraftHistory } from "../hooks/useDraftHistory";
import { setPickerOpen, usePickerFocus } from "../hooks/picker-focus";
import { focusOnMount, mergeRefs, useLiveRef, useRefEffect } from "../hooks/lifecycle";
import { POPOVER_SURFACE_CLASS } from "../menu-style";

export const POPOVER_WIDTH = 260;

function draft<T>(value: T): T {
  return structuredClone(value);
}

function declarationOf(style: TextStyle | TextStyleDeclaration): TextStyleDeclaration {
  return toTextStyleDeclaration(style as TextStyle).declaration;
}

export interface CurrentSelectionPreview {
  type: StyleType;
  elementId?: string;
  elementIds?: string[];
  paints?: Paint[];
  strokes?: Stroke[];
  textStyle?: TextStyle;
  effects?: Effect[];
  guides?: LayoutGuide[];
}

const DEFAULT_STYLE_NAME: Record<string, string> = {
  paint: "New fill style",
  stroke: "New stroke style",
  text: "New text style",
  effect: "New effect style",
  layoutGuide: "New layout guide style"
};

const STYLE_ID_PREFIX: Record<StyleType, string> = {
  paint: "style_paint",
  stroke: "style_stroke",
  text: "style_text",
  effect: "style_effect",
  layoutGuide: "style_guide"
};

interface StyleDraft {
  paints: Paint[];
  strokes: Stroke[];
  textStyle: TextStyleDeclaration;
  effects: Effect[];
  guides: LayoutGuide[];
}

function seedDrafts(
  styleType: StyleType,
  editTarget: DesignStyle | null,
  current: CurrentSelectionPreview | undefined
): StyleDraft {
  const defaults: StyleDraft = {
    paints: current?.paints?.length ? draft(current.paints) : [draft(NEW_SOLID)],
    strokes: current?.strokes?.length ? draft(current.strokes) : [draft(DEFAULT_STROKE_ROW)],
    textStyle: declarationOf(draft(current?.textStyle ?? DEFAULT_TEXT_STYLE)),
    effects: styleType === "text" ? [] : current?.effects?.length ? draft(current.effects) : [createEffect("drop-shadow")],
    guides: current?.guides?.length ? draft(current.guides) : [{ kind: "grid", size: 8 }]
  };
  if (!editTarget) return defaults;
  if (editTarget.styleType === "paint" && (editTarget as PaintStyle).paints?.length) defaults.paints = draft((editTarget as PaintStyle).paints);
  else if (editTarget.styleType === "stroke" && (editTarget as StrokeStyle).strokes?.length) defaults.strokes = draft((editTarget as StrokeStyle).strokes);
  else if (editTarget.styleType === "layoutGuide" && (editTarget as LayoutGuideStyle).guides?.length) {
    defaults.guides = draft((editTarget as LayoutGuideStyle).guides);
  } else if (editTarget.styleType === "text") {
    defaults.textStyle = draft((editTarget as TextStyleDefinition).style);
  } else if (editTarget.styleType === "effect" && (editTarget as EffectStyle).effects?.length) defaults.effects = draft((editTarget as EffectStyle).effects);
  return defaults;
}

function buildSavedStyle(
  styleType: StyleType,
  styleId: string,
  name: string,
  drafts: StyleDraft
): DesignStyle {
  const style =
    styleType === "paint"
      ? createPaintStyle(name, drafts.paints.length ? drafts.paints : [draft(NEW_SOLID)])
      : styleType === "stroke"
        ? createStrokeStyle(name, drafts.strokes.length ? drafts.strokes : [draft(DEFAULT_STROKE_ROW)])
        : styleType === "text"
          ? createTextStyle(name, drafts.textStyle)
          : styleType === "layoutGuide"
            ? createLayoutGuideStyle(name, drafts.guides)
            : createEffectStyle(name, drafts.effects);
  (style as any).id = styleId;
  return style;
}

export interface StylePickerPopoverProps {
  styleType: StyleType;
  boundStyleId?: string;
  availableStyles: DesignStyle[];
  anchorRef: { current: HTMLElement | null };
  currentSelection?: CurrentSelectionPreview;
  initialMode?: "list" | "create";
  initialEditStyle?: DesignStyle | null;
  onSelectStyle: (style: DesignStyle) => void;
  onDetachStyle?: () => void;
  onSaveStyle?: (style: DesignStyle) => void;
  onCommitSnapshot?: (newDoc: DesignDocument) => void;
  onCreateNew?: () => void;
  onEditStyle?: (style: DesignStyle) => void;
  onClose: () => void;
  doc?: DesignDocument;
  docRef?: { current: DesignDocument };
  showPreview?: boolean;
}

export function StylePickerPopover({
  styleType,
  boundStyleId,
  availableStyles,
  anchorRef,
  currentSelection,
  initialMode = "list",
  initialEditStyle,
  onSelectStyle,
  onDetachStyle,
  onSaveStyle,
  onCommitSnapshot,
  onCreateNew,
  onEditStyle,
  onClose,
  doc,
  docRef,
  showPreview = true
}: StylePickerPopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const editTarget = initialEditStyle ?? null;
  const preview = useStylePreview();

  const [viewMode, setViewMode] = useState<"list" | "create">(
    editTarget || initialMode === "create" ? "create" : "list"
  );
  const [filterText, setFilterText] = useState("");
  const [editingStyleId, setEditingStyleId] = useState<string | null>(editTarget?.id ?? null);
  const {
    value: editorDraft,
    set: setEditorDraft,
    startGesture: startDraftGesture,
    endGesture: endDraftGesture,
    reset: resetEditorDraft,
    undoHost
  } = useDraftHistory(
    () => ({
      name: editTarget?.name ?? "",
      description: editTarget?.description ?? "",
      drafts: seedDrafts(styleType, editTarget, currentSelection)
    }),
    {
      active: viewMode === "create",
      onHistoryChange: (next) => pushPreviewRef.current(next)
    }
  );
  const { name: createName, description: createDescription, drafts } = editorDraft;
  const setCreateName = (next: string) => {
    touchedRef.current = true;
    setEditorDraft((cur) => ({ ...cur, name: next }), true);
    pushPreview({ ...editorDraft, name: next });
  };
  const setCreateDescription = (next: string) => {
    touchedRef.current = true;
    setEditorDraft((cur) => ({ ...cur, description: next }), true);
    pushPreview({ ...editorDraft, description: next });
  };
  const draftIdRef = useRef<string>(editTarget?.id ?? createId(STYLE_ID_PREFIX[styleType]));
  const touchedRef = useRef(false);
  const [effectMenuAnchor, setEffectMenuAnchor] = useState<HTMLElement | null>(null);
  const [activePaintPicker, setActivePaintPicker] = useState<{ index: number; anchor: HTMLElement } | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const focusedOnceRef = useRef(false);
  const nameHost = useRefEffect<HTMLInputElement>((el) => {
    nameInputRef.current = el;
    if (focusedOnceRef.current) return;
    focusedOnceRef.current = true;
    focusOnMount(el);
  });
  const previewLive = useLiveRef(preview);
  const pushPreviewRef = useRef<(state: { name: string; description: string; drafts: StyleDraft }) => void>(
    () => {}
  );
  const panelHost = useRefEffect<HTMLDivElement>((el) => {
    panelRef.current = el;
    setPickerOpen(true);
    return () => {
      setPickerOpen(false);
      previewLive.current.discard();
    };
  });

  const pos = useAnchoredPosition({
    anchorRef,
    panelRef,
    deps: [viewMode],
    compute: sidePanelCompute(POPOVER_WIDTH, 320, null)
  });

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dismissHost = useDismiss(() => {
      if (effectMenuAnchor) setEffectMenuAnchor(null);
      else if (activePaintPicker) setActivePaintPicker(null);
      else closeRef.current();
    }, panelRef, anchorRef, ["[data-color-panel]", "[data-font-panel]", "[data-font-trigger]", "[data-effect-menu]"]);

  const filteredStyles = useMemo(
    () =>
      availableStyles.filter((s) => {
        if (s.styleType !== styleType) return false;
        if (!filterText) return true;
        const q = filterText.toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          Boolean(s.description?.toLowerCase().includes(q))
        );
      }),
    [availableStyles, styleType, filterText]
  );

  const setDrafts = (updater: (cur: StyleDraft) => StyleDraft, discrete = true) => {
    touchedRef.current = true;
    const next = updater(drafts);
    setEditorDraft((cur) => ({ ...cur, drafts: next }), discrete);
    pushPreview({ ...editorDraft, drafts: next });
  };

  const previewElementIds = useMemo(
    () =>
      currentSelection?.elementIds ??
      (currentSelection?.elementId ? [currentSelection.elementId] : []),
    [currentSelection?.elementIds, currentSelection?.elementId]
  );

  const styleDraftOf = (state: { name: string; description: string; drafts: StyleDraft }): DesignStyle => {
    const finalName = state.name.trim() || DEFAULT_STYLE_NAME[styleType];
    const style = buildSavedStyle(styleType, draftIdRef.current, finalName, state.drafts);
    if (state.description.trim()) style.description = state.description.trim();
    return style;
  };

  const pushPreview = (state: { name: string; description: string; drafts: StyleDraft }) => {
    if (viewMode !== "create" || !touchedRef.current) return;
    preview.preview(styleDraftOf(state), previewElementIds);
  };
  pushPreviewRef.current = pushPreview;

  const startCreateMode = () => {
    if (!onSaveStyle && onCreateNew) {
      onCreateNew();
      onClose();
      return;
    }
    preview.discard();
    draftIdRef.current = createId(STYLE_ID_PREFIX[styleType]);
    setEditingStyleId(null);
    resetEditorDraft({
      name: "",
      description: "",
      drafts: seedDrafts(styleType, null, currentSelection)
    });
    touchedRef.current = false;
    setViewMode("create");
  };

  const startEditMode = (style: DesignStyle) => {
    preview.discard();
    draftIdRef.current = style.id;
    setEditingStyleId(style.id);
    resetEditorDraft({
      name: style.name,
      description: style.description || "",
      drafts: seedDrafts(styleType, style, currentSelection)
    });
    touchedRef.current = false;
    setViewMode("create");
  };

  const handleCreateSubmit = (e?: Event) => {
    e?.preventDefault();

    if (styleType === "layoutGuide") {
      const wanted = JSON.stringify(drafts.guides);
      const twin = availableStyles.find(
        (s) => s.styleType === "layoutGuide" && JSON.stringify((s as LayoutGuideStyle).guides) === wanted
      );
      if (twin) {
        preview.discard();
        onSelectStyle(twin);
        onClose();
        return;
      }
    }

    const saved = styleDraftOf(editorDraft);
    preview.discard();
    onSaveStyle?.(saved);
    onClose();
  };

  const uploadImageIntoDraft = async (file: File) => {
    if (!activePaintPicker) return;
    const index = activePaintPicker.index;
    try {
      const { asset } = await loadImageFromFile(file, 0, 0, file.name);
      preview.discard();
      const live = docRef?.current ?? doc;
      if (live && !(live.assets ?? []).some((a) => a.id === asset.id)) {
        onCommitSnapshot?.({ ...live, assets: [...(live.assets ?? []), asset] });
      }
      setDrafts((cur) => {
        const paints = [...cur.paints];
        const curPaint = paints[index];
        paints[index] =
          curPaint && curPaint.type === "image"
            ? { ...curPaint, assetId: asset.id }
            : ({ type: "image", assetId: asset.id, fit: "cover" } as Paint);
        return { ...cur, paints };
      });
    } catch (err) {
      console.error("Failed to add image asset:", err);
    }
  };

  const commitDraftTokenEdit = (nextDoc: DesignDocument) => {
    preview.discard();
    onCommitSnapshot?.(nextDoc);
  };

  return createPortal(
    <div
      ref={mergeRefs(panelHost, dismissHost, undoHost)}
      role="dialog"
      data-host-popover="true"
      data-field-tab-scope="style-picker"
      data-inspector-activity="true"

      style={placementStyle(pos, POPOVER_WIDTH)}
      className={`fixed px-2.5 py-3 flex flex-col text-ui select-none max-h-[85vh] overflow-y-auto ${POPOVER_SURFACE_CLASS}`}
    >
      {viewMode === "list" ? (
        <StyleListView
          styleType={styleType}
          boundStyleId={boundStyleId}
          styles={filteredStyles}
          filterText={filterText}
          imageUri={paintImageUri(doc ?? docRef?.current)}
          onFilterChange={setFilterText}
          onSelectStyle={(s) => {
            onSelectStyle(s);
            onClose();
          }}
          onEdit={(s) => (onEditStyle ? onEditStyle(s) : startEditMode(s))}
          onDetachStyle={onDetachStyle}
          onCreate={startCreateMode}
          onClose={onClose}
        />
      ) : (
        <StyleEditorView
          styleType={styleType}
          doc={doc ?? docRef?.current}
          docRef={docRef}
          name={createName}
          description={createDescription}
          drafts={drafts}
          setDrafts={setDrafts}
          onDragStart={startDraftGesture}
          onDragEnd={endDraftGesture}
          editing={!!editingStyleId}
          nameInputRef={nameHost}
          activePaintPicker={activePaintPicker}
          setActivePaintPicker={setActivePaintPicker}
          effectMenuAnchor={effectMenuAnchor}
          setEffectMenuAnchor={setEffectMenuAnchor}
          onNameChange={setCreateName}
          onDescriptionChange={setCreateDescription}
          onSubmit={handleCreateSubmit}
          showPreview={showPreview}
          onCommitSnapshot={commitDraftTokenEdit}
          onCancel={() => {
            preview.discard();
            touchedRef.current = false;
            if (initialMode === "create" || editTarget) onClose();
            else setViewMode("list");
          }}
        />
      )}

      {activePaintPicker && drafts.paints[activePaintPicker.index] && (
        <ColorPanel
          title={t("paint.fill")}
          paint={drafts.paints[activePaintPicker.index]}
          anchor={activePaintPicker.anchor}
          doc={doc ?? docRef?.current}
          docRef={docRef}
          tokenBindable
          assets={doc?.assets ?? docRef?.current?.assets}
          onUploadImage={uploadImageIntoDraft}
          onGestureStart={startDraftGesture}
          onGestureEnd={endDraftGesture}
          onChange={(next, discrete) =>
            setDrafts((cur) => {
              const updated = [...cur.paints];
              updated[activePaintPicker.index] = next;
              return { ...cur, paints: updated };
            }, discrete)
          }
          onClose={() => setActivePaintPicker(null)}
        />
      )}

      {effectMenuAnchor && (
        <EffectTypeMenu
          anchor={effectMenuAnchor}
          onPick={(kind) => {
            setDrafts((cur) => ({ ...cur, effects: [...cur.effects, createEffect(kind)] }));
            setEffectMenuAnchor(null);
          }}
          onClose={() => setEffectMenuAnchor(null)}
        />
      )}
    </div>,
    document.body
  );
}
