import type {
  BaseElement,
  ComponentElement,
  CornerRadius,
  DesignDocument,
  DesignElement,
  ElementStateName,
  ElementStateStyle,
  ElementStateTransition,
  InstanceElement,
  SlideEasing,
  TextStyle
} from "../dsl/types";
import { deepEqual } from "../deep-equal";
import { mapElements } from "../geometry/tree-edit";
import { childrenOf } from "../geometry/tree-query";
import { findMasterComponent } from "../interactions/component-inventory";
import { resolveInstanceBox } from "../interactions/instance-inherit";
import { resolveInstanceContent } from "../interactions/instance-resolve";
import { appearanceFrame } from "../presentation/interpolate-appearance";
import { interpolateCornerRadius, interpolateEffects } from "../presentation/interpolate-effects";
import { cornerFrame, scalarFrame } from "../presentation/animate";

export type ElementEditState = "default" | ElementStateName;

export const DEFAULT_STATE_TRANSITION_MS = 150;
export const DEFAULT_STATE_TRANSITION_EASING: SlideEasing = "ease-out";

export const ELEMENT_STATE_STYLE_KEYS = [
  "fills",
  "fillEnabled",
  "strokes",
  "effects",
  "opacity",
  "blendMode",
  "borderRadius",
  "borderRadiusY",
  "cornerSmoothing",
  "rotation",
  "flipX",
  "flipY",
  "skewX",
  "skewY",
  "rotateX",
  "rotateY",
  "perspective",
  "offsetX",
  "offsetY",
  "scaleX",
  "scaleY",
  "sweep",
  "startAngle",
  "innerRadius",
  "gap",
  "sides",
  "points",
  "color",
  "style",
  "fillStyleId",
  "strokeStyleId",
  "textStyleId",
  "effectStyleId"
] as const satisfies readonly (keyof ElementStateStyle)[];

export interface ResolvedElementStateTransition {
  durationMs: number;
  easing: SlideEasing;
}

export function hasStateStyle(style?: ElementStateStyle): boolean {
  return Boolean(style && Object.keys(style).length > 0);
}

export function elementHasStateOverrides(
  el: DesignElement,
  state: ElementStateName,
  master?: ComponentElement | null
): boolean {
  return hasStateStyle((el as BaseElement)[state]) || hasStateStyle(master?.[state]);
}

export function elementStateAttribute(
  el: DesignElement,
  master?: ComponentElement | null
): string | undefined {
  const modes: ElementStateName[] = [];
  if (elementHasStateOverrides(el, "hover", master)) modes.push("hover");
  if (elementHasStateOverrides(el, "pressed", master)) modes.push("pressed");
  return modes.length > 0 ? modes.join(" ") : undefined;
}

export function resolveElementStateTransition(
  el: DesignElement,
  master?: ComponentElement | null
): ResolvedElementStateTransition {
  const own = (el as BaseElement).stateTransition;
  const fallback = master?.stateTransition;
  const durationMs = own?.durationMs ?? fallback?.durationMs ?? DEFAULT_STATE_TRANSITION_MS;
  const easing = own?.easing ?? fallback?.easing ?? DEFAULT_STATE_TRANSITION_EASING;
  return { durationMs: Math.max(0, durationMs), easing };
}

function mergeTextStyles(
  ...styles: Array<Partial<TextStyle> | undefined>
): Partial<TextStyle> | undefined {
  let out: Record<string, unknown> | null = null;
  for (const st of styles) {
    if (!st) continue;
    if (!out) out = {};
    for (const [k, v] of Object.entries(st)) {
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
  }
  return out ? (out as Partial<TextStyle>) : undefined;
}

function mergeStatePatches(
  ...patches: Array<ElementStateStyle | undefined>
): ElementStateStyle | undefined {
  let out: Record<string, unknown> | null = null;
  for (const p of patches) {
    if (!p) continue;
    if (!out) out = {};
    const prevStyle = out.style as Partial<TextStyle> | undefined;
    Object.assign(out, p);
    if (p.style) {
      out.style = mergeTextStyles(prevStyle, p.style);
    }
  }
  return out ? (out as ElementStateStyle) : undefined;
}

function readStateStyleValue(rec: Record<string, unknown>, key: string): unknown {
  return rec[key];
}

function writeStateStyleValue(rec: Record<string, unknown>, key: string, value: unknown): void {
  rec[key] = value;
}

function applyMergedPatch(el: DesignElement, patch: ElementStateStyle): DesignElement {
  const out = { ...el, ...patch } as unknown as Record<string, unknown>;
  if (patch.style) {
    out.style = mergeTextStyles((el as { style?: Partial<TextStyle> }).style, patch.style);
  }
  for (const sid of ["fillStyleId", "strokeStyleId", "textStyleId", "effectStyleId"] as const) {
    if (patch[sid] === null) delete out[sid];
  }
  return out as unknown as DesignElement;
}

export function mergedStateStyleForMode(
  el: DesignElement,
  mode: ElementStateName,
  master?: ComponentElement | null
): ElementStateStyle | undefined {
  return mergeStatePatches(master?.[mode], (el as BaseElement)[mode]);
}

export function resolveElementState(
  el: DesignElement,
  state: ElementEditState,
  master?: ComponentElement | null
): DesignElement {
  if (state === "default") return el;
  const style = mergedStateStyleForMode(el, state, master);
  return style ? applyMergedPatch(el, style) : el;
}

export function resolveRuntimeElementState(
  el: DesignElement,
  state: ElementEditState,
  master?: ComponentElement | null,
  alsoHovered = false
): DesignElement {
  if (state === "default") return el;
  if (state === "hover") return resolveElementState(el, "hover", master);
  const combined = mergeStatePatches(
    alsoHovered ? mergedStateStyleForMode(el, "hover", master) : undefined,
    mergedStateStyleForMode(el, "pressed", master)
  );
  return combined ? applyMergedPatch(el, combined) : el;
}

const STYLE_RESET_FALLBACK: Record<string, unknown> = {
  textDecoration: [],
  fontStyle: "normal",
  textTransform: "none",
  fontVariantNumeric: "normal"
};

function diffPartialTextStyle(
  baseStyle: Record<string, unknown> | undefined,
  nextStyle: Record<string, unknown> | undefined
): Partial<TextStyle> | undefined {
  const keys = new Set<string>([
    ...Object.keys(baseStyle ?? {}),
    ...Object.keys(nextStyle ?? {})
  ]);
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const bv = baseStyle?.[k];
    const nv = nextStyle?.[k];
    if (deepEqual(bv, nv)) continue;
    if (nv !== undefined) {
      out[k] = nv;
    } else if (bv !== undefined && k in STYLE_RESET_FALLBACK) {
      out[k] = STYLE_RESET_FALLBACK[k];
    }
  }
  return Object.keys(out).length > 0 ? (out as Partial<TextStyle>) : undefined;
}

export function writeElementStatePatch(
  el: DesignElement,
  state: ElementEditState,
  updater: (current: DesignElement) => DesignElement,
  master?: ComponentElement | null
): DesignElement {
  if (state === "default") return updater(el);
  const workingBase = (master
    ? {
        ...el,
        fills: el.fills ?? master.fills,
        strokes: el.strokes ?? master.strokes,
        effects: el.effects ?? master.effects,
        borderRadius: (el as InstanceElement).borderRadius ?? master.borderRadius,
        cornerSmoothing:
          (el as { cornerSmoothing?: number }).cornerSmoothing ??
          (master as { cornerSmoothing?: number }).cornerSmoothing,
        ...(el.borderRadiusY !== undefined || master.borderRadiusY !== undefined
          ? { borderRadiusY: el.borderRadiusY ?? master.borderRadiusY }
          : {})
      }
    : el) as DesignElement;
  const working = resolveElementState(workingBase, state, master);
  const next = updater(working);
  const baseRec = workingBase as unknown as Record<string, unknown>;
  const workRec = working as unknown as Record<string, unknown>;
  const nextRec = next as unknown as Record<string, unknown>;
  const prevState = ((el as BaseElement)[state] ?? {}) as Record<string, unknown>;
  const patch: Record<string, unknown> = { ...prevState };

  for (const key of ELEMENT_STATE_STYLE_KEYS) {
    const nextValue = readStateStyleValue(nextRec, key);
    const baseValue = readStateStyleValue(baseRec, key);
    const changedFromWorking = !deepEqual(nextValue, readStateStyleValue(workRec, key));
    if (!changedFromWorking && !(key in prevState)) continue;
    if (key === "style") {
      const stylePatch = diffPartialTextStyle(
        baseRec.style as Record<string, unknown> | undefined,
        nextRec.style as Record<string, unknown> | undefined
      );
      if (stylePatch) patch.style = stylePatch;
      else delete patch.style;
      continue;
    }
    const matchesBase =
      deepEqual(nextValue, baseValue) ||
      (key === "opacity" && nextValue === 1 && baseValue === undefined) ||
      ((key === "offsetX" || key === "offsetY") && nextValue === 0 && baseValue === undefined) ||
      ((key === "scaleX" || key === "scaleY") && nextValue === 1 && baseValue === undefined);
    if (matchesBase) {
      delete patch[key];
    } else if (nextValue !== undefined) {
      patch[key] = nextValue;
    } else if (key.endsWith("StyleId") && baseValue) {
      patch[key] = null;
    } else {
      delete patch[key];
    }
  }

  const out = { ...el } as unknown as Record<string, unknown>;
  if (Object.keys(patch).length > 0) out[state] = patch;
  else delete out[state];
  return out as unknown as DesignElement;
}

export function resolveInspectorElement(
  el: DesignElement,
  editingState: ElementEditState,
  doc: DesignDocument
): DesignElement {
  let display: DesignElement = el;
  let master: ComponentElement | null = null;
  if (el.type === "instance") {
    const inst = el as InstanceElement;
    master = findMasterComponent(doc, inst.componentId);
    if (master) {
      const box = resolveInstanceBox(inst, master, resolveInstanceContent(inst, master));
      display = {
        ...inst,
        width: box.width,
        height: box.height,
        fills: box.fills,
        strokes: box.strokes,
        borderRadius: box.borderRadius,
        effects: box.effects,
        ...(box.cornerSmoothing !== undefined ? { cornerSmoothing: box.cornerSmoothing } : {}),
        ...(box.borderRadiusY !== undefined ? { borderRadiusY: box.borderRadiusY } : {}),
        fillStyleId: box.fillStyleId,
        strokeStyleId: box.strokeStyleId,
        textStyleId: box.textStyleId,
        effectStyleId: box.effectStyleId
      } as DesignElement;
    }
  }
  return resolveElementState(display, editingState, master);
}

export function clearElementState(el: DesignElement, state: ElementStateName): DesignElement {
  const out = { ...el } as unknown as Record<string, unknown>;
  delete out[state];
  if (!out.hover && !out.pressed) {
    delete out.stateTransition;
    delete out.followParentState;
  }
  return out as unknown as DesignElement;
}

export function toggleFollowParentState(el: DesignElement): DesignElement {
  if ((el as BaseElement).followParentState === true) {
    const out = { ...el } as unknown as Record<string, unknown>;
    delete out.followParentState;
    return out as unknown as DesignElement;
  }
  return { ...el, followParentState: true };
}

export function updateElementStateTransition(
  el: DesignElement,
  patch: ElementStateTransition
): DesignElement {
  const next: ElementStateTransition = {
    ...((el as BaseElement).stateTransition ?? {}),
    ...patch
  };
  return { ...el, stateTransition: next };
}

function interpolateTextStyle(
  fromEl: DesignElement,
  toEl: DesignElement,
  p: number
): TextStyle | undefined {
  const fromSt = (fromEl as { style?: TextStyle }).style;
  const toSt = (toEl as { style?: TextStyle }).style;
  if (!fromSt && !toSt) return undefined;
  if (!fromSt || !toSt || deepEqual(fromSt, toSt)) return toSt ?? fromSt;
  const base = p < 0.5 ? { ...fromSt } : { ...toSt };
  const lerpNum = (k: "fontSize" | "letterSpacing" | "lineHeight") => {
    const a = fromSt[k];
    const b = toSt[k];
    if (typeof a === "number" && typeof b === "number" && a !== b) {
      (base as Record<string, unknown>)[k] = Math.round((a + (b - a) * p) * 100) / 100;
    }
  };
  lerpNum("fontSize");
  lerpNum("letterSpacing");
  lerpNum("lineHeight");
  return base;
}

function sizingFrame(fromEl: DesignElement, toEl: DesignElement, p: number): Record<string, unknown> | null {
  const fromY = fromEl.borderRadiusY;
  const toY = toEl.borderRadiusY;
  if (fromY === undefined || toY === undefined) return null;
  return {
    borderRadiusY: interpolateCornerRadius(fromY, toY, p)
  };
}

export function interpolateElementState(
  fromEl: DesignElement,
  toEl: DesignElement,
  progress: number
): DesignElement {
  const p = progress < 0 ? 0 : progress > 1 ? 1 : progress;
  if (p <= 0) return fromEl;
  if (p >= 1) return toEl;
  const aOp = fromEl.opacity ?? 1;
  const bOp = toEl.opacity ?? 1;
  const opacity = aOp === bOp ? null : Math.round((aOp + (bOp - aOp) * p) * 1000) / 1000;
  const effects = interpolateEffects(fromEl.effects, toEl.effects, p);
  const style = interpolateTextStyle(fromEl, toEl, p);
  return {
    ...toEl,
    ...(opacity === null ? null : { opacity }),
    ...(effects !== undefined ? { effects } : null),
    ...(style !== undefined ? { style } : null),
    ...cornerFrame(fromEl, toEl, p),
    ...scalarFrame(fromEl, toEl, p),
    ...appearanceFrame(fromEl, toEl, p),
    ...(sizingFrame(fromEl, toEl, p) ?? null)
  } as DesignElement;
}

export function applyPreviewElementState(
  elements: DesignElement[],
  selectedIds: ReadonlySet<string>,
  editingState: ElementEditState,
  doc?: DesignDocument
): DesignElement[] {
  if (editingState === "default" || selectedIds.size === 0) return elements;
  const resolveNode = (el: DesignElement, inheritedFollow: boolean): DesignElement => {
    const direct = selectedIds.has(el.id);
    const follow = !direct && inheritedFollow && (el as BaseElement).followParentState === true;
    const master =
      doc && el.type === "instance"
        ? findMasterComponent(doc, (el as InstanceElement).componentId)
        : null;
    const resolved = direct || follow ? resolveElementState(el, editingState, master) : el;
    const children = (resolved as { children?: DesignElement[] }).children;
    if (!children || children.length === 0) return resolved;

    const ownsTrigger =
      elementHasStateOverrides(el, "hover", master) ||
      elementHasStateOverrides(el, "pressed", master) ||
      Boolean((el as BaseElement).interactions?.length);
    const nextFollow = direct || (inheritedFollow && !ownsTrigger);
    let childChanged = false;
    const nextChildren = children.map((child) => {
      const nextChild = resolveNode(child, nextFollow);
      if (nextChild !== child) childChanged = true;
      return nextChild;
    });
    return childChanged ? ({ ...resolved, children: nextChildren } as DesignElement) : resolved;
  };

  let changed = false;
  const out = elements.map((el) => {
    const next = resolveNode(el, false);
    if (next !== el) changed = true;
    return next;
  });
  return changed ? out : elements;
}

function hasChildStateForPrefix(
  prefix: string,
  activeAnimatedFrames: Readonly<Record<string, DesignElement>>,
  settledModes: Readonly<Record<string, ElementEditState>>
): boolean {
  const needle = `${prefix}_`;
  for (const id of Object.keys(activeAnimatedFrames)) {
    if (id.startsWith(needle)) return true;
  }
  for (const id of Object.keys(settledModes)) {
    if (id.startsWith(needle)) return true;
  }
  return false;
}

export function collectRuntimeStateMap(
  elements: readonly DesignElement[],
  doc: DesignDocument
): Map<string, DesignElement> {
  const map = new Map<string, DesignElement>();
  const walk = (list: readonly DesignElement[]) => {
    for (const el of list) {
      map.set(el.id, el);
      const kids = childrenOf(el);
      if (kids.length > 0) walk(kids);
      if (el.type === "instance") {
        const master = findMasterComponent(doc, (el as InstanceElement).componentId);
        if (master) {
          const resolved = resolveInstanceContent(el as InstanceElement, master);
          if (resolved.children.length > 0) walk(resolved.children);
        }
      }
    }
  };
  walk(elements);
  return map;
}

export function applyRuntimeNodeState(
  el: DesignElement,
  activeAnimatedFrames: Readonly<Record<string, DesignElement>>,
  settledModes: Readonly<Record<string, ElementEditState>>,
  hoveredIds: ReadonlySet<string>,
  doc?: DesignDocument
): DesignElement {
  const animated = activeAnimatedFrames[el.id];
  if (animated) return animated;
  const mode = settledModes[el.id];
  if (mode && mode !== "default") {
    const master =
      doc && el.type === "instance"
        ? findMasterComponent(doc, (el as InstanceElement).componentId)
        : null;
    return resolveRuntimeElementState(el, mode, master, hoveredIds.has(el.id));
  }
  return el;
}

export function applyRuntimeElementStates(
  elements: DesignElement[],
  activeAnimatedFrames: Readonly<Record<string, DesignElement>>,
  settledModes: Readonly<Record<string, ElementEditState>>,
  hoveredIds: ReadonlySet<string>,
  doc?: DesignDocument
): DesignElement[] {
  const hasAnim = Object.keys(activeAnimatedFrames).length > 0;
  const hasSettled = Object.keys(settledModes).length > 0;
  if (!hasAnim && !hasSettled) return elements;
  return mapElements(elements, (el) => {
    const resolved = applyRuntimeNodeState(el, activeAnimatedFrames, settledModes, hoveredIds, doc);
    if (resolved !== el) return resolved;
    if (el.type === "instance" && hasChildStateForPrefix(el.id, activeAnimatedFrames, settledModes)) {
      return { ...el };
    }
    return el;
  });
}
