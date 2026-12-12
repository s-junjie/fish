import type { ComponentChildren } from "preact";
import { useState, useRef } from "preact/hooks";
import { createPortal } from "preact/compat";
import { Search, Scissors, Sparkles, Image, Package, Upload, Aperture, Film, Download } from "lucide-react";
import { t } from "../../i18n";
import { installPluginFile, installPluginOnline, pluginList as pluginListSignal, removePlugin } from "../../core/plugins/store";
import { fetchPluginCatalog } from "../../core/plugins/catalog";
import type { PluginManifest } from "../../core/plugins/manifest";
import { ContextMenu } from "../context-menu/ContextMenu";
import { useDismiss } from "../hooks/useDismiss";
import { usePickerFocus } from "../hooks/picker-focus";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import { useSignalValue } from "../hooks/useSignalValue";
import { Button } from "../Button";
import { SUB_LABEL_CLASS } from "../label-tier";

interface ResourcesPopoverProps {
  onClose: () => void;
  onOpenPlugin: (pluginId: string) => void;
  anchorRef?: { current: HTMLElement | null };
}

interface Row {
  id: string;
  name: string;
  description: string;
  icon: string;
  manifest: PluginManifest;
  installed: boolean;
  updateAvailable?: PluginManifest;
}

function isNewerVersion(remote: string, installed: string): boolean {
  const r = remote.split(".").map((x) => parseInt(x, 10) || 0);
  const inst = installed.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(r.length, inst.length); i++) {
    const rv = r[i] ?? 0;
    const iv = inst[i] ?? 0;
    if (rv > iv) return true;
    if (rv < iv) return false;
  }
  return false;
}

const MENU_INSIDE = "[data-plugin-menu]";

interface PluginRowProps {
  item: Row;
  iconNode: ComponentChildren;
  installingId: string | null;
  onActivate?: (row: Row) => void;
  onContextMenu?: (e: MouseEvent) => void;
  onOnlineInstall: (e: Event, manifest: PluginManifest) => void;
}

function PluginRow({ item, iconNode, installingId, onActivate, onContextMenu, onOnlineInstall }: PluginRowProps) {
  const isRowInstalling = installingId === item.id;
  const actionManifest = item.installed ? item.updateAvailable : item.manifest;
  const actionLabel = item.installed
    ? isRowInstalling
      ? t("plugins.updating")
      : t("plugins.update")
    : isRowInstalling
      ? t("plugins.installing")
      : t("plugins.install");

  return (
    <div
      onClick={onActivate ? () => onActivate(item) : undefined}
      onContextMenu={onContextMenu}
      className={`flex items-center gap-2.5 px-2 py-2 rounded-ctl hover:bg-surface text-left transition-colors group font-sans ${
        item.installed ? "cursor-pointer" : ""
      }`}
    >
      <div className="w-7 h-7 rounded-ctl bg-raised border border-rule flex items-center justify-center flex-none group-hover:border-rule-strong">
        {iconNode}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-ui font-medium text-ink truncate font-sans">
            {item.name}
          </span>
          {item.installed && (
            <span className="text-micro text-ink-muted/60 font-sans">
              v{item.manifest.version}
            </span>
          )}
        </div>
        <div className="text-row leading-snug text-ink-muted break-words font-sans">
          {item.description}
        </div>
      </div>
      {actionManifest && (
        <Button
          variant="boxed"
          size="text"
          disabled={isRowInstalling}
          onClick={(e) => {
            e.stopPropagation();
            void onOnlineInstall(e, actionManifest);
          }}
          className={`flex items-center gap-1 shrink-0 ${item.installed ? "text-brand" : ""}`}
          title={item.updateAvailable ? `v${item.manifest.version} → v${item.updateAvailable.version}` : undefined}
        >
          <Download size={12} className="flex-none" />
          <span>{actionLabel}</span>
        </Button>
      )}
    </div>
  );
}

export function ResourcesPopover({ onClose, onOpenPlugin, anchorRef }: ResourcesPopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pickerHost = usePickerFocus();
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [remotePlugins, setRemotePlugins] = useState<PluginManifest[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const pluginList = useSignalValue(pluginListSignal);

  const containerHost = useDismiss(onClose, containerRef, anchorRef, [MENU_INSIDE]);

  const catalogHost = useRefEffect<HTMLDivElement>(() => {
    inputRef.current?.focus();
    let unmounted = false;
    fetchPluginCatalog()
      .then((cat) => {
        if (!unmounted && Array.isArray(cat.plugins)) {
          setRemotePlugins(cat.plugins);
        }
      })
      .catch(() => {});
    return () => {
      unmounted = true;
    };
  });

  const remoteMap = new Map<string, PluginManifest>(remotePlugins.map((m) => [m.id, m]));
  const installedMap = new Map<string, PluginManifest>(pluginList.items.map((m) => [m.id, m]));

  const installedRows: Row[] = pluginList.items.map((manifest) => {
    const remote = remoteMap.get(manifest.id);
    const updateAvailable = remote && isNewerVersion(remote.version, manifest.version) ? remote : undefined;
    return {
      id: manifest.id,
      name: manifest.name,
      description: manifest.description,
      icon: manifest.icon as string,
      manifest,
      installed: true,
      updateAvailable
    };
  });

  const availableRows: Row[] = remotePlugins
    .filter((manifest) => !installedMap.has(manifest.id))
    .map((manifest) => ({
      id: manifest.id,
      name: manifest.name,
      description: manifest.description,
      icon: manifest.icon as string,
      manifest,
      installed: false
    }));

  const filterRows = (list: Row[]) => {
    if (!query.trim()) return list;
    const q = query.toLowerCase();
    return list.filter((item) => item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q));
  };

  const filteredInstalled = filterRows(installedRows);
  const filteredAvailable = filterRows(availableRows);

  const pickFile = () => {
    setError(null);
    fileRef.current?.click();
  };

  const installAndOpen = async (file: File) => {
    setInstalling(true);
    setError(null);
    try {
      const manifest = await installPluginFile(file);
      onOpenPlugin(manifest.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  };

  const handleOnlineInstall = async (e: Event, manifest: PluginManifest) => {
    e.stopPropagation();
    setInstallingId(manifest.id);
    setError(null);
    try {
      await installPluginOnline(manifest);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingId(null);
    }
  };

  const activate = (row: Row) => {
    if (row.installed) {
      onOpenPlugin(row.id);
      onClose();
    }
  };

  const renderPluginIcon = (icon: string) => {
    switch (icon) {
      case "scissors":
        return <Scissors size={14} className="text-ink-dim group-hover:text-ink transition-colors" />;
      case "aperture":
        return <Aperture size={14} className="text-ink-dim group-hover:text-ink transition-colors" />;
      case "film":
        return <Film size={14} className="text-ink-dim group-hover:text-ink transition-colors" />;
      case "sparkles":
        return <Sparkles size={14} className="text-ink-dim group-hover:text-ink transition-colors" />;
      case "image":
        return <Image size={14} className="text-ink-dim group-hover:text-ink transition-colors" />;
      default:
        return <Package size={14} className="text-ink-dim group-hover:text-ink transition-colors" />;
    }
  };

  return (
    <div className="absolute bottom-11 left-1/2 -translate-x-1/2 z-50">
      <input
        ref={fileRef}
        type="file"
        name="resource-file"
        accept=".js,text/javascript"
        className="hidden"
        onChange={(e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (file) void installAndOpen(file);
          (e.target as HTMLInputElement).value = "";
        }}
      />
      <div
        ref={mergeRefs(containerHost, catalogHost, pickerHost)}
        className="w-96 bg-panel border border-rule-strong shadow-popover rounded-panel overflow-hidden flex flex-col font-sans select-none animate-pop-in"
      >
        {}
        <div className="p-2 border-b border-rule">
          <div className="relative flex items-center">
            <Search size={13} className="absolute left-2.5 text-ink-muted pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              name="resource-search"
              value={query}
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              onCompositionEnd={(e) => setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.isComposing || (e as any).keyCode === 229) return;
              }}
              placeholder={t("resources.searchPlaceholder")}
              className="w-full h-8 pl-8 pr-2.5 bg-field text-ink placeholder:text-ink-muted text-ui rounded-ctl border border-rule focus:outline-none focus:border-brand font-sans"
            />
          </div>
        </div>

        <div className="p-1.5 max-h-96 overflow-y-auto flex flex-col gap-0.5 font-sans">
          {filteredInstalled.length === 0 && filteredAvailable.length === 0 ? (
            <div className="py-6 text-center text-ui text-ink-muted font-sans">
              {query.trim() ? t("resources.noResults") : t("plugins.empty")}
            </div>
          ) : (
            <>
              {filteredInstalled.length > 0 && (
                <div className="flex flex-col gap-0.5">
                  {filteredAvailable.length > 0 && (
                    <div className={`px-2 py-1 ${SUB_LABEL_CLASS}`}>{t("plugins.installed")}</div>
                  )}
                  {filteredInstalled.map((item) => (
                    <PluginRow
                      key={item.id}
                      item={item}
                      iconNode={renderPluginIcon(item.icon)}
                      installingId={installingId}
                      onActivate={activate}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setMenu({ x: e.clientX, y: e.clientY, id: item.id });
                      }}
                      onOnlineInstall={handleOnlineInstall}
                    />
                  ))}
                </div>
              )}

              {filteredAvailable.length > 0 && (
                <div className="flex flex-col gap-0.5 mt-1 border-t border-rule pt-1">
                  <div className={`px-2 py-1 ${SUB_LABEL_CLASS}`}>{t("plugins.available")}</div>
                  {filteredAvailable.map((item) => (
                    <PluginRow
                      key={item.id}
                      item={item}
                      iconNode={renderPluginIcon(item.icon)}
                      installingId={installingId}
                      onOnlineInstall={handleOnlineInstall}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="px-3 py-2 border-t border-rule text-ui text-measure-coral font-sans break-words"
          >
            {error}
          </div>
        )}

        <div className="p-1.5 pt-0">
          <button
            type="button"
            disabled={installing}
            onClick={pickFile}
            className="flex w-full items-center gap-2 px-2 py-1.5 rounded-ctl text-ui text-ink-muted hover:text-ink hover:bg-surface transition-colors font-sans disabled:opacity-60"
          >
            <Upload size={13} className="flex-none" />
            <span className="truncate">
              {installing ? t("plugins.installing") : t("plugins.loadFile")}
            </span>
          </button>
        </div>
      </div>

      {menu &&
        createPortal(
          <div data-plugin-menu>
            <ContextMenu
              x={menu.x}
              y={menu.y}
              onClose={() => setMenu(null)}
              entries={[
                {
                  id: "remove",
                  label: t("plugins.remove"),
                  onSelect: () => {
                    void removePlugin(menu.id);
                    setMenu(null);
                  }
                }
              ]}
            />
          </div>,
          document.body
        )}
    </div>
  );
}
