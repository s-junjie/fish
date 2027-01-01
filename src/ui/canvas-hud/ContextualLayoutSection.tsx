import { useState } from "preact/hooks";
import { Minimize } from "lucide-react";
import { useSignalValue } from "../hooks/useSignalValue";
import { contextualLayoutCollapsed, setContextualLayoutCollapsed } from "../workspace-state";

import type { AutoLayout, DesignDocument, DesignElement, FrameElement } from "../../core/dsl/types";
import { layoutOf } from "../../core/dsl/layout-flat";
import { fitFrameInDocument, frameFitRefusal, FRAME_FIT_REFUSALS } from "../../core/interactions/frame-fit";
import { t } from "../../i18n";
import { Collapsible } from "../Collapsible";
import { RailSectionHeader } from "../layers/RailSectionHeader";
import { AutoLayoutControls, type LayoutMode } from "../inspector/AutoLayoutControls";
import { switchFrameLayoutMode } from "../inspector/layout-mode-switch";
import { effectivePadMode, padTupleOf, patchFrameLayout, setFramePaddingMode } from "../inspector/layout-ops";
import { StackChildControls } from "../inspector/child-layout-controls";
import type { PadMode } from "../inspector/pad-fields";

interface ContextualLayoutSectionProps {
  element: DesignElement;
  frame?: FrameElement;
  parentLayout?: AutoLayout;
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot?: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

export function ContextualLayoutSection({
  element,
  frame,
  parentLayout,
  doc,
  docRef,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd
}: ContextualLayoutSectionProps) {
  const collapsed = useSignalValue(contextualLayoutCollapsed);
  const [padIntent, setPadIntent] = useState<{ id: string | undefined; mode: PadMode } | null>(null);
  const [marginIntent, setMarginIntent] = useState<{ id: string | undefined; mode: PadMode } | null>(null);

  const frameLayout = frame ? layoutOf(frame) : undefined;
  const pad = padTupleOf(frameLayout?.padding);
  const padMode = padIntent?.id === element.id ? padIntent.mode : null;
  const marginMode = marginIntent?.id === element.id ? marginIntent.mode : null;
  const setPaddingMode = (next: PadMode) => {
    setPadIntent({ id: element.id, mode: next });
    if (!frameLayout) return;
    onMutate((el) => setFramePaddingMode(el, next, pad), true);
  };

  const layoutMode: LayoutMode = !frameLayout
    ? "free"
    : frameLayout.mode === "grid"
      ? "grid"
      : frameLayout.direction === "column"
        ? "vertical"
        : "horizontal";

  const patchLayout = (
    patch: Partial<AutoLayout>,
    commit = false,
    tokenBindingsPatch?: Record<string, string | undefined>
  ) => {
    onMutate((el) => patchFrameLayout(el, patch, tokenBindingsPatch), commit);
  };

  const fitRefusal = frame ? frameFitRefusal(frame) : null;

  return (
    <div data-contextual-layout="true" className="border-t border-rule -mx-3">
      <RailSectionHeader
        label={t("properties.layout")}
        collapsed={collapsed}
        onToggle={() => setContextualLayoutCollapsed(!collapsed)}
        trailing={
          frame ? (
            <button
              type="button"
              data-contextual-resize-to-fit="true"
              disabled={fitRefusal !== null}
              title={fitRefusal ? t(FRAME_FIT_REFUSALS[fitRefusal]) : t("frame.resizeToFit")}
              aria-label={t("frame.resizeToFit")}
              onClick={() => {
                const result = fitFrameInDocument(docRef.current, frame.id);
                if (result.changed) onCommitSnapshot?.(result.doc);
              }}
              className={`p-1 rounded-ctl transition-colors ${
                fitRefusal !== null ? "text-ink-muted cursor-default" : "text-ink-dim hover:text-ink hover:bg-raised"
              }`}
            >
              <Minimize size={13} />
            </button>
          ) : undefined
        }
      />
      <Collapsible open={!collapsed}>
        <div className="px-3 pb-1 space-y-2.5">
          {frame && (
            <AutoLayoutControls
              frame={frame}
              doc={doc}
              docRef={docRef}
              layoutMode={layoutMode}
              switchLayoutMode={(m) => {
                if (m === layoutMode) return;
                onMutate((el) => switchFrameLayoutMode(el as FrameElement, m), true);
              }}
              pad={pad}
              padMode={effectivePadMode(pad, padMode)}
              setPaddingMode={setPaddingMode}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onLayout={patchLayout}
              onCommitSnapshot={onCommitSnapshot}
              compact
            />
          )}
          {parentLayout && (
            <StackChildControls
              element={element}
              parentLayout={parentLayout}
              marginMode={marginMode}
              setMarginMode={(mode) => setMarginIntent({ id: element.id, mode })}
              onMutate={onMutate}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              compact
            />
          )}
        </div>
      </Collapsible>
    </div>
  );
}
