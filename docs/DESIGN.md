---
version: floating-ui
name: FISH Workbench — Floating Light & Dark
description: >-
  Dual-theme (Light default, Dark switchable) floating and contextual UI shell
  for FISH, a single-file vector design editor. Sans-first chrome with tabular
  monospace readouts, soft elevation shadows without backdrop blur, one amber
  signal accent, and unified chrome primitives.
colors:
  paper: { dark: "#0E0F12", light: "#F5F5F7" }
  panel: { dark: "#1A1B20", light: "#FFFFFF" }
  surface: { dark: "#1E1F24", light: "#FCFCFD" }
  raised: { dark: "#262830", light: "#F1F3F6" }
  field: { dark: "#292A2F", light: "#F2F3F6" }
  field-active: { dark: "#363840", light: "#E9EBF0" }
  inset: { dark: "#292A2F", light: "#F2F3F6" }
  rule: { dark: "#2B2D35", light: "#EAECEF" }
  rule-strong: { dark: "#3B3E48", light: "#D7DBE2" }
  ink: { dark: "#ECF3F8", light: "#14171D" }
  ink-dim: { dark: "#9BA4AB", light: "#5F6673" }
  ink-muted: { dark: "#666D76", light: "#7A828F" }
  brand: "#E8A33D"
  brand-strong: { dark: "#E8A33D", light: "#9A5700" }
  brand-icon: { dark: "#E8A33D", light: "#BA700A" }
  brand-wash: "rgb(232 163 61 / 0.14)"
  brand-ink: "#2A1D08"
  tooltip: "#1A1B20"
  tooltip-ink: "#ECF3F8"
  canvas-select: { dark: "#3B82F6", light: "#2563EB" }
  component: { dark: "#B794FF", light: "#7C5CE6" }
  code-accent: { dark: "#818CF8", light: "#4338CA" }
  measure-coral: "#FF5353"
rounded:
  swatch: 6px
  ctl: 8px
  popover: 14px
  panel: 16px
  dock: 9999px
  dock-ctl: 9999px
layout:
  inset: 12px
  panel-top: 64px
  bar-height: 40px
  slot: 28px
  chrome-icon: 14px
  panel-header: 40px
  left-panel-width: 280px
  right-panel-width: 288px
typography:
  sans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
  mono: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace'
  micro: "9px / 600 / uppercase / 0.18em"
  meta: "9.5px"
  code: "10px"
  row: "11px / -0.005em"
  tab: "11px / 0.02em"
  ui: "12px / 1.45"
  readout: "12px / -0.02em"
  displaySm: "13px / 600 / -0.01em"
---

# FISH Workbench — Floating Light & Dark

FISH is a professional vector design editor that ships as one HTML file. The workbench reads as an instrument: quiet grey chrome, one amber signal, and strict dimension tokens.

## Theme & Tokens

- **Dual theme.** Light is the default; dark is switchable from the bottom-right zoom bar. Dark values live in `tailwind.tokens.js`; light overrides live under `html[data-theme="light"]` in `src/style.css`.
- **Contrast.** `brand-strong` is the brand-toned text token: `#E8A33D` in dark (7.97:1 on panel), `#9A5700` in light (5.62:1 on white, 5.06:1 on field, 5.07:1 on brand wash). `brand-icon` is the brand-toned non-text icon token: `#E8A33D` in dark, `#BA700A` in light (3.88:1 on white, 3.50:1 on brand wash, ≥3:1 graphical contrast). `ink-muted` is metadata only: 3.29:1 dark, 3.88:1 light on white.
- **Brand roles.** `brand` paints fills and glows; `brand-strong` paints text on surfaces; `brand-icon` paints brand-tinted icons on surfaces (never text); `brand-ink` paints glyphs on a solid brand fill; `brand-wash` is the only tint fill. Never use `text-brand`; use `text-brand-strong` for text and `text-brand-icon` for icons.
- **Never hard-code a colour in a component.** Use the Tailwind tokens in `tailwind.config.js`; `.fish-seg-active`, `.fish-checker`, `.fish-switch-thumb`, and scrollbars are the theme-layer recipes in `src/style.css`.
- **Canvas semantics.** `src/ui/canvas/canvas-colors.ts` is the only place canvas SVG colour literals live.

## Typography

- **Sans inherits.** `html` sets `fontFamily.sans` in `src/style.css`; `font-sans` is written only where a component needs to state it.
- **Mono is for data.** Numbers, hex values, shortcuts, and readouts opt into `font-mono tabular-nums`.
- **Scale.** `micro` 9px, `meta` 9.5px, `code` 10px, `row` 11px, `tab` 11px, `ui` 12px, `readout` 12px, `displaySm` 13px. Stock Tailwind sizes (`text-xs`, `text-sm`, `text-base`, …) are not part of the scale.
- **Weights.** 400 default; 500 (`font-medium`) only on sans action controls; 600 (`font-semibold`) built into `text-micro` and `text-displaySm` for sans headings; 700 only on monospace marks. Do not add `font-medium` or `font-semibold` beside `text-micro` or `text-displaySm` — the preset already fixes 600.
- **Titles.** Chrome headings use `text-displaySm` (13px / 600): document name, panel headers, contextual card title, dialog titles.
- **Label tiers.** Sub-labels use `SUB_LABEL_CLASS` (`text-row text-ink-dim`); section labels are `text-micro` uppercase in `ink-muted` with a fading leader rule; field keys are `text-meta` in `ink-muted`; prose and empty states are `text-row text-ink-muted`.

## Layout

- **Floating chrome rhythm.** Every capsule bar sits 12px from its window edge (`PANEL_FLOAT_INSET`), is 40px tall (`CHROME_BAR_CLASS`), and uses 28px slots (`CHROME_SLOT_CLASS`) with 14px icons (`CHROME_ICON`). The top-left and top-right title capsules, the centered tool dock, and the bottom-right zoom capsule all share these constants from `src/ui/chrome-style.ts`. Capsules are `rounded-dock`; inner slots and carets are `rounded-full` pills.
- **Tool dock.** `BottomToolbar` is the single centered capsule: nav, frame, shape, text, media, resources, and Agent. It centers in the canvas area between docked side panels. Every menu trigger (main button and caret) shows the same open state.
- **Panels.** Both rails support `floating` and `docked`. Defaults: **Layers closed** (floating when opened); **Inspector closed**. Floating panels sit 12px from the edge at `PANEL_FLOAT_TOP` (64px), are `rounded-panel` on `bg-panel` with `shadow-popover`, and are 280px (Layers) / 288px (Inspector). Docked panels fill the height, use `bg-surface` with a single `border-r`/`border-l` hairline, and share `PANEL_DOCK_TOP = 64px`.
- **Panel headers.** Both rails use `PANEL_HEADER_CLASS` (`h-10 px-3` with `border-b border-rule`). Floating rails are draggable by the header. The header height is identical in every state, so content starts on the same line whether a panel floats or docks.
- **Panel shell.** `panelShellClass()` in `src/ui/panel-shell-style.ts` owns the floating/docked surface, border, elevation, and show/hide transitions for both rails. Do not duplicate those class strings per panel.
- **Title bar.** Top-left capsule: logo menu, document name, autosave badge, then Layers and Assets toggles after a separator. Top-right capsule: history, present, comment, inspector toggle.

## Surfaces & Depth

- **No border on floating surfaces.** Floating panels, pills, menus, popovers, dialogs, and ghost previews use `bg-panel` (or `bg-surface` for docked rails) plus a theme shadow. The one exception is transient top notices, which use the fixed dark tooltip surface (see below). A real `border` beside `shadow-panel`, `shadow-popover`, or `shadow-modal` doubles the 1px ring and is forbidden.
- **Shadow tiers.** `shadow-panel` for bars and floating panels, `shadow-popover` for popovers/menus and dragged cards, `shadow-modal` for modals and dialogs, `shadow-brand` only on the active tool in the dock.
- **No backdrop blur** on chrome surfaces.
- **Radii.** `rounded-swatch` 6px (tags, inner buttons), `rounded-ctl` 8px (controls, panel buttons, fields), `rounded-popover` 14px (menus, popovers, contextual card), `rounded-panel` 16px (panels, dialogs, floating rails), `rounded-dock` / `rounded-dock-ctl` / `rounded-full` for capsules and pill buttons. Stock Tailwind radii (`rounded-sm`, `rounded-lg`, `rounded-xs`, bare `rounded`) are not part of the system.
- **Popovers.** `POPOVER_SURFACE_CLASS` in `src/ui/menu-style.ts` carries only surface, shadow, z-index, and pop-in animation. Add padding at the call site (`p-1.5`, `p-2.5`, `px-3 py-3`, …); never bundle padding into a shared surface constant.
- **Typography in popovers.** The contextual card (`ContextualHud`) uses `rounded-popover`, `bg-panel`, `shadow-popover`, `p-3`, and a `text-displaySm` title.

## Controls & States

- **State vocabulary.** `CHROME_STATE_ARMED` = solid amber `bg-brand text-brand-ink font-medium shadow-brand` for the active drawing tool. `CHROME_STATE_OPEN` = `bg-raised text-ink` for an open panel, menu, or toggle. `.fish-seg-active` (via `SegmentedControl`) = the selected tab/segment. `bg-brand-wash text-brand-strong` = an engaged binary control (four-corner link, loop, mute, armed state control). Pick one of these; do not invent a fifth.
- **Chrome buttons.** Use `CHROME_SLOT_CLASS` for 28px icon slots, `CHROME_CARET_CLASS` for 16×28 menu carets, and `CHROME_LABEL_CLASS` for labeled pill slots (Agent). Panel header actions use `Button size="icon"` (24×24, `rounded-ctl`). No constant amber icon inside idle chrome.
- **Buttons.** `Button` variants: `primary` (`bg-ink text-panel`), `ghost`, `danger`, `menu`, `bar`, `boxed`. Menus use `MENU_ITEM_CLASS` at 30px rows, `.fish-seg-active` for selected segments, and `Switch` for boolean settings.
- **Focus.** `:focus-visible` on buttons, `[role="button"]`, and links draws a 2px neutral `rule-strong` outline at 2px offset. Inputs use `focus:ring-rule-strong`. Do not rely on the browser default focus colour.
- **Segmented controls.** `SegmentedControl` is the single implementation for inspector tabs, text alignment, and segmented toggles; `ToggleGroup` shares the same track/segment classes. Do not hand-roll a segmented control.
- **Motion.** Durations: `micro` 140ms, `base` 240ms, `slide` 340ms. Easing: `snap`/`slide` `cubic-bezier(.22, 1, .36, 1)`, `soft` `cubic-bezier(.4, 0, .6, 1)`. Tailwind's default transition duration and timing map to `micro`/`snap`; name transition properties explicitly and never use `transition-all`.

## Menus, Popovers & Tooltips

- **One menu surface.** `MENU_SURFACE_CLASS`: `min-w-[216px] rounded-popover bg-panel p-1.5 shadow-popover z-50 animate-pop-in`. Rows are 30px, `text-ui`, no row transition; shortcut hints are `MENU_SHORTCUT_CLASS` (`text-meta font-mono text-ink-muted tabular-nums`). Armed rows use `MENU_ITEM_ON_CLASS` (`bg-brand-wash text-brand-strong font-medium`).
- **One tooltip path.** All hover tooltips use `title` attributes and render through `GlobalTooltip` (`bg-tooltip text-tooltip-ink text-row rounded-ctl shadow-popover`). The dock does not carry a second tooltip implementation.
- **Top notice surface.** `TopNoticeStack` owns the one centred top slot. Only two readouts use the dark tooltip surface (`bg-tooltip`/`text-tooltip-ink`, `TRANSIENT_SHELL`): the scrub HUD and the hint. Everything else — busy, save status, file conflict, recovery found, file updated, load failed — uses the light `bg-panel` surface (`NOTICE_SHELL`). Secondary text on dark uses `text-tooltip-ink/70`; never substitute `text-ink-dim` on dark, since `tooltip` is a fixed dark token while `ink-dim` tracks the theme and loses contrast in light mode.
- **Scrub HUD.** A transient readout, not a message: it uses the dark tooltip surface and hands off from `ContextualHud`, which hides itself while scrubbing.
- **Scrollbars.** 4px wide; 16% thumb at rest and 28% on hover, themed in `src/style.css`.

## Component Map

- `src/ui/chrome-style.ts` — bar, slot, caret, label, state, separator, and icon constants.
- `src/ui/panel-shell-style.ts` — floating/docked panel geometry, header, and shell classes.
- `src/ui/menu-style.ts` — menu surface, rows, options, separators, and popover surface.
- `src/ui/SegmentedControl.tsx` — tabs/segments/toggle groups.
- `src/ui/Button.tsx` — standard button variants and sizes.
- `src/ui/GlobalTooltip.tsx` — the only tooltip renderer.
