import { useCallback, useRef, useState } from "preact/hooks";
import { focusAndSelectOnMount, mergeRefs, useRefEffect } from "./hooks/lifecycle";
import { useWindowKeydown } from "./hooks/useWindowKeydown";
import { createPortal } from "preact/compat";
import { MoreHorizontal, X } from "lucide-react";
import { t } from "../i18n";
import type { VersionSummary } from "../core/persistence/autosave-controller";
import { TITLE_BAR_HEIGHT } from "./toolbar/titlebar-layout";
import { Button } from "./Button";
import { INLINE_RENAME_INPUT_CLASS } from "./rename-style";
import { ContextMenu, type ContextMenuEntry } from "./context-menu/ContextMenu";
import { ROW_SPREAD_GAP_CLASS } from "./row-style";

const CLICK_SETTLE_MS = 300;

interface HistoryPanelProps {
  versions: VersionSummary[];
  previewingId: string | null;
  hidden?: boolean;
  onClose: () => void;
  onPreview: (id: string) => void | Promise<void>;
  onExitPreview: () => void;
  onRestore: (id: string) => void;
  onName: (id: string, label: string) => void;
  onDelete: (id: string) => void;
  onExport: (id: string) => void;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString();
}

function versionName(v: VersionSummary): string {
  if (v.named && v.label) return v.label;
  if (v.kind === "pre-restore") return t("history.beforeRestore");
  if (v.kind === "restored") return t("history.restored");
  return t("history.auto");
}

function versionMenu(
  v: VersionSummary,
  handlers: Pick<HistoryPanelProps, "onRestore" | "onExport" | "onDelete">
): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [
    { id: "restore", label: t("history.restore"), onSelect: () => handlers.onRestore(v.id) },
    { id: "export", label: t("history.export"), onSelect: () => handlers.onExport(v.id) }
  ];
  if (!v.named) {
    entries.push(
      { separator: true },
      { id: "delete", label: t("history.delete"), onSelect: () => handlers.onDelete(v.id) }
    );
  }
  return entries;
}

export function HistoryPanel(props: HistoryPanelProps) {
  const { versions, onClose, onName, previewingId, onPreview, onExitPreview, hidden = false } = props;
  const [namingId, setNamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState<{ id: string; el: HTMLElement } | null>(null);
  const panelHost = useRefEffect<HTMLDivElement>(() => clearPendingToggle);

  const pendingToggle = useRef<number | null>(null);
  const clearPendingToggle = useCallback(() => {
    if (pendingToggle.current !== null) {
      clearTimeout(pendingToggle.current);
      pendingToggle.current = null;
    }
  }, []);

  const scheduleToggle = useCallback(
    (v: VersionSummary) => {
      clearPendingToggle();
      pendingToggle.current = window.setTimeout(() => {
        pendingToggle.current = null;
        if (previewingId === v.id) onExitPreview();
        else void onPreview(v.id);
      }, CLICK_SETTLE_MS);
    },
    [clearPendingToggle, previewingId, onPreview, onExitPreview]
  );

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key !== "Escape") return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    if (menu) return;
    if (pendingToggle.current !== null) {
      clearPendingToggle();
      return;
    }
    if (previewingId) {
      onExitPreview();
      return;
    }
    onClose();
  };
  const keyHost = useWindowKeydown(onKeyDown, [menu, previewingId, onExitPreview, onClose, clearPendingToggle]);

  const startNaming = useCallback((v: VersionSummary) => {
    setNamingId(v.id);
    setDraft(v.named && v.label ? v.label : "");
  }, []);

  const commitName = useCallback(
    (id: string) => {
      const trimmed = draft.trim();
      if (trimmed) onName(id, trimmed);
      setNamingId(null);
      setDraft("");
    },
    [draft, onName]
  );

  const cancelName = useCallback(() => {
    setNamingId(null);
    setDraft("");
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);
  const menuVersion = menu ? versions.find((v) => v.id === menu.id) : undefined;

  return (
    <div
      ref={mergeRefs(panelHost, keyHost)}
      data-history-panel="true"
      style={{ top: TITLE_BAR_HEIGHT + 16 }}
      className={`fixed right-3 w-72 max-h-[calc(100vh-140px)] rounded-panel bg-panel shadow-popover z-50 flex flex-col overflow-hidden transition-[opacity,transform] duration-base ease-snap ${
        hidden ? "opacity-0 scale-95 -translate-y-1 pointer-events-none" : "opacity-100 scale-100 translate-y-0"
      }`}
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-rule">
        <span className="font-sans text-displaySm text-ink">{t("history.title")}</span>
        <Button size="icon" variant="ghost" onClick={onClose} title={t("history.close")} aria-label={t("history.close")}>
          <X size={13} />
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {versions.length === 0 ? (
          <div className="p-4 text-ui text-ink-muted">{t("history.empty")}</div>
        ) : (
          <ul className="divide-y divide-rule">
            {versions.map((v) => {
              const previewing = previewingId === v.id;
              return (
              <li
                key={v.id}
                data-history-row={v.id}
                data-previewing={previewing ? "true" : undefined}
                onClick={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.closest("button, input")) return;
                  scheduleToggle(v);
                }}
                className={`p-3 transition-colors duration-micro ease-snap ${
                  previewing ? "bg-selection" : "hover:bg-raised"
                }`}
              >
                <div className={ROW_SPREAD_GAP_CLASS}>
                  {namingId === v.id ? (
                    <input
                      ref={focusAndSelectOnMount}
                      data-history-rename={v.id}
                      type="text"
                      name="history-name"
                      value={draft}
                      aria-label={t("history.rename")}
                      placeholder={t("history.rename")}
                      onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
                      onBlur={() => commitName(v.id)}
                      onKeyDown={(e) => {
                        if ((e as KeyboardEvent).isComposing || (e as KeyboardEvent).keyCode === 229) return;
                        if ((e as KeyboardEvent).key === "Enter") {
                          e.preventDefault();
                          commitName(v.id);
                        } else if ((e as KeyboardEvent).key === "Escape") {
                          cancelName();
                        }
                      }}
                      className={`${INLINE_RENAME_INPUT_CLASS} min-w-0 flex-1`}
                    />
                  ) : (
                    <span
                      title={t("history.renameHint")}
                      onDblClick={() => {
                        clearPendingToggle();
                        startNaming(v);
                      }}
                      className="flex min-w-0 items-center gap-1 text-row text-ink select-none"
                    >
                      {v.named && (
                        <span aria-hidden="true" className="flex-none text-ink-dim">
                          ★
                        </span>
                      )}
                      <span className="truncate">{versionName(v)}</span>
                    </span>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    title={t("history.moreMenu")}
                    aria-label={t("history.moreMenu")}
                    aria-haspopup="menu"
                    aria-expanded={menu?.id === v.id}
                    onClick={(e) => {
                      const el = e.currentTarget as HTMLElement;
                      setMenu((m) => (m?.id === v.id ? null : { id: v.id, el }));
                    }}
                  >
                    <MoreHorizontal size={13} />
                  </Button>
                </div>
                <div className="mt-0.5 truncate text-meta tabular-nums text-ink-dim">
                  {formatTime(v.createdAt)} · {formatBytes(v.sizeBytes)}
                </div>
              </li>
              );
            })}
          </ul>
        )}
      </div>
      {menu && menuVersion &&
        createPortal(
          <ContextMenu anchor={menu.el} entries={versionMenu(menuVersion, props)} onClose={closeMenu} />,
          document.body
        )}
    </div>
  );
}
