import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { getActivePage } from "../../core/dsl/document-ops";
import {
  describeInteraction,
  interactionTriggerOf,
  interactionTriggersWithTerminal,
  isTerminalAction,
  nextTerminalFreeTrigger,
  sameInteractions
} from "../../core/dsl/interactions";
import { moveStackRow } from "../../core/dsl/paint-stack";
import { flattenElements } from "../../core/geometry/tree-ops";
import { findComponentSet, type ComponentSet } from "../../core/interactions/component-inventory";
import { hostFrameForElement } from "../../core/prototype/overlay-layout";
import type { DesignDocument, DesignElement, InstanceElement, Interaction } from "../../core/dsl/types";
import {
  PAGE_FRAME_ID,
  overlayFrames,
  presentationFrameIdOf,
  presentationFrames
} from "../../core/presentation/frames";
import { t } from "../../i18n";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowRight,
  Component,
  CornerUpLeft,
  ExternalLink,
  GripVertical,
  Layers,
  Minus,
  Plus,
  Sparkles,
  X
} from "lucide-react";
import { Button } from "../Button";
import { usePaintStackDrag } from "../hooks/usePaintStackDrag";
import { PaintDragGhost } from "../PaintDragGhost";
import { InteractionPanel } from "./InteractionPanel";
import { consumeInteractionEditRequest, interactionEditRequest } from "./interaction-edit-request";
import { useSignalValue } from "../hooks/useSignalValue";
import { PaintDropIndicator } from "./PaintDropIndicator";
import { PAINT_ROW_CLASS, PAINT_ROW_RULE_IDLE, PAINT_ROW_RULE_OPEN } from "./paint-row-style";
import { Section } from "./SectionHeader";

const ROW_MARK_COLOR = "rgb(var(--fish-ink-dim) / 0.55)";

function interactionActionIcon(action: Interaction["action"]) {
  switch (action) {
    case "navigate":
      return ArrowRight;
    case "open-overlay":
      return Layers;
    case "swap-overlay":
      return ArrowLeftRight;
    case "close-overlay":
      return X;
    case "back":
      return CornerUpLeft;
    case "url":
      return ExternalLink;
    case "change-to":
      return Component;
    case "scroll-to":
      return ArrowDownToLine;
    default:
      return Sparkles;
  }
}

function interactionActionLabel(item: Interaction): string {
  switch (item.action) {
    case "navigate":
      return t("interactions.actionNavigate");
    case "open-overlay":
      return t("interactions.actionOpenOverlay");
    case "swap-overlay":
      return t("interactions.actionSwapOverlay");
    case "close-overlay":
      return t("interactions.actionCloseOverlay");
    case "back":
      return t("interactions.actionBack");
    case "url":
      return t("interactions.actionUrl");
    case "change-to":
      return t("interactions.actionChangeTo");
    case "scroll-to":
      return t("interactions.actionScrollTo");
  }
}

function interactionTriggerPrefix(item: Interaction): string | null {
  switch (item.trigger) {
    case "drag":
      return t("interactions.triggerDrag");
    case "hover":
      return t("interactions.triggerHover");
    case "press":
      return t("interactions.triggerPress");
    case "mouse-enter":
      return t("interactions.triggerMouseEnter");
    case "mouse-leave":
      return t("interactions.triggerMouseLeave");
    case "mouse-down":
      return t("interactions.triggerMouseDown");
    case "mouse-up":
      return t("interactions.triggerMouseUp");
    case "delay":
      return typeof item.delayMs === "number" ? `${Math.round(item.delayMs)}ms` : t("interactions.triggerDelay");
    default:
      return null;
  }
}

function interactionRowLabel(item: Interaction): string {
  const action = interactionActionLabel(item);
  const prefix = interactionTriggerPrefix(item);
  return prefix ? `${prefix} · ${action}` : action;
}

function interactionTargetSummary(
  item: Interaction,
  resolveFrameName: (id: string) => string | undefined,
  resolveLayerName: (id: string) => string | undefined
): string {
  switch (item.action) {
    case "navigate":
    case "open-overlay":
    case "swap-overlay": {
      const id = item.frame ?? "";
      return resolveFrameName(id) ?? id;
    }
    case "url":
      return (item.url ?? "").replace(/^https?:\/\//i, "");
    case "scroll-to": {
      const id = item.target ?? "";
      return resolveLayerName(id) ?? id;
    }
    case "change-to":
      return Object.entries(item.variant ?? {})
        .map(([k, v]) => `${k}=${v}`)
        .join(", ");
    default:
      return "";
  }
}

interface InteractionsSectionProps {
  elements: DesignElement[];
  primarySelected: DesignElement | null;
  doc: DesignDocument;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

function findEnclosingComponentSet(
  doc: DesignDocument,
  elements: readonly DesignElement[],
  targetId: string
): ComponentSet | null {
  const walk = (nodes: readonly DesignElement[], inherited: ComponentSet | null): ComponentSet | null | undefined => {
    for (const el of nodes) {
      let nextInherited = inherited;
      if (el.type === "instance") {
        nextInherited = findComponentSet(doc, (el as InstanceElement).componentId) ?? inherited;
      } else if (el.type === "component") {
        nextInherited = findComponentSet(doc, el.id) ?? inherited;
      }
      if (el.id === targetId) return nextInherited;
      if ("children" in el && Array.isArray(el.children)) {
        const hit = walk(el.children, nextInherited);
        if (hit !== undefined) return hit;
      }
    }
    return undefined;
  };
  return walk(elements, null) ?? null;
}

export function InteractionsSection({
  elements,
  primarySelected,
  doc,
  onMutate,
  onDragStart,
  onDragEnd
}: InteractionsSectionProps) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [panelAnchor, setPanelAnchor] = useState<HTMLElement | null>(null);
  const rowRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const listRef = useRef<HTMLDivElement | null>(null);

  const interactions = primarySelected?.interactions ?? [];
  const nextTrigger = nextTerminalFreeTrigger(interactions);
  const blockedTriggers = useMemo(() => {
    const others = openIdx === null ? interactions : interactions.filter((_, i) => i !== openIdx);
    return interactionTriggersWithTerminal(others);
  }, [interactions, openIdx]);
  const deadRow = useMemo(() => {
    if (openIdx === null || openIdx >= interactions.length) return false;
    const trigger = interactionTriggerOf(interactions[openIdx]);
    return interactions
      .slice(0, openIdx)
      .some((item) => interactionTriggerOf(item) === trigger && isTerminalAction(item.action));
  }, [interactions, openIdx]);

  const activePage = getActivePage(doc);
  const allSlides = useMemo(() => presentationFrames(doc, activePage), [doc, activePage]);
  const allOverlays = useMemo(() => overlayFrames(activePage.children ?? []), [activePage]);

  const selfFrameId = useMemo(
    () => (primarySelected ? presentationFrameIdOf(allOverlays, doc, primarySelected.id) : null),
    [allOverlays, doc, primarySelected]
  );

  const slideTargets = useMemo(
    () => allSlides.filter((f) => f.id !== PAGE_FRAME_ID && f.id !== selfFrameId),
    [allSlides, selfFrameId]
  );

  const overlayTargets = useMemo(
    () => allOverlays.filter((f) => f.id !== selfFrameId),
    [allOverlays, selfFrameId]
  );

  const overlaySizeMap = useMemo(() => {
    const map = new Map<string, { width: number; height: number }>();
    for (const f of allOverlays) {
      map.set(f.id, { width: f.bounds.width, height: f.bounds.height });
    }
    return map;
  }, [allOverlays]);

  const hostFrame = useMemo(
    () => (primarySelected ? hostFrameForElement(doc, primarySelected.id) : null),
    [doc, primarySelected]
  );
  const hostBounds = hostFrame?.bounds ?? null;

  const scrollTargets = useMemo(() => {
    if (!hostFrame || !primarySelected) return [];
    const rootFrame = (activePage.children ?? []).find((el) => el.id === hostFrame.id);
    if (!rootFrame) return [];
    const children = "children" in rootFrame && Array.isArray(rootFrame.children) ? rootFrame.children : [];
    return flattenElements(children)
      .filter((el) => el.id !== primarySelected.id)
      .map((el) => ({ id: el.id, name: el.name || el.id }));
  }, [activePage.children, hostFrame, primarySelected]);

  const layerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of scrollTargets) map.set(item.id, item.name);
    return map;
  }, [scrollTargets]);

  const variantTargets = useMemo(() => {
    if (!hostFrame) return [];
    const rootFrame = (activePage.children ?? []).find((el) => el.id === hostFrame.id);
    if (!rootFrame) return [];
    const scope = rootFrame.type === "instance" ? [rootFrame] : flattenElements(
      "children" in rootFrame && Array.isArray(rootFrame.children) ? rootFrame.children : []
    );
    const out: Array<{ id: string; name: string; set: ComponentSet }> = [];
    for (const el of scope) {
      if (el.type !== "instance") continue;
      const set = findComponentSet(doc, (el as InstanceElement).componentId);
      if (set) out.push({ id: el.id, name: el.name || el.id, set });
    }
    return out;
  }, [activePage.children, doc, hostFrame]);

  const selfVariantSet = useMemo(() => {
    if (!primarySelected) return null;
    if (primarySelected.type === "instance") {
      return findComponentSet(doc, (primarySelected as InstanceElement).componentId);
    }
    return (
      findEnclosingComponentSet(doc, activePage.children ?? [], primarySelected.id) ??
      (hostFrame?.id ? findComponentSet(doc, hostFrame.id) : null)
    );
  }, [activePage.children, doc, hostFrame, primarySelected]);

  const frameNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of allSlides) {
      const root = f.elements[0];
      if (root) map.set(f.id, root.name || root.id);
    }
    for (const f of allOverlays) {
      const root = f.elements[0];
      if (root) map.set(f.id, root.name || root.id);
    }
    return map;
  }, [allSlides, allOverlays]);

  const interactionsMixed = useMemo(() => {
    if (elements.length < 2) return false;
    const first = elements[0].interactions;
    return elements.some((el) => !sameInteractions(el.interactions, first));
  }, [elements]);

  const writeList = useCallback(
    (next: Interaction[], commit = true) => {
      onMutate((el) => {
        const updated = { ...el };
        if (next.length > 0) updated.interactions = next;
        else delete updated.interactions;
        return updated;
      }, commit);
    },
    [onMutate]
  );

  useLayoutEffect(() => {
    const node = openIdx === null ? null : rowRefs.current[openIdx] ?? null;
    setPanelAnchor((cur) => (cur === node ? cur : node));
  }, [openIdx, interactions.length, primarySelected?.id]);

  const editRequest = useSignalValue(interactionEditRequest);
  useLayoutEffect(() => {
    if (!editRequest || !primarySelected || editRequest.elementId !== primarySelected.id) return;
    const index = editRequest.index;
    consumeInteractionEditRequest(editRequest);
    if (index >= 0 && index < interactions.length) setOpenIdx(index);
  }, [editRequest, primarySelected, interactions.length]);

  const { dragUi, beginDrag } = usePaintStackDrag({
    listRef,
    rowAttr: "data-interaction-row",
    ghostFor: (uiPos) => {
      const item = interactions[uiPos];
      return {
        swatch: ROW_MARK_COLOR,
        label: item ? describeInteraction(item, (id) => frameNameMap.get(id)) : ""
      };
    },
    onCommit: (fromUi, insertBeforeUi) => {
      onDragEnd();
      const next = moveStackRow(interactions, fromUi, insertBeforeUi);
      if (!next.some((item, i) => item !== interactions[i])) return;
      if (openIdx !== null) setOpenIdx(null);
      writeList(next, true);
    }
  });

  if (!primarySelected) return null;

  const handleAdd = () => {
    if (!nextTrigger) return;
    const starter: Interaction = slideTargets[0]
      ? { trigger: nextTrigger, action: "navigate", frame: slideTargets[0].id }
      : overlayTargets[0]
        ? { trigger: nextTrigger, action: "open-overlay", frame: overlayTargets[0].id }
        : { trigger: nextTrigger, action: "back" };
    const next = [...interactions, starter];
    writeList(next, true);
    setOpenIdx(next.length - 1);
  };

  const editingItem = openIdx !== null ? interactions[openIdx] ?? null : null;

  return (
    <Section
      id="interactions"
      title={t("interactions.title")}
      data-inspector-section="interactions"
      trailing={
        !interactionsMixed ? (
          <Button
            size="icon"
            type="button"
            data-interaction-add="true"
            title={nextTrigger ? t("interactions.add") : t("interactions.allTriggersTerminal")}
            aria-label={nextTrigger ? t("interactions.add") : t("interactions.allTriggersTerminal")}
            disabled={!nextTrigger}
            onClick={handleAdd}
          >
            <Plus size={13} />
          </Button>
        ) : undefined
      }
    >
      {interactionsMixed && (
        <p data-mixed="true" className="text-ui text-ink-muted">
          {t("interactions.mixed")}
        </p>
      )}

      {!interactionsMixed && interactions.length > 0 && (
        <div ref={listRef} data-paint-stack="interactions" className="space-y-1.5">
          {interactions.map((item, idx) => {
            const isOpen = openIdx === idx;
            const summary = describeInteraction(item, (id) => frameNameMap.get(id));
            const ActionIcon = interactionActionIcon(item.action);
            const rowLabel = interactionRowLabel(item);
            const targetSummary = interactionTargetSummary(
              item,
              (id) => frameNameMap.get(id),
              (id) => layerNameMap.get(id)
            );
            return (
              <div key={idx} className="relative">
                <div
                  ref={(node) => {
                    rowRefs.current[idx] = node;
                  }}
                  data-interaction-row={idx}
                  onClick={() => setOpenIdx(isOpen ? null : idx)}
                  title={item.description || summary}
                  className={`${PAINT_ROW_CLASS} ${isOpen ? PAINT_ROW_RULE_OPEN : PAINT_ROW_RULE_IDLE} cursor-pointer ${
                    dragUi?.fromUi === idx ? "opacity-40" : ""
                  }`.trim()}
                >
                  <PaintDropIndicator
                    active={
                      !!dragUi &&
                      (dragUi.slot === idx || (idx === interactions.length - 1 && dragUi.slot === interactions.length))
                    }
                    isLast={idx === interactions.length - 1}
                  />

                  {interactions.length > 1 && (
                    <button
                      type="button"
                      data-interaction-handle={idx}
                      title={t("paint.reorder")}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onDragStart();
                        beginDrag(idx, e);
                      }}
                      className="text-ink-muted hover:text-ink p-0 shrink-0 cursor-grab active:cursor-grabbing touch-none"
                    >
                      <GripVertical size={12} />
                    </button>
                  )}

                  <span
                    className="relative h-3.5 w-3.5 flex-none shrink-0 flex items-center justify-center text-ink-dim"
                    aria-hidden="true"
                  >
                    <ActionIcon size={13} />
                  </span>
                  <span className="flex-1 min-w-0 truncate text-left text-code text-ink-dim">
                    {rowLabel}
                  </span>
                  {targetSummary && (
                    <span className="shrink-0 max-w-[45%] truncate text-meta text-ink-muted tabular-nums">
                      {targetSummary}
                    </span>
                  )}

                  <Button
                    variant="danger"
                    size="icon"
                    type="button"
                    data-interaction-remove={idx}
                    title={t("interactions.remove")}
                    aria-label={t("interactions.remove")}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (openIdx === idx) setOpenIdx(null);
                      writeList(
                        interactions.filter((_, i) => i !== idx),
                        true
                      );
                    }}
                  >
                    <Minus size={12} />
                  </Button>
                </div>
              </div>
            );
          })}

          {dragUi && (
            <PaintDragGhost
              x={dragUi.x}
              y={dragUi.y}
              width={dragUi.width}
              swatch={dragUi.swatch}
              label={dragUi.label}
              mono={false}
            />
          )}
        </div>
      )}

      {editingItem && panelAnchor && openIdx !== null && (
        <InteractionPanel
          key={`${primarySelected.id}-${openIdx}`}
          interaction={editingItem}
          slideTargets={slideTargets}
          overlayTargets={overlayTargets}
          scrollTargets={scrollTargets}
          variantTargets={variantTargets}
          selfVariantSet={selfVariantSet}
          hostBounds={hostBounds}
          overlaySizeMap={overlaySizeMap}
          blockedTriggers={blockedTriggers}
          deadRow={deadRow}
          anchor={panelAnchor}
          onClose={() => setOpenIdx(null)}
          onChange={(nextItem, commit = true) => {
            const next = interactions.map((it, i) => (i === openIdx ? nextItem : it));
            writeList(next, commit);
          }}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        />
      )}
    </Section>
  );
}
