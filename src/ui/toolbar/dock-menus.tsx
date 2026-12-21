import { Fragment } from "preact";
import type { ComponentType } from "preact";
import {
  Code,
  ClipboardPaste,
  Frame,
  Hand,
  Hexagon,
  Image as ImageIcon,
  Link2,
  Minus,
  MousePointer2,
  MoveUpRight,
  Scaling,
  Spline,
  Square,
  Star,
  Type,
  Video as VideoIcon,
  Circle
} from "lucide-react";
import { t } from "../../i18n";
import type { NavToolType, ShapeToolType, ToolType } from "../../core/tools";
import { SectionMark } from "../SectionMark";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_ON_CLASS,
  MENU_SEPARATOR_CLASS,
  MENU_SHORTCUT_CLASS,
  MENU_SURFACE_CLASS
} from "../menu-style";
import { ROW_CLASS } from "../row-style";
import type { MediaKey } from "./media-picker";

export type DockIcon = ComponentType<{ size?: number }>;
export type DockMenu = "nav" | "frame" | "shape" | "text" | "media" | "resources";

export const SHAPE_TOOLS: Array<{ tool: ShapeToolType; Icon: DockIcon; labelKey: string; shortcut?: string }> = [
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

export interface TextMenuItem {
  Icon: DockIcon;
  labelKey: string;
  tool: "text" | "text-on-path";
  shortcut?: string;
  armed?: boolean;
}

export const TEXT_ITEMS: TextMenuItem[] = [
  { Icon: Type, labelKey: "toolbar.text", tool: "text", shortcut: "T" },
  { Icon: Spline, labelKey: "toolbar.textOnPath", tool: "text-on-path", armed: true }
];

export const MEDIA_GROUPS: Array<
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
  ]
];

const MENU_POSITION = "absolute bottom-11 left-0";

type HostRef = (el: HTMLDivElement | null) => void;

export function NavMenu({
  hostRef,
  activeTool,
  onPick,
  onScale
}: {
  hostRef: HostRef;
  activeTool: ToolType;
  onPick: (tool: NavToolType) => void;
  onScale: () => void;
}) {
  return (
    <div ref={hostRef} data-nav-menu="true" className={`${MENU_POSITION} ${MENU_SURFACE_CLASS}`}>
      {NAV_TOOLS.map(({ tool, Icon, labelKey, shortcut }) => (
        <button
          key={tool}
          data-nav-item={tool}
          onClick={() => onPick(tool)}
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
        onClick={onScale}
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
  );
}

export function FrameMenu({
  hostRef,
  activeTool,
  onPick
}: {
  hostRef: HostRef;
  activeTool: ToolType;
  onPick: (tool: ToolType) => void;
}) {
  return (
    <div ref={hostRef} data-frame-menu="true" className={`${MENU_POSITION} ${MENU_SURFACE_CLASS}`}>
      {FRAME_TOOLS.map(({ tool, Icon, labelKey, shortcut }) => (
        <button
          key={tool}
          data-frame-item={tool}
          onClick={() => onPick(tool)}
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
  );
}

export function ShapeMenu({
  hostRef,
  onPick
}: {
  hostRef: HostRef;
  onPick: (tool: ShapeToolType) => void;
}) {
  return (
    <div ref={hostRef} className={`${MENU_POSITION} ${MENU_SURFACE_CLASS}`}>
      {SHAPE_TOOLS.map(({ tool, Icon, labelKey, shortcut }) => (
        <button
          key={tool}
          data-shape-item={tool}
          onClick={() => onPick(tool)}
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
  );
}

export function TextMenu({
  hostRef,
  activeTool,
  onPick
}: {
  hostRef: HostRef;
  activeTool: ToolType;
  onPick: (item: TextMenuItem) => void;
}) {
  return (
    <div ref={hostRef} className={`${MENU_POSITION} ${MENU_SURFACE_CLASS}`}>
      {TEXT_ITEMS.map((item) => (
        <button
          key={item.tool}
          onClick={() => onPick(item)}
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
  );
}

export function MediaMenu({
  hostRef,
  onPick
}: {
  hostRef: HostRef;
  onPick: (item: { kind: "file" | "url"; key: MediaKey }) => void;
}) {
  return (
    <div ref={hostRef} className={`${MENU_POSITION} min-w-[200px] ${MENU_SURFACE_CLASS}`}>
      {MEDIA_GROUPS.map((group, index) => (
        <Fragment key={index}>
          {index > 0 && <div className={MENU_SEPARATOR_CLASS} />}
          {group.map((item) => (
            <button
              key={item.key + item.labelKey}
              onClick={() => onPick(item)}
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
  );
}
