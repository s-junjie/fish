import { memo } from "preact/compat";
import { useState, useRef } from "preact/hooks";
import {
  Blocks,
  ChevronDown,
  Code2,
  Frame,
  Hand,
  Image as ImageIcon,
  MousePointer2,
  Scaling,
  Type
} from "lucide-react";
import { SectionMark } from "../SectionMark";
import { t } from "../../i18n";
import type { NavToolType, ShapeToolType, ToolType } from "../../core/tools";
import {
  CHROME_BAR_CLASS,
  CHROME_CARET_CLASS,
  CHROME_ICON,
  CHROME_SEPARATOR_CLASS,
  CHROME_SLOT_CLASS,
  CHROME_STATE_ARMED,
  CHROME_STATE_IDLE,
  CHROME_STATE_OPEN
} from "../chrome-style";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import { useSignalValue } from "../hooks/useSignalValue";
import { MODIFIED_DOT_CLASS } from "../modified-dot";
import { availablePluginUpdates, pluginList, refreshPluginCatalog } from "../../core/plugins/store";
import { activePluginId } from "../plugins/plugin-runtime";
import {
  DEFAULT_RIGHT_WIDTH,
  leftPanelOpen,
  leftPanelPlacement,
  leftPanelWidth,
  rightPanelOpen,
  rightPanelPlacement
} from "../workspace-state";
import { ImageUrlPopover } from "./ImageUrlPopover";
import { ResourcesPopover } from "./ResourcesPopover";
import {
  FrameMenu,
  MediaMenu,
  NavMenu,
  SHAPE_TOOLS,
  ShapeMenu,
  TextMenu,
  type DockMenu,
  type TextMenuItem
} from "./dock-menus";
import {
  MediaKey,
  MediaFileKey,
  MediaUrlKey,
  MEDIA_INPUTS,
  pickMediaFile
} from "./media-picker";

function navTitle(activeTool: ToolType, navTool: NavToolType): string {
  if (activeTool === "scale") return t("scale.title") + " — " + t("scale.leaveHint");
  return navTool === "select" ? t("toolbar.move") : t("toolbar.hand");
}

interface BottomToolbarProps {
  hidden?: boolean;
  activeTool: ToolType;
  setActiveTool: (tool: ToolType) => void;
  currentNavTool: NavToolType;
  setCurrentNavTool: (tool: NavToolType) => void;
  currentShapeTool: ShapeToolType;
  setCurrentShapeTool: (tool: ShapeToolType) => void;
  isCanvasPanning: boolean;
  setHintMessage: (msg: string) => void;
  onImageFileSelect?: (file: File) => void;
  onImageUrlSelect?: (url: string, signal?: AbortSignal) => Promise<void> | void;
  onVideoFileSelect?: (file: File) => void;
  onVideoUrlSelect?: (url: string, signal?: AbortSignal) => Promise<void> | void;
  onEmbedUrlSelect?: (url: string, signal?: AbortSignal) => Promise<void> | void;
  onNewCodeComponent?: () => void;
  onSetScaleTool?: () => void;
  onOpenPlugin?: (pluginId: string) => void;
  onExitPathEdit?: () => void;
}

export const BottomToolbar = memo(function BottomToolbar({
  hidden = false,
  activeTool,
  setActiveTool,
  currentNavTool,
  setCurrentNavTool,
  currentShapeTool,
  setCurrentShapeTool,
  isCanvasPanning,
  setHintMessage,
  onImageFileSelect,
  onImageUrlSelect,
  onVideoFileSelect,
  onVideoUrlSelect,
  onEmbedUrlSelect,
  onNewCodeComponent,
  onSetScaleTool,
  onOpenPlugin,
  onExitPathEdit
}: BottomToolbarProps) {
  const [openMenu, setOpenMenu] = useState<DockMenu | null>(null);
  const activePlugin = useSignalValue(activePluginId);
  const prevActivePluginRef = useRef<string | null>(activePlugin);
  if (activePlugin !== prevActivePluginRef.current) {
    prevActivePluginRef.current = activePlugin;
    if (activePlugin && openMenu !== null) setOpenMenu(null);
  }
  const pickerHost = usePickerFocus();
  const [mediaPopover, setMediaPopover] = useState<MediaUrlKey | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);

  const navMenuRef = useRef<HTMLDivElement>(null);
  const navAnchorRef = useRef<HTMLDivElement>(null);
  const frameMenuRef = useRef<HTMLDivElement>(null);
  const frameAnchorRef = useRef<HTMLDivElement>(null);
  const shapeMenuRef = useRef<HTMLDivElement>(null);
  const shapeAnchorRef = useRef<HTMLDivElement>(null);
  const textMenuRef = useRef<HTMLDivElement>(null);
  const textAnchorRef = useRef<HTMLDivElement>(null);
  const mediaMenuRef = useRef<HTMLDivElement>(null);
  const mediaAnchorRef = useRef<HTMLDivElement>(null);
  const resourcesAnchorRef = useRef<HTMLDivElement>(null);
  const pluginSnapshot = useSignalValue(pluginList);
  const pluginUpdates = useSignalValue(availablePluginUpdates);
  const hasInstalledPlugins = pluginSnapshot.ready && pluginSnapshot.items.length > 0;
  const resourcesUpdateCheckHost = useRefEffect<HTMLButtonElement>(() => {
    if (hasInstalledPlugins) void refreshPluginCatalog();
  }, [hasInstalledPlugins]);
  const resourcesTitle =
    pluginUpdates.length > 0
      ? t("toolbar.resourcesUpdate", { count: pluginUpdates.length })
      : t("toolbar.resources");

  const closeMenus = () => setOpenMenu(null);
  const toggleMenu = (name: DockMenu) => setOpenMenu((prev) => (prev === name ? null : name));

  const navMenuHost = useDismiss(closeMenus, navMenuRef, navAnchorRef);
  const frameMenuHost = useDismiss(closeMenus, frameMenuRef, frameAnchorRef);
  const shapeMenuHost = useDismiss(closeMenus, shapeMenuRef, shapeAnchorRef);
  const textMenuHost = useDismiss(closeMenus, textMenuRef, textAnchorRef);
  const mediaMenuHost = useDismiss(closeMenus, mediaMenuRef, mediaAnchorRef);

  const fileInputs: Record<MediaFileKey, { current: HTMLInputElement | null }> = {
    image: imageFileInputRef,
    video: videoFileInputRef
  };

  const mediaFileSinks: Record<MediaFileKey, ((file: File) => void) | undefined> = {
    image: onImageFileSelect,
    video: onVideoFileSelect ?? onImageFileSelect
  };

  const mediaUrlSinks: Record<MediaUrlKey, (value: string, signal?: AbortSignal) => Promise<void> | void> = {
    image: (url, signal) => onImageUrlSelect?.(url, signal),
    video: (url, signal) => onVideoUrlSelect?.(url, signal),
    embed: (url, signal) => onEmbedUrlSelect?.(url, signal)
  };

  const mediaPopoverProps: Record<MediaUrlKey, { title: string; placeholder: string; errorMessage: string; multiline?: boolean }> = {
    image: {
      title: t("toolbar.insertImageUrl"),
      placeholder: t("toolbar.imageUrlPlaceholder"),
      errorMessage: t("toolbar.imageUrlError")
    },
    video: {
      title: t("toolbar.insertVideoUrl"),
      placeholder: t("toolbar.videoUrlPlaceholder"),
      errorMessage: t("toolbar.videoUrlError")
    },
    embed: {
      title: t("toolbar.insertEmbedUrl"),
      placeholder: t("toolbar.embedUrlPlaceholder"),
      errorMessage: t("toolbar.embedUrlError"),
      multiline: true
    }
  };

  const selectTool = (tool: ToolType) => {
    onExitPathEdit?.();
    setActiveTool(tool);
  };

  const triggerScaleTool = () => {
    onExitPathEdit?.();
    onSetScaleTool?.();
  };

  const runMedia = (item: { kind: "file" | "url"; key: MediaUrlKey }) => {
    onExitPathEdit?.();
    if (item.kind === "file") {
      const fileKey = item.key as MediaFileKey;
      const sink = mediaFileSinks[fileKey];
      if (sink) {
        pickMediaFile(fileKey, fileInputs[fileKey].current, sink);
      } else {
        fileInputs[fileKey].current?.click();
      }
      setTimeout(closeMenus, 0);
      return;
    }
    closeMenus();
    setMediaPopover(item.key as MediaUrlKey);
  };

  const runTextItem = (item: TextMenuItem) => {
    closeMenus();
    selectTool(item.tool);
    if (item.tool === "text-on-path") {
      setHintMessage("Click any shape on canvas to attach text to its path.");
    }
  };

  const isNavActive = activeTool === "select" || activeTool === "hand" || activeTool === "scale" || isCanvasPanning;
  const isFrameActive = activeTool === "frame" || activeTool === "section";
  const ActiveFrameIcon = activeTool === "section" ? SectionMark : Frame;
  const isShapeActive = activeTool === currentShapeTool;
  const isTextActive = activeTool === "text";
  const ShapeIcon = SHAPE_TOOLS.find((s) => s.tool === currentShapeTool)?.Icon;
  const activeMediaPopover = mediaPopover ? mediaPopoverProps[mediaPopover] : null;

  const leftOpen = useSignalValue(leftPanelOpen);
  const leftPlacement = useSignalValue(leftPanelPlacement);
  const leftW = useSignalValue(leftPanelWidth);
  const rightOpen = useSignalValue(rightPanelOpen);
  const rightPlacement = useSignalValue(rightPanelPlacement);
  const dockLeftOffset = leftOpen && leftPlacement === "docked" ? leftW : 0;
  const dockRightOffset = rightOpen && rightPlacement === "docked" ? DEFAULT_RIGHT_WIDTH : 0;
  const dockCenter = `calc(${dockLeftOffset}px + (100vw - ${dockLeftOffset + dockRightOffset}px) / 2)`;
  const navShortcut = currentNavTool === "select" ? "V" : "H";

  return (
    <div
      data-ui-panel="dock"
      role="toolbar"
      aria-label={t("toolbar.dock")}
      style={{ left: dockCenter }}
      className={`fixed bottom-3 -translate-x-1/2 z-40 ${CHROME_BAR_CLASS} transition-[left,transform,opacity] duration-slide ease-slide ${
        hidden ? "translate-y-4 opacity-0 pointer-events-none" : "translate-y-0 opacity-100"
      }`}
    >
      <div ref={navAnchorRef} className="relative flex items-center">
        <button
          type="button"
          onClick={() => (activeTool === "scale" ? triggerScaleTool() : selectTool(currentNavTool))}
          data-nav-tool="true"
          data-nav-icon={activeTool === "scale" ? "scale" : currentNavTool}
          title={`${navTitle(activeTool, currentNavTool)}${activeTool !== "scale" ? ` (${navShortcut})` : ""}`}
          className={`${CHROME_SLOT_CLASS} ${isNavActive ? CHROME_STATE_ARMED : CHROME_STATE_IDLE}`}
          aria-label={navTitle(activeTool, currentNavTool)}
        >
          {activeTool === "scale" ? <Scaling size={CHROME_ICON} /> : currentNavTool === "select" ? <MousePointer2 size={CHROME_ICON} /> : <Hand size={CHROME_ICON} />}
        </button>
        <button
          type="button"
          data-nav-caret="true"
          onClick={() => toggleMenu("nav")}
          title={t("toolbar.navMenu")}
          aria-label={t("toolbar.navMenu")}
          aria-expanded={openMenu === "nav"}
          className={`${CHROME_CARET_CLASS} ${openMenu === "nav" ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <ChevronDown size={11} />
        </button>

        {openMenu === "nav" && (
          <NavMenu
            hostRef={mergeRefs(navMenuHost, pickerHost)}
            activeTool={activeTool}
            onPick={(tool) => {
              setCurrentNavTool(tool);
              selectTool(tool);
              closeMenus();
            }}
            onScale={() => {
              triggerScaleTool();
              closeMenus();
            }}
          />
        )}
      </div>

      <div className={CHROME_SEPARATOR_CLASS} />

      <div ref={frameAnchorRef} className="relative flex items-center">
        <button
          type="button"
          data-tool="frame"
          onClick={() => selectTool("frame")}
          title={`${activeTool === "section" ? t("toolbar.section") : t("toolbar.frame")} (${activeTool === "section" ? "S" : "F"})`}
          className={`${CHROME_SLOT_CLASS} ${isFrameActive ? CHROME_STATE_ARMED : CHROME_STATE_IDLE}`}
          aria-label={activeTool === "section" ? t("toolbar.section") : t("toolbar.frame")}
        >
          <ActiveFrameIcon size={CHROME_ICON} />
        </button>
        <button
          type="button"
          data-frame-caret="true"
          onClick={() => toggleMenu("frame")}
          title={t("toolbar.frameMenu")}
          aria-label={t("toolbar.frameMenu")}
          aria-expanded={openMenu === "frame"}
          className={`${CHROME_CARET_CLASS} ${openMenu === "frame" ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <ChevronDown size={11} />
        </button>

        {openMenu === "frame" && (
          <FrameMenu
            hostRef={mergeRefs(frameMenuHost, pickerHost)}
            activeTool={activeTool}
            onPick={(tool) => {
              selectTool(tool);
              closeMenus();
            }}
          />
        )}
      </div>

      <div ref={shapeAnchorRef} className="relative flex items-center">
        <button
          type="button"
          data-tool="shape"
          onClick={() => selectTool(currentShapeTool)}
          title={`${t("toolbar.shapeTool")} (R)`}
          className={`${CHROME_SLOT_CLASS} ${isShapeActive ? CHROME_STATE_ARMED : CHROME_STATE_IDLE}`}
          aria-label={t("toolbar.shapeTool")}
        >
          {ShapeIcon && <ShapeIcon size={CHROME_ICON} />}
        </button>
        <button
          type="button"
          data-shape-caret="true"
          onClick={() => toggleMenu("shape")}
          title={t("toolbar.shapeMenu")}
          aria-label={t("toolbar.shapeMenu")}
          aria-expanded={openMenu === "shape"}
          className={`${CHROME_CARET_CLASS} ${openMenu === "shape" ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <ChevronDown size={11} />
        </button>

        {openMenu === "shape" && (
          <ShapeMenu
            hostRef={mergeRefs(shapeMenuHost, pickerHost)}
            onPick={(tool) => {
              setCurrentShapeTool(tool);
              selectTool(tool);
              closeMenus();
            }}
          />
        )}
      </div>

      <div ref={textAnchorRef} className="relative flex items-center">
        <button
          type="button"
          onClick={() => selectTool("text")}
          title={`${t("toolbar.text")} (T)`}
          className={`${CHROME_SLOT_CLASS} ${isTextActive ? CHROME_STATE_ARMED : CHROME_STATE_IDLE}`}
          aria-label={t("toolbar.text")}
        >
          <Type size={CHROME_ICON} />
        </button>
        <button
          type="button"
          onClick={() => toggleMenu("text")}
          title={t("toolbar.textMenu")}
          aria-label={t("toolbar.textMenu")}
          aria-expanded={openMenu === "text"}
          className={`${CHROME_CARET_CLASS} ${openMenu === "text" ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <ChevronDown size={11} />
        </button>

        {openMenu === "text" && (
          <TextMenu
            hostRef={mergeRefs(textMenuHost, pickerHost)}
            activeTool={activeTool}
            onPick={runTextItem}
          />
        )}
      </div>

      <div ref={mediaAnchorRef} className="relative flex items-center">
        <button
          type="button"
          onClick={() => toggleMenu("media")}
          title={t("toolbar.media")}
          aria-label={t("toolbar.media")}
          aria-expanded={openMenu === "media"}
          className={`${CHROME_SLOT_CLASS} ${openMenu === "media" ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <ImageIcon size={CHROME_ICON} />
        </button>

        {openMenu === "media" && (
          <MediaMenu hostRef={mergeRefs(mediaMenuHost, pickerHost)} onPick={runMedia} />
        )}

        {activeMediaPopover && (
          <ImageUrlPopover
            title={activeMediaPopover.title}
            placeholder={activeMediaPopover.placeholder}
            errorMessage={activeMediaPopover.errorMessage}
            multiline={activeMediaPopover.multiline}
            onSubmit={async (value, signal) => {
              await mediaUrlSinks[mediaPopover as MediaUrlKey](value, signal);
            }}
            onClose={() => setMediaPopover(null)}
          />
        )}
      </div>

      {onNewCodeComponent && (
        <button
          type="button"
          data-tool="code"
          onClick={() => {
            closeMenus();
            onExitPathEdit?.();
            onNewCodeComponent();
          }}
          title={t("code.newComponent")}
          aria-label={t("code.newComponent")}
          className={`${CHROME_SLOT_CLASS} ${CHROME_STATE_IDLE}`}
        >
          <Code2 size={CHROME_ICON} />
        </button>
      )}

      <div className={CHROME_SEPARATOR_CLASS} />

      <div ref={resourcesAnchorRef} className="relative flex items-center">
        <button
          ref={resourcesUpdateCheckHost}
          type="button"
          data-tool="resources"
          onClick={() => toggleMenu("resources")}
          title={resourcesTitle}
          aria-label={resourcesTitle}
          aria-expanded={openMenu === "resources"}
          className={`relative ${CHROME_SLOT_CLASS} ${openMenu === "resources" ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
        >
          <Blocks size={CHROME_ICON} />
          {pluginUpdates.length > 0 && (
            <span
              aria-hidden="true"
              data-plugin-update-dot="true"
              className={`${MODIFIED_DOT_CLASS} right-1 top-1`}
            />
          )}
        </button>

        {openMenu === "resources" && (
          <ResourcesPopover
            anchorRef={resourcesAnchorRef}
            onClose={closeMenus}
            onOpenPlugin={(pluginId) => {
              onExitPathEdit?.();
              onOpenPlugin?.(pluginId);
              closeMenus();
            }}
          />
        )}
      </div>

      <div>
        {MEDIA_INPUTS.map(({ key, accept }) => (
          <input
            key={key}
            ref={fileInputs[key]}
            type="file"
            name={`media-file-${key}`}
            accept={accept}
            className="hidden"
            onChange={(e) => {
              const files = (e.currentTarget as HTMLInputElement).files;
              if (files && files[0]) mediaFileSinks[key]?.(files[0]);
              (e.currentTarget as HTMLInputElement).value = "";
            }}
          />
        ))}
      </div>

    </div>
  );
});
