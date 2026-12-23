import type { ComponentChildren } from "preact";
import type { PluginResizeMode, PluginAttribution } from "../../core/plugins/plugin-contract";
import { FloatingWindow } from "../FloatingWindow";

interface FloatingPluginPanelProps {
  pluginId?: string;
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  initialX?: number;
  initialY?: number;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  resize?: PluginResizeMode;
  attribution?: PluginAttribution | PluginAttribution[];
  hidden?: boolean;
}

const SHARED_PLUGIN_POS_KEY = "fish:plugin-window-pos";
const TOOLBAR_GAP = 12;
const FALLBACK_DOCK_OFFSET = 56;

function defaultAboveToolbar(width: number, height?: number): { x: number; y: number } {
  const vpW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vpH = typeof window !== "undefined" ? window.innerHeight : 800;
  const panelH = height ?? 360;
  const dockEl = typeof document !== "undefined" ? document.querySelector('[data-ui-panel="dock"]') : null;
  const dockRect = dockEl ? dockEl.getBoundingClientRect() : null;
  const centerX = dockRect && dockRect.width > 0 ? dockRect.left + dockRect.width / 2 : vpW / 2;
  const dockTop = dockRect && dockRect.height > 0 ? dockRect.top : vpH - FALLBACK_DOCK_OFFSET;
  return {
    x: Math.round(centerX - width / 2),
    y: Math.round(dockTop - TOOLBAR_GAP - panelH)
  };
}

export function FloatingPluginPanel({
  pluginId,
  title,
  onClose,
  children,
  initialX,
  initialY,
  width = 340,
  height,
  minWidth = 280,
  minHeight = 240,
  resize = "none",
  attribution,
  hidden = false
}: FloatingPluginPanelProps) {
  const fallback = defaultAboveToolbar(width, height);
  const resolvedX = initialX ?? fallback.x;
  const resolvedY = initialY ?? fallback.y;
  const attributionList = attribution
    ? Array.isArray(attribution)
      ? attribution
      : [attribution]
    : [];

  return (
    <FloatingWindow
      title={title}
      onClose={onClose}
      storageKey={SHARED_PLUGIN_POS_KEY}
      persistPositionOnly={true}
      initialX={resolvedX}
      initialY={resolvedY}
      width={width}
      height={height}
      minWidth={minWidth}
      minHeight={minHeight}
      resize={resize}
      hidden={hidden}
    >
      <div
        data-fish-plugin={pluginId}
        className="flex-1 overflow-y-auto min-h-0 relative"
      >
        {children}
      </div>

      {attributionList.length > 0 && (
        <div
          className={`px-3 py-1.5 border-t border-rule flex items-center justify-end gap-2 flex-none bg-surface/30 select-none ${
            resize === "both" ? "pr-5" : ""
          }`}
        >
          {attributionList.map((attr, idx) => (
            <span key={attr.url} className="inline-flex items-center gap-2">
              {idx > 0 && <span className="text-ink-muted/40 select-none">·</span>}
              <a
                href={attr.url}
                target="_blank"
                rel="noopener noreferrer"
                className="relative z-10 text-micro text-ink-muted hover:text-ink transition-colors"
              >
                {attr.name}
              </a>
            </span>
          ))}
        </div>
      )}
    </FloatingWindow>
  );
}
