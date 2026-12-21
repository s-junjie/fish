import { memo } from "preact/compat";
import { useRef, useState } from "preact/hooks";
import { Moon, PictureInPicture2, Sun } from "lucide-react";
import { formatZoomPercent } from "../../core/geometry/viewport";
import { t } from "../../i18n";
import { CHROME_BAR_CLASS, CHROME_ICON, CHROME_SEPARATOR_CLASS, CHROME_SLOT_CLASS, CHROME_STATE_IDLE, CHROME_STATE_OPEN } from "../chrome-style";
import { useDismiss } from "../hooks/useDismiss";
import { useSignalValue } from "../hooks/useSignalValue";
import {
  MENU_ITEM_CLASS,
  MENU_SEPARATOR_CLASS,
  MENU_SHORTCUT_CLASS,
  MENU_SURFACE_CLASS
} from "../menu-style";
import { PANEL_FLOAT_INSET } from "../panel-shell-style";
import {
  DEFAULT_RIGHT_WIDTH,
  contextualCardOpen,
  rightPanelOpen,
  rightPanelPlacement,
  toggleContextualCardOpen,
  toggleUiTheme,
  uiTheme
} from "../workspace-state";

interface BottomControlsPillProps {
  hidden?: boolean;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  onZoomActualSize: () => void;
}

export const BottomControlsPill = memo(function BottomControlsPill({
  hidden = false,
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  onZoomActualSize
}: BottomControlsPillProps) {
  const theme = useSignalValue(uiTheme);
  const ctxOpen = useSignalValue(contextualCardOpen);
  const rightOpen = useSignalValue(rightPanelOpen);
  const rightPlacement = useSignalValue(rightPanelPlacement);
  const rightOffset =
    !hidden && rightOpen && rightPlacement === "docked"
      ? DEFAULT_RIGHT_WIDTH + PANEL_FLOAT_INSET
      : PANEL_FLOAT_INSET;

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const dismissHost = useDismiss(() => setMenuOpen(false), menuRef, anchorRef);

  const runZoom = (fn: () => void) => {
    fn();
    setMenuOpen(false);
  };

  return (
    <div
      data-zoom-bar="true"
      style={{ right: `${rightOffset}px` }}
      className={`fixed bottom-3 z-40 ${CHROME_BAR_CLASS} transition-[right,opacity,transform] duration-slide ease-slide ${
        hidden ? "translate-y-4 opacity-0 pointer-events-none" : "translate-y-0 opacity-100"
      }`}
    >
      <button
        type="button"
        data-contextual-toggle="true"
        onClick={toggleContextualCardOpen}
        title={t("workspace.toggleQuickInspector")}
        aria-label={t("workspace.toggleQuickInspector")}
        aria-pressed={ctxOpen}
        className={`${CHROME_SLOT_CLASS} ${ctxOpen ? CHROME_STATE_OPEN : CHROME_STATE_IDLE}`}
      >
        <PictureInPicture2 size={CHROME_ICON} />
      </button>

      <button
        type="button"
        data-theme-toggle="true"
        onClick={toggleUiTheme}
        title={theme === "dark" ? t("workspace.themeLight") : t("workspace.themeDark")}
        aria-label={theme === "dark" ? t("workspace.themeLight") : t("workspace.themeDark")}
        className={`${CHROME_SLOT_CLASS} ${CHROME_STATE_IDLE}`}
      >
        {theme === "dark" ? <Sun size={CHROME_ICON} /> : <Moon size={CHROME_ICON} />}
      </button>

      <div className={CHROME_SEPARATOR_CLASS} aria-hidden="true" />

      <div className="relative flex items-center">
        <button
          ref={anchorRef}
          type="button"
          data-zoom-value="true"
          onClick={() => setMenuOpen((v) => !v)}
          title={t("zoom.actual")}
          aria-label={t("zoom.actual")}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          className={`h-7 min-w-[46px] px-2 rounded-full font-mono text-row tabular-nums active:scale-95 transition-[background-color,color,transform] duration-micro ease-snap ${
            menuOpen ? CHROME_STATE_OPEN : CHROME_STATE_IDLE
          }`}
        >
          {formatZoomPercent(zoom)}
        </button>

        {menuOpen && (
          <div
            ref={dismissHost}
            role="menu"
            data-zoom-menu="true"
            className={`absolute bottom-11 right-0 ${MENU_SURFACE_CLASS}`}
          >
            <button type="button" data-zoom-in="true" onClick={() => runZoom(onZoomIn)} className={`${MENU_ITEM_CLASS} justify-between`}>
              <span>{t("zoom.menuIn")}</span>
              <span className={MENU_SHORTCUT_CLASS}>+</span>
            </button>
            <button type="button" data-zoom-out="true" onClick={() => runZoom(onZoomOut)} className={`${MENU_ITEM_CLASS} justify-between`}>
              <span>{t("zoom.menuOut")}</span>
              <span className={MENU_SHORTCUT_CLASS}>−</span>
            </button>
            <div className={MENU_SEPARATOR_CLASS} />
            <button type="button" data-zoom-actual="true" onClick={() => runZoom(onZoomActualSize)} className={`${MENU_ITEM_CLASS} justify-between`}>
              <span>{t("zoom.menuActual")}</span>
              <span className={MENU_SHORTCUT_CLASS}>⌘0</span>
            </button>
            <button type="button" data-zoom-fit="true" onClick={() => runZoom(onZoomFit)} className={`${MENU_ITEM_CLASS} justify-between`}>
              <span>{t("zoom.menuFit")}</span>
              <span className={MENU_SHORTCUT_CLASS}>Z</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
