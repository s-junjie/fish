import { batch, signal } from "@preact/signals";
import { PANEL_FLOAT_INSET, PANEL_FLOAT_TOP } from "./panel-shell-style";

export type UiTheme = "dark" | "light";
export type PanelPlacement = "floating" | "docked";
export type LeftPanelTab = "layers" | "assets";
export interface PanelPos {
  x: number;
  y: number;
}

const KEYS = {
  theme: "fish:ui-theme",
  leftOpen: "fish:left-panel-open",
  leftPlacement: "fish:left-panel-placement",
  leftPos: "fish:left-panel-pos",
  rightOpen: "fish:right-panel-open",
  rightPlacement: "fish:right-panel-placement",
  rightPos: "fish:right-panel-pos",
  ctxOpen: "fish:ctx-card-open",
  ctxLayoutCollapsed: "fish:ctx-layout-collapsed"
} as const;

export const DEFAULT_LEFT_POS: PanelPos = { x: PANEL_FLOAT_INSET, y: PANEL_FLOAT_TOP };
export const DEFAULT_LEFT_WIDTH = 280;
export const DEFAULT_RIGHT_WIDTH = 288;
export const FLOATING_TOP_OFFSET = PANEL_FLOAT_TOP;

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
  }
}

function readBool(key: string, fallback: boolean): boolean {
  const raw = readStorage(key);
  if (raw === "1") return true;
  if (raw === "0") return false;
  return fallback;
}

function readPlacement(key: string, fallback: PanelPlacement): PanelPlacement {
  const raw = readStorage(key);
  return raw === "floating" || raw === "docked" ? raw : fallback;
}

function readPos(key: string, fallback: PanelPos): PanelPos {
  const raw = readStorage(key);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<PanelPos>;
    if (typeof parsed.x === "number" && Number.isFinite(parsed.x) && typeof parsed.y === "number" && Number.isFinite(parsed.y)) {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
  }
  return fallback;
}

function readTheme(): UiTheme {
  return readStorage(KEYS.theme) === "dark" ? "dark" : "light";
}

function syncThemeAttribute(theme: UiTheme): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
  }
}

export const uiTheme = signal<UiTheme>(readTheme());
export const leftPanelOpen = signal<boolean>(readBool(KEYS.leftOpen, false));
export const leftPanelPlacement = signal<PanelPlacement>(readPlacement(KEYS.leftPlacement, "floating"));
export const leftPanelTab = signal<LeftPanelTab>("layers");
export const leftPanelWidth = signal<number>(DEFAULT_LEFT_WIDTH);
export const leftPanelPos = signal<PanelPos>(readPos(KEYS.leftPos, DEFAULT_LEFT_POS));

export const rightPanelOpen = signal<boolean>(readBool(KEYS.rightOpen, false));
export const rightPanelPlacement = signal<PanelPlacement>(readPlacement(KEYS.rightPlacement, "floating"));
export const rightPanelPos = signal<PanelPos | null>(readStorage(KEYS.rightPos) ? readPos(KEYS.rightPos, { x: 0, y: FLOATING_TOP_OFFSET }) : null);

export const contextualCardOpen = signal<boolean>(readBool(KEYS.ctxOpen, true));
export const contextualCardPos = signal<PanelPos | null>(null);
export const contextualLayoutCollapsed = signal<boolean>(readBool(KEYS.ctxLayoutCollapsed, false));

export const canvasElementDragging = signal<boolean>(false);
export const canvasGestureArmed = signal<boolean>(false);
export const activeMediaId = signal<string | null>(null);
export const codeEditorOpen = signal<boolean>(false);
export const activeCodeModuleId = signal<string | null>(null);
export const activeCodeElementId = signal<string | null>(null);
export const ctxScrubbing = signal<boolean>(false);
export const scrubHud = signal<{ label: string; value: string } | null>(null);

export function setScrubHud(next: { label: string; value: string } | null): void {
  scrubHud.value = next;
}

export function applyInitialWorkspaceTheme(): void {
  syncThemeAttribute(uiTheme.peek());
}

export function setUiTheme(next: UiTheme): void {
  uiTheme.value = next;
  writeStorage(KEYS.theme, next);
  syncThemeAttribute(next);
}

export function toggleUiTheme(): void {
  setUiTheme(uiTheme.peek() === "dark" ? "light" : "dark");
}

export function setLeftPanelOpen(open: boolean): void {
  leftPanelOpen.value = open;
  writeStorage(KEYS.leftOpen, open ? "1" : "0");
}

export function toggleLeftPanel(): void {
  setLeftPanelOpen(!leftPanelOpen.peek());
}

export function openLeftTab(tab: LeftPanelTab): void {
  if (leftPanelOpen.peek() && leftPanelTab.peek() === tab) {
    setLeftPanelOpen(false);
    return;
  }
  batch(() => {
    leftPanelTab.value = tab;
    setLeftPanelOpen(true);
  });
}

export function toggleLeftPanelPlacement(): void {
  const next: PanelPlacement = leftPanelPlacement.peek() === "floating" ? "docked" : "floating";
  leftPanelPlacement.value = next;
  writeStorage(KEYS.leftPlacement, next);
}

export function setLeftPanelPos(pos: PanelPos, persist = false): void {
  leftPanelPos.value = pos;
  if (persist) writeStorage(KEYS.leftPos, JSON.stringify(pos));
}

export function setRightPanelOpen(open: boolean): void {
  rightPanelOpen.value = open;
  writeStorage(KEYS.rightOpen, open ? "1" : "0");
}

export function toggleRightPanel(): void {
  setRightPanelOpen(!rightPanelOpen.peek());
}

export function toggleRightPanelPlacement(): void {
  const next: PanelPlacement = rightPanelPlacement.peek() === "floating" ? "docked" : "floating";
  rightPanelPlacement.value = next;
  writeStorage(KEYS.rightPlacement, next);
}

export function setRightPanelPos(pos: PanelPos, persist = false): void {
  rightPanelPos.value = pos;
  if (persist) writeStorage(KEYS.rightPos, JSON.stringify(pos));
}

export function toggleBothSidePanels(): void {
  const anyOpen = leftPanelOpen.peek() || rightPanelOpen.peek();
  batch(() => {
    setLeftPanelOpen(!anyOpen);
    setRightPanelOpen(!anyOpen);
  });
}

export function setContextualCardOpen(open: boolean): void {
  contextualCardOpen.value = open;
  writeStorage(KEYS.ctxOpen, open ? "1" : "0");
}

export function toggleContextualCardOpen(): void {
  setContextualCardOpen(!contextualCardOpen.peek());
}

export function setContextualLayoutCollapsed(collapsed: boolean): void {
  contextualLayoutCollapsed.value = collapsed;
  writeStorage(KEYS.ctxLayoutCollapsed, collapsed ? "1" : "0");
}

export function openCodeEditor(moduleId: string, elementId?: string | null): void {
  batch(() => {
    activeCodeModuleId.value = moduleId;
    activeCodeElementId.value = elementId ?? null;
    codeEditorOpen.value = true;
  });
}

export function closeCodeEditor(): void {
  batch(() => {
    codeEditorOpen.value = false;
    activeCodeModuleId.value = null;
    activeCodeElementId.value = null;
  });
}
