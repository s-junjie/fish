import { useState, useRef } from "preact/hooks";
import { focusAndSelectOnMount } from "../hooks/lifecycle";
import { Page } from "../../core/dsl/types";
import { t } from "../../i18n";
import { Plus, File } from "lucide-react";
import { RailSectionHeader } from "./RailSectionHeader";
import { Button } from "../Button";
import { Collapsible } from "../Collapsible";
import { INLINE_RENAME_INPUT_CLASS } from "../rename-style";
import { DARK_RING_CLASS } from "../ring-style";
import { PAGE_DRAG_MIME, PageDropSlot, pageDragActive, readPageDragId } from "./page-drag";

interface PageSectionProps {
  pages: Page[];
  activePageId?: string;
  onSelectPage?: (pageId: string) => void;
  onAddPage?: () => void;
  onStartRenamePage?: (pageId: string) => void;
  onRenamePage?: (pageId: string, newName: string) => void;
  onDeletePage?: (pageId: string) => void;
  onDuplicatePage?: (pageId: string) => void;
  onReorderPage?: (sourceId: string, targetId: string, position: "before" | "after") => void;
  onPageContextMenu?: (e: MouseEvent, page: Page) => void;
  renamingPageId?: string | null;
  onCancelRenamePage?: () => void;
}

export function PageSection({
  pages,
  activePageId,
  onSelectPage,
  onAddPage,
  onStartRenamePage,
  onRenamePage,
  onDeletePage,
  onDuplicatePage,
  onReorderPage,
  onPageContextMenu,
  renamingPageId,
  onCancelRenamePage
}: PageSectionProps) {
  const [isPagesCollapsed, setIsPagesCollapsed] = useState(false);
  const [dropSlot, setDropSlot] = useState<{ id: string; position: PageDropSlot } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dragPageIdRef = useRef<string | null>(null);
  const renameSettledRef = useRef(false);
  const [renameDraft, setRenameDraft] = useState<{ id: string | null; text: string } | null>(null);
  const renameSeeded = useRef<string | null>(null);
  const currentRenameId = renamingPageId ?? null;
  if (currentRenameId && renameSeeded.current !== currentRenameId) {
    renameSeeded.current = currentRenameId;
    renameSettledRef.current = false;
    setRenameDraft(null);
  } else if (!currentRenameId) {
    renameSeeded.current = null;
  }
  const seededName = pages.find((p) => p.id === renamingPageId)?.name ?? "";
  const pageRenameDraft =
    renameDraft && renameDraft.id === (renamingPageId ?? null) ? renameDraft.text : seededName;
  const setPageRenameDraft = (text: string) => setRenameDraft({ id: renamingPageId ?? null, text });

  const handleContextMenu = (e: MouseEvent, page: Page) => {
    e.preventDefault();
    e.stopPropagation();
    onPageContextMenu?.(e, page);
  };

  const endRename = (pageId: string, commit: boolean) => {
    if (renameSettledRef.current) return;
    renameSettledRef.current = true;
    const trimmed = pageRenameDraft.trim();
    if (commit && trimmed && onRenamePage) onRenamePage(pageId, trimmed);
    onCancelRenamePage?.();
  };

  const markSlot = (id: string, position: PageDropSlot) =>
    setDropSlot((cur) => (cur && cur.id === id && cur.position === position ? cur : { id, position }));

  const clearDrag = () => {
    dragPageIdRef.current = null;
    setDropSlot(null);
  };

  return (
    <div data-pages-section="true" className="shrink-0">
      <RailSectionHeader
        label={t("pages.title")}
        collapsed={isPagesCollapsed}
        onToggle={() => setIsPagesCollapsed((prev) => !prev)}
        trailing={
          onAddPage ? (
            <Button
              size="icon"
              type="button"
              onClick={onAddPage}
              title={t("pages.add")}
            >
              <Plus size={13} />
            </Button>
          ) : null
        }
      />

      <Collapsible open={!isPagesCollapsed}>
        <div
          ref={listRef}
          onDragLeave={(e) => {
            const next = e.relatedTarget as Node | null;
            if (!next || !listRef.current?.contains(next)) setDropSlot(null);
          }}
          className="px-2 pb-1 space-y-0.5 max-h-48 overflow-y-auto"
        >
          {pages.map((page) => {
            const isActive = page.id === activePageId;
            const isRenamingThis = renamingPageId === page.id;
            const canDrag = Boolean(onReorderPage) && !isRenamingThis;
            const slot = dropSlot?.id === page.id ? dropSlot.position : null;

            return (
              <div
                key={page.id}
                data-page-id={page.id}
                draggable={canDrag}
                onDragStart={(e) => {
                  if (!canDrag) return;
                  dragPageIdRef.current = page.id;
                  e.dataTransfer?.setData(PAGE_DRAG_MIME, page.id);
                  if (e.dataTransfer) {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setDragImage(e.currentTarget as HTMLElement, 12, 13);
                  }
                }}
                onDragOver={(e) => {
                  if (!pageDragActive(e.dataTransfer)) return;
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                  if (dragPageIdRef.current === page.id) {
                    setDropSlot(null);
                    return;
                  }
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  markSlot(page.id, e.clientY - rect.top < rect.height / 2 ? "above" : "below");
                }}
                onDrop={(e) => {
                  const sourceId = readPageDragId(e.dataTransfer) ?? dragPageIdRef.current;
                  const position = slot;
                  clearDrag();
                  if (!sourceId || sourceId === page.id || !position) return;
                  e.preventDefault();
                  onReorderPage?.(sourceId, page.id, position === "above" ? "before" : "after");
                }}
                onDragEnd={clearDrag}
                onClick={() => {
                  if (!isRenamingThis && onSelectPage) {
                    onSelectPage(page.id);
                  }
                }}
                onDblClick={(e) => {
                  e.stopPropagation();
                  onStartRenamePage?.(page.id);
                }}
                onContextMenu={(e) => handleContextMenu(e, page)}
                className={`group relative flex items-center justify-between h-[27px] rounded-ctl text-ui transition-colors duration-micro ease-snap cursor-default ${
                  isActive
                    ? "bg-selection text-ink"
                    : "text-ink-dim hover:text-ink hover:bg-raised"
                }`}
                style={{ paddingLeft: "12px", paddingRight: "8px" }}
              >
                {slot && (
                  <div
                    data-testid="page-drop-indicator"
                    className={`absolute left-1 right-1 h-[2px] bg-brand z-30 pointer-events-none rounded-full flex items-center ${DARK_RING_CLASS} ${
                      slot === "above" ? "-top-[1.5px]" : "-bottom-[1.5px]"
                    }`}
                  >
                    <div className="absolute -left-1 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-brand border border-surface" />
                  </div>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    data-page-selected-bar={page.id}
                    className="absolute left-1 top-1/2 -translate-y-1/2 w-0.5 h-3.5 rounded-full bg-brand pointer-events-none"
                  />
                )}
                <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
                  <File size={13} className={isActive ? "text-ink shrink-0" : "text-ink-muted shrink-0"} />
                  {isRenamingThis ? (
                    <input
                      ref={focusAndSelectOnMount}
                      data-page-rename={page.id}
                      type="text"
                      name="page-name"
                      value={pageRenameDraft}
                      onInput={(e) => setPageRenameDraft((e.target as HTMLInputElement).value)}
                      onBlur={() => endRename(page.id, true)}
                      onKeyDown={(e) => {
                        if (e.isComposing || (e as any).keyCode === 229) return;
                        if (e.key === "Enter") {
                          e.preventDefault();
                          endRename(page.id, true);
                        } else if (e.key === "Escape") {
                          endRename(page.id, false);
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                      onDblClick={(e) => e.stopPropagation()}
                      className={INLINE_RENAME_INPUT_CLASS}
                    />
                  ) : (
                    <span className="truncate select-none">{page.name}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Collapsible>
    </div>
  );
}
