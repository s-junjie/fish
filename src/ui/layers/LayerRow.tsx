import type { Ref } from "preact";
import type { DesignElement } from "../../core/dsl/types";
import { describeInteraction } from "../../core/dsl/interactions";
import { elementHasStateOverrides } from "../../core/prototype/element-states";
import { t } from "../../i18n";
import { ChevronDown, ChevronRight, Eye, EyeOff, Link2, Globe, Loader2, Lock, LockOpen, AlertTriangle, MousePointerClick, Ungroup } from "lucide-react";
import { getElementIcon } from "./layer-icons";
import { DARK_RING_CLASS } from "../ring-style";
import { INLINE_RENAME_INPUT_CLASS } from "../rename-style";
import type { LayerDropSlot } from "./layer-reorder";
import { textFontStatus } from "../../core/fonts/font-status";
import { fontStatusRevision } from "../../core/fonts/font-status";
import { useSignalValue } from "../hooks/useSignalValue";
import { openMissingFonts } from "../missing-fonts";

export const INDENT_PER_LEVEL = 12;
export const BASE_PADDING = 6;

export interface LayerRowProps {
  el: DesignElement;
  depth: number;
  isSelected: boolean;
  insideSelectedSubtree: boolean;
  isRenaming: boolean;
  isDerived: boolean;
  derivedCanOverride: boolean;
  isCollapsed: boolean;
  hasChildren: boolean;
  showRowActions: boolean;
  dropPosition: LayerDropSlot | null;
  renameDraft: string;
  renameInputRef: Ref<HTMLInputElement>;
  externalAsset: { assetId: string; title: string; active: boolean } | null;
  isEmbedding: boolean;
  isOutOfFlow?: boolean;
  themeModeLabel?: string;
  numberModeLabel?: string;
  handlers: {
    onSelect: (e: MouseEvent) => void;
    onToggleCollapse: (e: MouseEvent) => void;
    onStartRename: () => void;
    onRenameDraft: (value: string) => void;
    onCommitRename: () => void;
    onCancelRename: () => void;
    onToggleLock: () => void;
    onToggleVisibility: () => void;
    onContextMenu: (e: MouseEvent) => void;
    onOpenExternalMenu: (anchor: HTMLElement) => void;
    onDragStart: (e: DragEvent) => void;
    onDragOver: (e: DragEvent) => void;
    onDragLeave: () => void;
    onDrop: (e: DragEvent) => void;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
  };
}

export function LayerRow({
  el,
  depth,
  isSelected,
  insideSelectedSubtree,
  isRenaming,
  isDerived,
  derivedCanOverride,
  isCollapsed,
  hasChildren,
  showRowActions,
  dropPosition,
  renameDraft,
  renameInputRef,
  externalAsset,
  isEmbedding,
  isOutOfFlow,
  themeModeLabel,
  numberModeLabel,
  handlers
}: LayerRowProps) {
  const rowSurface = isSelected
    ? "bg-selection text-ink"
    : insideSelectedSubtree
      ? "text-ink-dim hover:bg-selection-hover"
      : "text-ink-dim hover:bg-raised";
const actionSurface = isSelected
    ? "bg-selection-solid"
    : insideSelectedSubtree
      ? "bg-selection-subtree-solid group-hover:bg-selection-subtree-hover-solid"
      : "bg-panel group-hover:bg-raised";
const actionHoverSurface = isSelected
    ? "group-hover:bg-selection-solid"
    : insideSelectedSubtree
      ? "group-hover:bg-selection-subtree-hover-solid"
      : "group-hover:bg-raised";

  useSignalValue(fontStatusRevision);
const missingFont = (() => {
    const font = textFontStatus(el);
    return font?.status === "missing" ? font.family : null;
  })();

const actionsPinned =
    Boolean(missingFont) ||
    Boolean(externalAsset) ||
    Boolean(isOutOfFlow) ||
    Boolean(showRowActions && (el.locked || el.visible === false));

const marksYieldOnHover =
    showRowActions && !actionsPinned
      ? "group-hover:opacity-0 transition-opacity duration-micro ease-snap"
      : "";

const titleIfElided = (node: HTMLElement) => {
    node.title = node.scrollWidth > node.clientWidth + 1 ? el.name || el.type : "";
  };

  return (
    <div className="select-none relative">
      {dropPosition === "above" && (
        <div
          data-testid="layer-drop-indicator"
          style={{ left: `${depth * INDENT_PER_LEVEL + BASE_PADDING}px`, right: "6px" }}
          className={`absolute -top-[1.5px] h-[2px] bg-brand z-30 pointer-events-none rounded-full flex items-center ${DARK_RING_CLASS}`}
        >
          <div className="absolute -left-1 w-2 h-2 rounded-full bg-brand border border-surface" />
        </div>
      )}
      {dropPosition === "below" && (
        <div
          data-testid="layer-drop-indicator"
          style={{ left: `${depth * INDENT_PER_LEVEL + BASE_PADDING}px`, right: "6px" }}
          className={`absolute -bottom-[1.5px] h-[2px] bg-brand z-30 pointer-events-none rounded-full flex items-center ${DARK_RING_CLASS}`}
        >
          <div className="absolute -left-1 w-2 h-2 rounded-full bg-brand border border-surface" />
        </div>
      )}
      {dropPosition === "inside" && (
        <div className="absolute inset-0 border-2 border-brand bg-brand-wash rounded-ctl pointer-events-none z-20" />
      )}

      <div
        data-layer-row={el.id}
        title={isDerived && !derivedCanOverride ? t("component.derivedChildLocked") : undefined}
        draggable={!isRenaming && !el.locked && !isDerived}
        onDragStart={handlers.onDragStart}
        onDragOver={handlers.onDragOver}
        onDragLeave={handlers.onDragLeave}
        onDrop={handlers.onDrop}
        onClick={handlers.onSelect}
        onContextMenu={handlers.onContextMenu}
        onMouseEnter={handlers.onMouseEnter}
        onMouseLeave={handlers.onMouseLeave}
        style={{ paddingLeft: `${depth * INDENT_PER_LEVEL + BASE_PADDING}px` }}
className={`group relative flex items-center justify-between py-1.5 rounded-ctl text-row transition-colors duration-micro ease-snap cursor-default pr-1.5 ${rowSurface} ${el.visible === false ? "opacity-50" : ""
          }`}
      >
        {isSelected && (
          <span
            aria-hidden="true"
            data-layer-selected-bar={el.id}
            className="absolute left-1 top-1/2 -translate-y-1/2 w-0.5 h-3.5 rounded-full bg-brand pointer-events-none"
          />
        )}
        {hasChildren ? (
          <button
            type="button"
            onClick={handlers.onToggleCollapse}
            className="relative w-3.5 h-3.5 flex items-center justify-center text-ink-dim hover:text-ink cursor-default shrink-0 rounded-ctl hover:bg-raised"
            title={isCollapsed ? t("layers.expand") : t("layers.collapse")}
          >
            <span aria-hidden="true" className="absolute -inset-x-1.5 -inset-y-2" />
            {isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
          </button>
        ) : (
          <span className={depth === 0 ? "w-1.5 h-3.5 shrink-0" : "w-3.5 h-3.5 shrink-0"} />
        )}

        <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
          {getElementIcon(el)}

          {isRenaming ? (
            <input
              ref={renameInputRef}
              data-layer-rename={el.id}
              type="text"
              name="layer-name"
              value={renameDraft}
              onInput={(e) => handlers.onRenameDraft((e.target as HTMLInputElement).value)}
              onBlur={handlers.onCommitRename}
              onKeyDown={(e) => {
                if (e.isComposing || (e as any).keyCode === 229) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  handlers.onCommitRename();
                } else if (e.key === "Escape") {
                  handlers.onCancelRename();
                }
              }}
              onClick={(e) => e.stopPropagation()}
              onDblClick={(e) => e.stopPropagation()}
              className={`${INLINE_RENAME_INPUT_CLASS} min-w-[120px]`}
            />
          ) : (
            <span
              onDblClick={(e) => {
                e.stopPropagation();
                if (!isDerived) handlers.onStartRename();
              }}
              onMouseEnter={(e) => titleIfElided(e.currentTarget)}
              className={`truncate flex-1 select-none ${(el.type === "component" || el.type === "instance" || el.type === "componentSet") && !isSelected
                  ? "text-component"
                  : ""
                }`}
            >
              {el.name || el.type}
            </span>
          )}
        </div>

        {el.isMask && (
          <span className={`shrink-0 text-meta bg-brand-wash text-brand-strong border border-brand/30 px-1 py-0.5 rounded-ctl ${marksYieldOnHover}`}>
            Mask
          </span>
        )}

        {el.interactions && el.interactions.length > 0 && (
          <span
            data-layer-link={el.id}
            title={describeInteraction(el.interactions[0])}
            className={`shrink-0 text-ink-dim ${marksYieldOnHover}`}
          >
            <Link2 size={11} />
          </span>
        )}

        {(() => {
          const states: string[] = [];
          if (elementHasStateOverrides(el, "hover")) states.push(t("elementState.hover"));
          if (elementHasStateOverrides(el, "pressed")) states.push(t("elementState.pressed"));
          if (states.length === 0) return null;
          return (
            <span
              data-layer-state={el.id}
              title={states.join(" / ")}
              className={`shrink-0 text-ink-dim ${marksYieldOnHover}`}
            >
              <MousePointerClick size={11} />
            </span>
          );
        })()}

        {el.themeMode && (
          <span
            data-layer-theme-mode={el.id}
            title={`${t("tokens.themeMode")}: ${themeModeLabel || el.themeMode}`}
            className={`shrink-0 text-meta bg-raised text-ink-muted border border-rule px-1 py-0.5 rounded-ctl uppercase ${marksYieldOnHover}`}
          >
            {themeModeLabel || el.themeMode}
          </span>
        )}

        {el.numberMode && (
          <span
            data-layer-number-mode={el.id}
            title={`${t("tokens.numberMode")}: ${numberModeLabel || el.numberMode}`}
            className={`shrink-0 text-meta bg-raised text-ink-muted border border-rule px-1 py-0.5 rounded-ctl uppercase ${marksYieldOnHover}`}
          >
            {numberModeLabel || el.numberMode}
          </span>
        )}

        {isOutOfFlow && (
          <span
            data-layer-out-of-flow={el.id}
            title={t("layers.outOfFlowHint")}
            className="shrink-0 flex items-center p-0.5 ml-1 text-ink-dim"
          >
            <Ungroup size={11} />
          </span>
        )}

        {(showRowActions || externalAsset || missingFont) && (
          <div
            className={`flex h-3.5 items-center pl-1.5 rounded-ctl z-10 ${actionsPinned
                ? `relative ml-auto shrink-0 ${actionSurface}`
                : `absolute right-1.5 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity duration-micro ease-snap ${actionHoverSurface}`
              }`}
          >
            {missingFont && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openMissingFonts();
                }}
                data-layer-missing-font={el.id}
                data-font-family={missingFont}
                title={t("fonts.missingDetail", { family: missingFont })}
                aria-label={t("fonts.missingDetail", { family: missingFont })}
                className="shrink-0 flex items-center text-measure-coral p-0.5 cursor-pointer hover:opacity-80 mr-0.5"
              >
                <AlertTriangle size={11} />
              </button>
            )}
            {externalAsset && (
              <button
                type="button"
                data-layer-external-image={el.id}
                disabled={isEmbedding}
                onClick={(e) => {
                  e.stopPropagation();
                  handlers.onOpenExternalMenu(e.currentTarget as HTMLElement);
                }}
                title={externalAsset.title}
                className="flex items-center justify-center p-0.5 rounded-ctl text-ink-dim hover:text-ink hover:bg-raised transition-[opacity,background-color,color] duration-micro ease-snap cursor-default disabled:cursor-default mr-0.5"
              >
                {isEmbedding ? (
                  <Loader2 size={11} className="animate-spin text-brand-strong" />
                ) : (
                  <Globe size={11} />
                )}
              </button>
            )}

            {showRowActions && (
              <div className="flex items-center">
                <button
                  type="button"
                  data-layer-lock={el.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    handlers.onToggleLock();
                  }}
                  title={el.locked ? t("layers.unlock") : t("layers.lock")}
                  className={`flex items-center justify-center p-0.5 rounded-ctl transition-opacity cursor-default hover:text-ink duration-micro ease-snap ${actionSurface} ${el.locked ? "opacity-100 text-ink-dim" : "opacity-0 group-hover:opacity-100 text-ink-muted"
                    }`}
                >
                  {el.locked ? <Lock size={12} /> : <LockOpen size={12} />}
                </button>
                <button
                  type="button"
                  data-layer-eye={el.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    handlers.onToggleVisibility();
                  }}
                  title={el.visible === false ? t("layers.show") : t("layers.hide")}
                  className={`flex items-center justify-center p-0.5 rounded-ctl transition-opacity cursor-default hover:text-ink duration-micro ease-snap ${actionSurface} ${el.visible === false ? "opacity-100 text-ink-dim" : "opacity-0 group-hover:opacity-100 text-ink-muted"
                    }`}
                >
                  {el.visible === false ? <EyeOff size={12} /> : <Eye size={12} />}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
