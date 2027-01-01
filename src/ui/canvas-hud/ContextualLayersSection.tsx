import { useState } from "preact/hooks";
import { ChevronDown, ChevronRight, CornerLeftUp, Eye, EyeOff, Lock, LockOpen } from "lucide-react";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { ancestorChain } from "../../core/interactions/component-swap";
import { t } from "../../i18n";
import { Button } from "../Button";
import { Collapsible } from "../Collapsible";
import { hasRows, layerRowsOf } from "../layers/instance-rows";
import { clearHoveredLayerId, setHoveredLayerId } from "../layers/layer-hover";
import { getElementIcon } from "../layers/layer-icons";
import { BASE_PADDING, INDENT_PER_LEVEL } from "../layers/LayerRow";
import { RailSectionHeader } from "../layers/RailSectionHeader";
import { orderRowsForPanel, rowOrderOf } from "../layers/row-order";

interface ContextualLayersSectionProps {
  doc: DesignDocument;
  root: DesignElement;
  selectedId: string;
  selectedIds: Set<string>;
  onSelect: (ids: Set<string>) => void;
  onToggleVisibility: (id: string, nextVisible: boolean) => void;
  onToggleLock: (id: string, nextLocked: boolean) => void;
}

interface RowEntry {
  el: DesignElement;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

export function collectContextualLayerRows(
  doc: DesignDocument,
  root: DesignElement,
  expandedIds: ReadonlySet<string>
): RowEntry[] {
  const out: RowEntry[] = [];
  const visit = (el: DesignElement, depth: number, ancestors: Set<string>) => {
    if (ancestors.has(el.id)) return;
    const kidsExist = hasRows(doc, el);
    const isExpanded = kidsExist && expandedIds.has(el.id);
    out.push({ el, depth, hasChildren: kidsExist, isExpanded });
    if (!isExpanded) return;

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(el.id);
    const ordered = orderRowsForPanel(layerRowsOf(doc, el), rowOrderOf(doc, el));
    for (const child of ordered) {
      visit(child, depth + 1, nextAncestors);
    }
  };
  visit(root, 0, new Set());
  return out;
}

export function ContextualLayersSection({
  doc,
  root,
  selectedId,
  selectedIds,
  onSelect,
  onToggleVisibility,
  onToggleLock
}: ContextualLayersSectionProps) {
  const [sectionCollapsed, setSectionCollapsed] = useState(false);
  const [expandState, setExpandState] = useState<{ rootId: string; ids: Set<string> }>(() => ({
    rootId: root.id,
    ids: new Set()
  }));
  const expandedIds = expandState.rootId === root.id ? expandState.ids : new Set<string>();

  const toggleExpand = (e: MouseEvent, id: string) => {
    e.stopPropagation();
    setExpandState((prev) => {
      const base = prev.rootId === root.id ? prev.ids : new Set<string>();
      const next = new Set(base);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { rootId: root.id, ids: next };
    });
  };

  const rows = collectContextualLayerRows(doc, root, expandedIds);
  const chain = ancestorChain(doc, selectedId);
  const parentLayer = chain.length > 1 ? chain[chain.length - 2] : null;

  const handleSelectParent = () => {
    if (!parentLayer) return;
    if (parentLayer.id !== root.id) {
      const insideRoot = ancestorChain(doc, parentLayer.id).some((el) => el.id === root.id);
      if (!insideRoot) {
        setExpandState((prev) => {
          const base = prev.rootId === root.id ? prev.ids : new Set<string>();
          const next = new Set(base);
          next.add(parentLayer.id);
          return { rootId: parentLayer.id, ids: next };
        });
      }
    }
    onSelect(new Set([parentLayer.id]));
  };

  const titleIfElided = (node: HTMLElement, label: string) => {
    node.title = node.scrollWidth > node.clientWidth + 1 ? label : "";
  };

  return (
    <div
      data-contextual-layers="true"
      className="border-t border-rule -mx-3 -mb-3 flex flex-col"
    >
      <RailSectionHeader
        label={t("layers.title")}
        collapsed={sectionCollapsed}
        onToggle={() => setSectionCollapsed((prev) => !prev)}
        trailing={
          <Button
            size="icon"
            type="button"
            data-contextual-select-parent="true"
            onClick={handleSelectParent}
            disabled={!parentLayer}
            title={t("layers.selectParent")}
            aria-label={t("layers.selectParent")}
          >
            <CornerLeftUp size={13} />
          </Button>
        }
      />
      <Collapsible open={!sectionCollapsed}>
        <div
          onMouseLeave={() => clearHoveredLayerId()}
          className="flex flex-col gap-0.5 px-2 pb-1 max-h-[200px] overflow-y-auto overflow-x-hidden"
        >
          {rows.map(({ el, depth, hasChildren, isExpanded }) => {
            const isSelected = selectedIds.has(el.id);
            const isHidden = el.visible === false;
            const isLocked = el.locked === true;
            const isComponent =
              el.type === "component" || el.type === "instance" || el.type === "componentSet";
            const label = el.name || el.type;
            const actionsPinned = isHidden || isLocked;

            return (
              <div
                key={el.id}
                data-contextual-layer-row={el.id}
                data-layer-depth={depth}
                onClick={() => {
                  clearHoveredLayerId(el.id);
                  onSelect(new Set([el.id]));
                }}
                onMouseEnter={() => setHoveredLayerId(el.id)}
                onMouseLeave={() => clearHoveredLayerId(el.id)}
                style={{ paddingLeft: `${depth * INDENT_PER_LEVEL + BASE_PADDING}px` }}
                className={`group relative flex items-center justify-between h-[26px] shrink-0 rounded-ctl text-row transition-colors duration-micro ease-snap cursor-default pr-1.5 ${
                  isSelected ? "bg-selection text-ink" : "text-ink-dim hover:bg-raised"
                } ${isHidden ? "opacity-50" : ""}`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute left-1 top-1/2 -translate-y-1/2 w-0.5 h-3.5 rounded-full bg-brand pointer-events-none"
                  />
                )}

                {hasChildren ? (
                  <button
                    type="button"
                    data-contextual-layer-toggle={el.id}
                    onClick={(e) => toggleExpand(e, el.id)}
                    title={isExpanded ? t("layers.collapse") : t("layers.expand")}
                    aria-label={isExpanded ? t("layers.collapse") : t("layers.expand")}
                    className="relative w-3.5 h-3.5 flex items-center justify-center text-ink-dim hover:text-ink cursor-default shrink-0 rounded-ctl hover:bg-raised"
                  >
                    {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  </button>
                ) : (
                  <span className={depth === 0 ? "w-1.5 h-3.5 shrink-0" : "w-3.5 h-3.5 shrink-0"} />
                )}

                <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
                  {getElementIcon(el)}
                  <span
                    onMouseEnter={(e) => titleIfElided(e.currentTarget, label)}
                    className={`truncate flex-1 select-none ${
                      isComponent && !isSelected ? "text-component" : ""
                    }`}
                  >
                    {label}
                  </span>
                </div>

                <div
                  className={`relative ml-auto shrink-0 h-3.5 items-center pl-1.5 rounded-ctl z-10 ${
                    actionsPinned ? "flex" : "hidden group-hover:flex"
                  }`}
                >
                  <div className="flex items-center">
                    <button
                      type="button"
                      data-contextual-layer-lock={el.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleLock(el.id, el.locked !== true);
                      }}
                      title={isLocked ? t("layers.unlock") : t("layers.lock")}
                      aria-label={isLocked ? t("layers.unlock") : t("layers.lock")}
                      className={`flex items-center justify-center p-0.5 rounded-ctl transition-opacity cursor-default hover:text-ink duration-micro ease-snap ${
                        isLocked ? "opacity-100 text-ink-dim" : "opacity-0 group-hover:opacity-100 text-ink-muted"
                      }`}
                    >
                      {isLocked ? <Lock size={12} /> : <LockOpen size={12} />}
                    </button>
                    <button
                      type="button"
                      data-contextual-layer-visibility={el.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleVisibility(el.id, el.visible === false);
                      }}
                      title={isHidden ? t("layers.show") : t("layers.hide")}
                      aria-label={isHidden ? t("layers.show") : t("layers.hide")}
                      className={`flex items-center justify-center p-0.5 rounded-ctl transition-opacity cursor-default hover:text-ink duration-micro ease-snap ${
                        isHidden ? "opacity-100 text-ink-dim" : "opacity-0 group-hover:opacity-100 text-ink-muted"
                      }`}
                    >
                      {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Collapsible>
    </div>
  );
}
