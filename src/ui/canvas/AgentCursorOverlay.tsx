import { memo } from "preact/compat";
import type { DesignDocument } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { findElementById } from "../../core/geometry/tree-ops";
import { elementWorldAABB } from "../../core/geometry/tree-hit";
import { useSignalValue } from "../hooks/useSignalValue";
import { agentPresence, selectAgentPresence } from "../plugins/plugin-runtime";

interface AgentCursorOverlayProps {
  doc: DesignDocument;
  pan: { x: number; y: number };
  zoom: number;
}

const CURSOR_PALETTES = [
  {
    frame: "border-agent-cursor/70",
    arrow: "text-agent-cursor",
    pill: "bg-agent-cursor text-agent-cursor-ink"
  },
  {
    frame: "border-agent-cursor-2/70",
    arrow: "text-agent-cursor-2",
    pill: "bg-agent-cursor-2 text-agent-cursor-ink"
  },
  {
    frame: "border-agent-cursor-3/70",
    arrow: "text-agent-cursor-3",
    pill: "bg-agent-cursor-3 text-agent-cursor-ink"
  },
  {
    frame: "border-agent-cursor-4/70",
    arrow: "text-agent-cursor-4",
    pill: "bg-agent-cursor-4 text-agent-cursor-ink"
  },
  {
    frame: "border-agent-cursor-5/70",
    arrow: "text-agent-cursor-5",
    pill: "bg-agent-cursor-5 text-agent-cursor-ink"
  }
] as const;

export const AgentCursorOverlay = memo(function AgentCursorOverlay({
  doc,
  pan,
  zoom
}: AgentCursorOverlayProps) {
  const items = useSignalValue(agentPresence);
  if (items.length === 0) return null;

  const page = getActivePage(doc);
  const activeItems = items.filter((item) => item.pageId === page.id);
  if (activeItems.length === 0) return null;

  return (
    <div
      data-agent-cursor-overlay="true"
      className="absolute inset-0 pointer-events-none overflow-hidden z-20 select-none"
    >
      {activeItems.map((item, idx) => {
        const slot = typeof item.colorIndex === "number" ? item.colorIndex : idx;
        const palette = CURSOR_PALETTES[((slot % CURSOR_PALETTES.length) + CURSOR_PALETTES.length) % CURSOR_PALETTES.length];
        const el = item.targetElementId ? findElementById(page.children ?? [], item.targetElementId) : null;
        const box = el ? elementWorldAABB(el, 0, 0) : null;
        const worldPoint = item.point
          ? item.point
          : box
            ? { x: box.x + box.width * 0.5, y: box.y + box.height * 0.35 }
            : null;

        const frameStyle = box
          ? {
              left: `${box.x * zoom + pan.x}px`,
              top: `${box.y * zoom + pan.y}px`,
              width: `${Math.max(2, box.width * zoom)}px`,
              height: `${Math.max(2, box.height * zoom)}px`
            }
          : null;

        const cursorLeft = worldPoint ? worldPoint.x * zoom + pan.x : null;
        const cursorTop = worldPoint ? worldPoint.y * zoom + pan.y : null;
        const isRunning = item.status === "running";

        return (
          <div key={item.workerId}>
            {frameStyle && (
              <div
                data-agent-lock-frame={item.targetElementId}
                style={frameStyle}
                className={`absolute rounded-swatch border border-dashed pointer-events-none ${palette.frame} ${
                  isRunning ? "fish-cursor-frame" : ""
                }`}
              />
            )}
            {cursorLeft !== null && cursorTop !== null && (
              <button
                type="button"
                data-agent-cursor={item.workerId}
                onClick={(e) => {
                  e.stopPropagation();
                  selectAgentPresence(item.sessionId, item.workerId);
                }}
                style={{ left: `${cursorLeft}px`, top: `${cursorTop}px` }}
                className="absolute pointer-events-auto cursor-pointer transition-[left,top] duration-base ease-snap"
              >
                <span className={`flex items-start gap-0.5 ${isRunning ? "fish-cursor-float" : ""}`}>
                  <svg
                    width={14}
                    height={14}
                    viewBox="0 0 18 18"
                    className={`shrink-0 ${palette.arrow}`}
                    aria-hidden="true"
                  >
                    <path
                      d="M2 2 L14.5 7.5 L9 9.5 L7 15 Z"
                      fill="currentColor"
                      className="stroke-panel"
                      strokeWidth={1.4}
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span className={`mt-2.5 px-2 py-0.5 rounded-full text-meta font-medium shadow-panel whitespace-nowrap inline-flex items-center gap-1.5 ${palette.pill}`}>
                    {isRunning && (
                      <span className="relative inline-flex w-1.5 h-1.5 shrink-0" aria-hidden="true">
                        <span className="absolute inset-0 rounded-full bg-agent-cursor-ink fish-cursor-ping" />
                        <span className="relative w-1.5 h-1.5 rounded-full bg-agent-cursor-ink" />
                      </span>
                    )}
                    <span>{item.label}</span>
                    {isRunning ? (
                      <span className="inline-flex items-center gap-0.5 opacity-90" aria-hidden="true">
                        <span className="w-1 h-1 rounded-full bg-agent-cursor-ink fish-cursor-dot" />
                        <span className="w-1 h-1 rounded-full bg-agent-cursor-ink fish-cursor-dot fish-cursor-dot-2" />
                        <span className="w-1 h-1 rounded-full bg-agent-cursor-ink fish-cursor-dot fish-cursor-dot-3" />
                      </span>
                    ) : (
                      <span>· ?</span>
                    )}
                  </span>
                </span>
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
});
