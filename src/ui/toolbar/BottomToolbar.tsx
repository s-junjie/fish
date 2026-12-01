import { memo } from "preact/compat";
import { useState, useRef } from "preact/hooks";
import { Fragment } from "preact";
import type { ComponentType } from "preact";
import {
  MousePointer2,
  Hand,
  Square,
  Circle,
  Minus,
  Frame,
  Type,
  ChevronDown,
  MoveUpRight,
  Hexagon,
  Star,
  Spline,
  Image as ImageIcon,
  Video as VideoIcon,
  Scaling,
  Link2,
  Code,
  ClipboardPaste,
  FileInput,
  Blocks,
  MessageSquare
} from "lucide-react";
import { SectionMark } from "../SectionMark";
import { t } from "../../i18n";
import type { NavToolType, ShapeToolType, ToolType } from "../../core/tools";
import { Button } from "../Button";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_ON_CLASS,
  MENU_SEPARATOR_CLASS,
  MENU_SHORTCUT_CLASS,
  MENU_SURFACE_CLASS
} from "../menu-style";

import { ImageUrlPopover } from "./ImageUrlPopover";
import { ResourcesPopover } from "./ResourcesPopover";
import { ROW_CLASS } from "../row-style";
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
  onHtmlFileSelect?: (file: File) => void;
  onHtmlUrlSelect?: (url: string, signal?: AbortSignal) => Promise<void> | void;
  onHtmlCodeSelect?: (code: string) => Promise<void> | void;
  onHtmlImportSelect?: (file: File) => void;
  onFigmaImportSelect?: (file: File) => void;
  onSetScaleTool?: () => void;
  onOpenPlugin?: (pluginId: string) => void;
  onExitPathEdit?: () => void;
}

const DOCK_SLOT_CLASS = "flex-none flex items-center justify-center h-[27px] w-[27px] rounded-dock-ctl";

type DockIcon = ComponentType<{ size?: number; strokeWidth?: number }>;

type DockMenu = "nav" | "frame" | "shape" | "text" | "media" | "resources";

const SHAPE_TOOLS: Array<{ tool: ShapeToolType; Icon: DockIcon; labelKey: string; shortcut?: string }> = [
  { tool: "rect", Icon: Square, labelKey: "toolbar.rect", shortcut: "R" },
  { tool: "ellipse", Icon: Circle, labelKey: "toolbar.ellipse", shortcut: "O" },
  { tool: "line", Icon: Minus, labelKey: "toolbar.line", shortcut: "L" },
  { tool: "arrow", Icon: MoveUpRight, labelKey: "toolbar.arrow" },
  { tool: "polygon", Icon: Hexagon, labelKey: "toolbar.polygon" },
  { tool: "star", Icon: Star, labelKey: "toolbar.star" },
  { tool: "path", Icon: Spline, labelKey: "toolbar.path", shortcut: "P" }
];

const NAV_TOOLS: Array<{ tool: NavToolType; Icon: DockIcon; labelKey: string; shortcut: string }> = [
  { tool: "select", Icon: MousePointer2, labelKey: "toolbar.move", shortcut: "V" },
  { tool: "hand", Icon: Hand, labelKey: "toolbar.hand", shortcut: "H" }
];

const FRAME_TOOLS: Array<{ tool: ToolType; Icon: DockIcon; labelKey: string; shortcut: string }> = [
  { tool: "frame", Icon: Frame, labelKey: "toolbar.frame", shortcut: "F" },
  { tool: "section", Icon: SectionMark, labelKey: "toolbar.section", shortcut: "S" }
];

const TEXT_ITEMS: Array<{
  Icon: DockIcon;
  labelKey: string;
  tool: "text" | "text-on-path";
  shortcut?: string;
  armed?: boolean;
}> = [
  { Icon: Type, labelKey: "toolbar.text", tool: "text", shortcut: "T" },
  { Icon: Spline, labelKey: "toolbar.textOnPath", tool: "text-on-path", armed: true }
];

const MEDIA_GROUPS: Array<
  Array<{ Icon: DockIcon; labelKey: string; kind: "file" | "url"; key: MediaKey }>
> = [
  [
    { Icon: ImageIcon, labelKey: "toolbar.placeImage", kind: "file", key: "image" },
    { Icon: Link2, labelKey: "toolbar.placeImageUrl", kind: "url", key: "image" }
  ],
  [
    { Icon: VideoIcon, labelKey: "toolbar.placeVideo", kind: "file", key: "video" },
    { Icon: Link2, labelKey: "toolbar.placeVideoUrl", kind: "url", key: "video" }
  ],
  [
    { Icon: ClipboardPaste, labelKey: "toolbar.placeHtml", kind: "file", key: "html" },
    { Icon: Link2, labelKey: "toolbar.placeHtmlUrl", kind: "url", key: "html" },
    { Icon: Code, labelKey: "toolbar.embedHtmlCode", kind: "url", key: "html-code" }
  ],
  [
    { Icon: FileInput, labelKey: "toolbar.importHtml", kind: "file", key: "html-import" },
    { Icon: FileInput, labelKey: "toolbar.importFigma", kind: "file", key: "figma-import" }
  ]
];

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
  onHtmlFileSelect,
  onHtmlUrlSelect,
  onHtmlCodeSelect,
  onHtmlImportSelect,
  onFigmaImportSelect,
  onSetScaleTool,
  onOpenPlugin,
  onExitPathEdit
}: BottomToolbarProps) {
  const [openMenu, setOpenMenu] = useState<DockMenu | null>(null);
  const pickerHost = usePickerFocus();
  const [mediaPopover, setMediaPopover] = useState<MediaUrlKey | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);
  const htmlFileInputRef = useRef<HTMLInputElement>(null);
  const htmlImportInputRef = useRef<HTMLInputElement>(null);
  const figmaImportInputRef = useRef<HTMLInputElement>(null);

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

  const closeMenus = () => setOpenMenu(null);
  const toggleMenu = (name: DockMenu) => setOpenMenu((prev) => (prev === name ? null : name));

  const navMenuHost = useDismiss(closeMenus, navMenuRef, navAnchorRef);
  const frameMenuHost = useDismiss(closeMenus, frameMenuRef, frameAnchorRef);
  const shapeMenuHost = useDismiss(closeMenus, shapeMenuRef, shapeAnchorRef);
  const textMenuHost = useDismiss(closeMenus, textMenuRef, textAnchorRef);
  const mediaMenuHost = useDismiss(closeMenus, mediaMenuRef, mediaAnchorRef);

  const fileInputs: Record<MediaFileKey, { current: HTMLInputElement | null }> = {
    image: imageFileInputRef,
    video: videoFileInputRef,
    html: htmlFileInputRef,
    "html-import": htmlImportInputRef,
    "figma-import": figmaImportInputRef
  };

  const mediaFileSinks: Record<MediaFileKey, ((file: File) => void) | undefined> = {
    image: onImageFileSelect,
    video: onVideoFileSelect ?? onImageFileSelect,
    html: onHtmlFileSelect,
    "html-import": onHtmlImportSelect,
    "figma-import": onFigmaImportSelect
  };

  const mediaUrlSinks: Record<MediaUrlKey, (value: string, signal?: AbortSignal) => Promise<void> | void> = {
    image: (url, signal) => onImageUrlSelect?.(url, signal),
    video: (url, signal) => onVideoUrlSelect?.(url, signal),
    html: (url, signal) => onHtmlUrlSelect?.(url, signal),
    "html-code": (code) => onHtmlCodeSelect?.(code)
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
    html: {
      title: t("toolbar.insertHtmlUrl"),
      placeholder: t("toolbar.htmlUrlPlaceholder"),
      errorMessage: t("toolbar.htmlUrlError")
    },
    "html-code": {
      title: t("toolbar.insertHtmlCode"),
      placeholder: t("toolbar.htmlCodePlaceholder"),
      errorMessage: t("toolbar.htmlCodeError"),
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

  const runMedia = (item: { kind: "file" | "url"; key: MediaKey }) => {
    onExitPathEdit?.();
    if (item.kind === "file") {
      const fileKey = item.key as MediaFileKey;
      if (fileKey === "figma-import") {
        setHintMessage(t("toolbar.figmaPickerHint"));
      } else if (fileKey === "html-import") {
        setHintMessage(t("toolbar.htmlImportPickerHint"));
      }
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

  const runTextItem = (item: (typeof TEXT_ITEMS)[number]) => {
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

  return (
    <div
      data-ui-panel="dock"
      role="toolbar"
      aria-label={t("toolbar.dock")}
      className={`fixed bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-0.5 bg-surface rounded-dock px-2 py-1 border border-rule-strong z-40 transition-[transform,opacity] duration-slide ease-slide ${hidden ? "translate-y-[200%] opacity-0 pointer-events-none" : "translate-y-0 opacity-100"
        }`}
    >
      <div ref={navAnchorRef} className="relative flex items-center">
        <button
          onClick={() => (activeTool === "scale" ? triggerScaleTool() : selectTool(currentNavTool))}
          data-nav-tool="true"
          data-nav-icon={activeTool === "scale" ? "scale" : currentNavTool}
          className={`${DOCK_SLOT_CLASS} transition-colors duration-micro ease-snap ${isNavActive
            ? "bg-brand text-brand-ink font-medium"
            : "text-ink-dim hover:text-ink"
            }`}
          title={navTitle(activeTool, currentNavTool)}
        >
          {activeTool === "scale" ? <Scaling size={15} strokeWidth={isNavActive ? 2.1 : 2} /> : currentNavTool === "select" ? <MousePointer2 size={15} strokeWidth={isNavActive ? 2.1 : 2} /> : <Hand size={15} strokeWidth={isNavActive ? 2.1 : 2} />}
        </button>
        <Button
          size="dock"
          onClick={() => toggleMenu("nav")}
          data-nav-caret="true"
          title={t("toolbar.navMenu")}
          aria-label={t("toolbar.navMenu")}
        >
          <ChevronDown size={11} />
        </Button>

        {openMenu === "nav" && (
          <div ref={mergeRefs(navMenuHost, pickerHost)} data-nav-menu="true" className={`absolute bottom-11 left-0 ${MENU_SURFACE_CLASS}`}>
            {NAV_TOOLS.map(({ tool, Icon, labelKey, shortcut }) => (
              <button
                key={tool}
                data-nav-item={tool}
                onClick={() => {
                  setCurrentNavTool(tool);
                  selectTool(tool);
                  closeMenus();
                }}
                className={`${MENU_ITEM_CLASS} justify-between ${activeTool === tool ? MENU_ITEM_ON_CLASS : ""}`}
              >
                <div className={ROW_CLASS}>
                  <Icon size={13} />
                  <span>{t(labelKey)}</span>
                </div>
                <span className={MENU_SHORTCUT_CLASS}>{shortcut}</span>
              </button>
            ))}
            <div className={MENU_SEPARATOR_CLASS} />
            <button
              onClick={() => {
                triggerScaleTool();
                closeMenus();
              }}
              data-scale-tool="true"
              className={`${MENU_ITEM_CLASS} justify-between ${activeTool === "scale" ? MENU_ITEM_ON_CLASS : ""}`}
              title={t("scale.leaveHint")}
            >
              <div className={ROW_CLASS}>
                <Scaling size={13} />
                <span>{t("scale.title")}</span>
              </div>
              <span className={MENU_SHORTCUT_CLASS}>K</span>
            </button>
          </div>
        )}
      </div>

      <div className="w-px h-4 bg-rule-strong mx-1.5" />

      <div ref={frameAnchorRef} className="relative flex items-center">
        <button
          data-tool="frame"
          onClick={() => selectTool("frame")}
          className={`${DOCK_SLOT_CLASS} transition-colors duration-micro ease-snap ${isFrameActive ? "bg-brand text-brand-ink font-medium" : "text-ink-dim hover:text-ink"
            }`}
          title={activeTool === "section" ? t("toolbar.section") : t("toolbar.frame")}
          aria-label={activeTool === "section" ? t("toolbar.section") : t("toolbar.frame")}
        >
          <ActiveFrameIcon size={15} strokeWidth={isFrameActive ? 2.1 : 2} />
        </button>
        <Button
          size="dock"
          data-frame-caret="true"
          onClick={() => toggleMenu("frame")}
          title={t("toolbar.frameMenu")}
          aria-label={t("toolbar.frameMenu")}
        >
          <ChevronDown size={11} />
        </Button>

        {openMenu === "frame" && (
          <div ref={mergeRefs(frameMenuHost, pickerHost)} data-frame-menu="true" className={`absolute bottom-11 left-0 ${MENU_SURFACE_CLASS}`}>
            {FRAME_TOOLS.map(({ tool, Icon, labelKey, shortcut }) => (
              <button
                key={tool}
                data-frame-item={tool}
                onClick={() => {
                  selectTool(tool);
                  closeMenus();
                }}
                className={`${MENU_ITEM_CLASS} justify-between ${activeTool === tool ? MENU_ITEM_ON_CLASS : ""}`}
              >
                <div className={ROW_CLASS}>
                  <Icon size={13} />
                  <span>{t(labelKey)}</span>
                </div>
                <span className={MENU_SHORTCUT_CLASS}>{shortcut}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="w-px h-4 bg-rule-strong mx-1.5" />

      <div ref={shapeAnchorRef} className="relative flex items-center">
        <button
          data-tool="shape"
          onClick={() => selectTool(currentShapeTool)}
          className={`${DOCK_SLOT_CLASS} transition-colors duration-micro ease-snap ${isShapeActive ? "bg-brand text-brand-ink font-medium" : "text-ink-dim hover:text-ink"
            }`}
          title={t("toolbar.shapeTool")}
          aria-label={t("toolbar.shapeTool")}
        >
          {ShapeIcon && <ShapeIcon size={15} strokeWidth={isShapeActive ? 2.1 : 2} />}
        </button>
        <Button
          size="dock"
          data-shape-caret="true"
          onClick={() => toggleMenu("shape")}
          title={t("toolbar.shapeMenu")}
          aria-label={t("toolbar.shapeMenu")}
        >
          <ChevronDown size={11} />
        </Button>

        {openMenu === "shape" && (
          <div ref={mergeRefs(shapeMenuHost, pickerHost)} className={`absolute bottom-11 left-0 ${MENU_SURFACE_CLASS}`}>
            {SHAPE_TOOLS.map(({ tool, Icon, labelKey, shortcut }) => (
              <button
                key={tool}
                data-shape-item={tool}
                onClick={() => {
                  setCurrentShapeTool(tool);
                  selectTool(tool);
                  closeMenus();
                }}
                className={`${MENU_ITEM_CLASS} justify-between`}
              >
                <div className={ROW_CLASS}>
                  <Icon size={13} />
                  <span>{t(labelKey)}</span>
                </div>
                {shortcut && <span className={MENU_SHORTCUT_CLASS}>{shortcut}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="w-px h-4 bg-rule-strong mx-1.5" />

      <div ref={textAnchorRef} className="relative flex items-center">
        <button
          onClick={() => selectTool("text")}
          className={`${DOCK_SLOT_CLASS} transition-colors duration-micro ease-snap ${isTextActive ? "bg-brand text-brand-ink font-medium" : "text-ink-dim hover:text-ink"
            }`}
          title={t("toolbar.text")}
          aria-label={t("toolbar.text")}
        >
          <Type size={15} strokeWidth={isTextActive ? 2.1 : 2} />
        </button>
        <Button
          size="dock"
          onClick={() => toggleMenu("text")}
          title={t("toolbar.textMenu")}
          aria-label={t("toolbar.textMenu")}
        >
          <ChevronDown size={11} />
        </Button>

        {openMenu === "text" && (
          <div ref={mergeRefs(textMenuHost, pickerHost)} className={`absolute bottom-11 left-0 ${MENU_SURFACE_CLASS}`}>
            {TEXT_ITEMS.map((item) => (
              <button
                key={item.tool}
                onClick={() => runTextItem(item)}
                className={`${MENU_ITEM_CLASS} ${item.shortcut ? "justify-between" : ""} ${item.armed && activeTool === item.tool ? MENU_ITEM_ON_CLASS : ""}`}
              >
                <div className={ROW_CLASS}>
                  <item.Icon size={13} />
                  <span>{t(item.labelKey)}</span>
                </div>
                {item.shortcut && <span className={MENU_SHORTCUT_CLASS}>{item.shortcut}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="w-px h-4 bg-rule-strong mx-1.5" />

      <div ref={mediaAnchorRef} className="relative flex items-center">
        <button
          onClick={() => toggleMenu("media")}
          className={`${DOCK_SLOT_CLASS} transition-colors duration-micro ease-snap ${openMenu === "media" ? "bg-raised text-ink" : "text-ink-dim hover:text-ink"
            }`}
          title={t("toolbar.media")}
          aria-label={t("toolbar.media")}
        >
          <ImageIcon size={15} />
        </button>
        <Button
          size="dock"
          onClick={() => toggleMenu("media")}
          title={t("toolbar.mediaMenu")}
          aria-label={t("toolbar.mediaMenu")}
        >
          <ChevronDown size={11} />
        </Button>

        {openMenu === "media" && (
          <div ref={mergeRefs(mediaMenuHost, pickerHost)} className={`absolute bottom-11 left-0 ${MENU_SURFACE_CLASS} min-w-[200px]`}>
            {MEDIA_GROUPS.map((group, index) => (
              <Fragment key={index}>
                {index > 0 && <div className={MENU_SEPARATOR_CLASS} />}
                {group.map((item) => (
                  <button
                    key={item.key + item.labelKey}
                    onClick={() => runMedia(item)}
                    className={`${MENU_ITEM_CLASS} justify-between`}
                  >
                    <div className={ROW_CLASS}>
                      <item.Icon size={13} />
                      <span>{t(item.labelKey)}</span>
                    </div>
                  </button>
                ))}
              </Fragment>
            ))}
          </div>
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

      <div className="w-px h-4 bg-rule-strong mx-1.5" />

      <button
        data-tool="comment"
        onClick={() => selectTool("comment")}
        className={`${DOCK_SLOT_CLASS} transition-colors duration-micro ease-snap ${
          activeTool === "comment" ? "bg-brand text-brand-ink font-medium" : "text-ink-dim hover:text-ink"
        }`}
        title={`${t("toolbar.comment")} (C)`}
        aria-label={`${t("toolbar.comment")} (C)`}
      >
        <MessageSquare size={15} />
      </button>

      <div className="w-px h-4 bg-rule-strong mx-1.5" />

      <div ref={resourcesAnchorRef} className="relative flex items-center">
        <button
          data-tool="resources"
          onClick={() => toggleMenu("resources")}
          className={`${DOCK_SLOT_CLASS} transition-colors duration-micro ease-snap ${openMenu === "resources" ? "bg-brand text-brand-ink font-medium" : "text-ink-dim hover:text-ink"
            }`}
          title={t("toolbar.resources")}
          aria-label={t("toolbar.resources")}
        >
          <Blocks size={15} />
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
