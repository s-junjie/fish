import { useState, useRef } from "preact/hooks";
import { focusAndSelectOnMount } from "../hooks/lifecycle";
import { Page } from "../../core/dsl/types";
import { t } from "../../i18n";
import { Plus, File } from "lucide-react";
import { RailSectionHeader } from "./RailSectionHeader";
import { Button } from "../Button";
import { INLINE_RENAME_INPUT_CLASS } from "../rename-style";

interface PageSectionProps {
  pages: Page[];
  activePageId?: string;
  onSelectPage?: (pageId: string) => void;
  onAddPage?: () => void;
  onStartRenamePage?: (pageId: string) => void;
  onRenamePage?: (pageId: string, newName: string) => void;
  onDeletePage?: (pageId: string) => void;
  onDuplicatePage?: (pageId: string) => void;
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
  onPageContextMenu,
  renamingPageId,
  onCancelRenamePage
}: PageSectionProps) {
  const [isPagesCollapsed, setIsPagesCollapsed] = useState(false);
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

      {!isPagesCollapsed && (
        <div className="px-2 pb-2 space-y-0.5 max-h-48 overflow-y-auto">
          {pages.map((page) => {
            const isActive = page.id === activePageId;
            const isRenamingThis = renamingPageId === page.id;

            return (
              <div
                key={page.id}
                data-page-id={page.id}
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
                className={`group relative flex items-center justify-between h-[26px] rounded-ctl text-ui transition-colors duration-micro ease-snap cursor-default ${
                  isActive
                    ? "bg-selection text-ink"
                    : "text-ink-dim hover:text-ink hover:bg-raised"
                }`}
                style={{ paddingLeft: "22px", paddingRight: "10px" }}
              >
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
      )}
    </div>
  );
}
