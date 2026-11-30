import {
  ContainerElement,
  CornerRadius,
  DesignElement,
  OverlayPosition,
  SlideDirection,
  SlideTransition
} from "../dsl/types";
import { MorphMatch, MorphPair, MorphSolo } from "./morph";
import { interpolateCornerRadius, interpolateEffects } from "./interpolate-effects";
import { appearanceFrame } from "./interpolate-appearance";

const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

const ORIGIN = { x: 0, y: 0 };

const DEFAULT_PERSPECTIVE = 800;

type Carry = { kind: "number"; whole?: boolean; absent?: number } | { kind: "flip" };

const CARRIED: Readonly<Record<string, Carry>> = {
  rotation: { kind: "number", absent: 0 },
  rotateX: { kind: "number", absent: 0 },
  rotateY: { kind: "number", absent: 0 },
  skewX: { kind: "number", absent: 0 },
  skewY: { kind: "number", absent: 0 },
  offsetX: { kind: "number", absent: 0 },
  offsetY: { kind: "number", absent: 0 },
  scaleX: { kind: "number", absent: 1 },
  scaleY: { kind: "number", absent: 1 },
  perspective: { kind: "number", absent: DEFAULT_PERSPECTIVE },
  cornerSmoothing: { kind: "number", absent: 0 },
  sweep: { kind: "number", absent: 360 },
  startAngle: { kind: "number", absent: 0 },
  innerRadius: { kind: "number", absent: 0 },
  gap: { kind: "number", absent: 0 },
  sides: { kind: "number", whole: true },
  points: { kind: "number", whole: true },
  dx: { kind: "number" },
  dy: { kind: "number" },
  flipX: { kind: "flip" },
  flipY: { kind: "flip" }
};

export const CARRIED_FIELDS: readonly string[] = Object.keys(CARRIED);

export const NOT_CARRIED: Readonly<Record<string, string>> = {
  x: "the pair's from-box",
  y: "the pair's from-box",
  width: "the pair's from-box",
  height: "the pair's from-box",
  opacity: "the pair's resolved alpha",
  alpha: "a paint alias, not an element field",
  flexGrow: "a layout input, laid out fresh every frame"
};

export function scalarFrame(from: DesignElement, to: DesignElement, p: number): Record<string, unknown> {
  const a = from as unknown as Record<string, unknown>;
  const b = to as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [field, spec] of Object.entries(CARRIED)) {
    if (spec.kind === "flip") {
      const was = a[field] === true;
      const is = b[field] === true;

      if (was !== is) out[field] = p < 0.5 ? was : is;
      continue;
    }
    const av = typeof a[field] === "number" ? (a[field] as number) : undefined;
    const bv = typeof b[field] === "number" ? (b[field] as number) : undefined;
    if (av === undefined && bv === undefined) continue;
    if (spec.absent === undefined && (av === undefined || bv === undefined)) continue;
    const n = lerp(av ?? spec.absent!, bv ?? spec.absent!, p);
    out[field] = spec.whole ? Math.round(n) : n;
  }
  return out;
}

export function cornerFrame(from: DesignElement | undefined, to: DesignElement, p: number) {
  type Rounded = { borderRadius?: CornerRadius };
  const a = from as Rounded | undefined;
  const b = to as Rounded;
  const out: Rounded = {};
  if (a?.borderRadius !== undefined || b.borderRadius !== undefined) {
    out.borderRadius = interpolateCornerRadius(a?.borderRadius, b.borderRadius, p);
  }
  return out;
}

const travel = (direction: SlideDirection, width: number, height: number) =>
  direction === "left"
    ? [-width, 0]
    : direction === "right"
      ? [width, 0]
      : direction === "up"
        ? [0, -height]
        : [0, height];

export function enterShift(direction: SlideDirection, p: number, width: number, height: number) {
  const [dx, dy] = travel(direction, width, height);
  return { x: dx * (1 - p), y: dy * (1 - p) };
}

export function leaveShift(direction: SlideDirection, p: number, width: number, height: number) {
  const [dx, dy] = travel(direction, width, height);
  return { x: -dx * p, y: -dy * p };
}

export interface SlidePaint {

  outShift: { x: number; y: number };
  outOpacity: number;

  inShift: { x: number; y: number };
  inOpacity: number;

  drawOutgoing: boolean;

  outAbove: boolean;
}

export function slidePaint(
  kind: SlideTransition,
  direction: SlideDirection,
  p: number,
  width: number,
  height: number,
  reversed = false
): SlidePaint {
  switch (kind) {
    case "dissolve":
      return {
        outShift: { x: 0, y: 0 },
        outOpacity: 1 - p,
        inShift: { x: 0, y: 0 },
        inOpacity: p,
        drawOutgoing: true,
        outAbove: false
      };
    case "push":
      return {
        outShift: leaveShift(direction, p, width, height),
        outOpacity: 1,
        inShift: enterShift(direction, p, width, height),
        inOpacity: 1,
        drawOutgoing: true,
        outAbove: false
      };
    case "slide": {
      if (reversed) {
        const [dx, dy] = travel(direction, width, height);
        return {
          outShift: { x: dx * p, y: dy * p },
          outOpacity: 1,
          inShift: { x: 0, y: 0 },
          inOpacity: 1,
          drawOutgoing: true,
          outAbove: true
        };
      }
      return {
        outShift: { x: 0, y: 0 },
        outOpacity: 1,
        inShift: enterShift(direction, p, width, height),
        inOpacity: 1,
        drawOutgoing: true,
        outAbove: false
      };
    }
    case "morph":
      return {
        outShift: { x: 0, y: 0 },
        outOpacity: 0,
        inShift: { x: 0, y: 0 },
        inOpacity: 1,
        drawOutgoing: false,
        outAbove: false
      };
    default:
      return {
        outShift: { x: 0, y: 0 },
        outOpacity: 0,
        inShift: { x: 0, y: 0 },
        inOpacity: 1,
        drawOutgoing: false,
        outAbove: false
      };
  }
}

export interface OverlayPaint {
  opacity: number;
  backdropOpacity: number;
  shift: { x: number; y: number };
  scale: number;
}

function overlayTravelDistance(
  direction: SlideDirection,
  position: OverlayPosition,
  stageW: number,
  stageH: number,
  viewportW: number,
  viewportH: number
): { width: number; height: number } {
  const vw = Math.max(stageW, viewportW);
  const vh = Math.max(stageH, viewportH);
  if (position === "custom") {
    return { width: vw, height: vh };
  }
  const width =
    direction === "left"
      ? position === "left" || position === "top-left" || position === "bottom-left"
        ? stageW
        : position === "right" || position === "top-right" || position === "bottom-right"
          ? vw
          : (vw + stageW) / 2
      : position === "right" || position === "top-right" || position === "bottom-right"
        ? stageW
        : position === "left" || position === "top-left" || position === "bottom-left"
          ? vw
          : (vw + stageW) / 2;
  const height =
    direction === "up"
      ? position === "top-left" || position === "top-center" || position === "top-right"
        ? stageH
        : position === "bottom-left" || position === "bottom-center" || position === "bottom-right"
          ? vh
          : (vh + stageH) / 2
      : position === "bottom-left" || position === "bottom-center" || position === "bottom-right"
        ? stageH
        : position === "top-left" || position === "top-center" || position === "top-right"
          ? vh
          : (vh + stageH) / 2;
  return { width, height };
}

export function overlayPaint(
  kind: SlideTransition,
  direction: SlideDirection,
  position: OverlayPosition,
  openness: number,
  stageW: number,
  stageH: number,
  viewportW: number,
  viewportH: number
): OverlayPaint {
  const p = openness < 0 ? 0 : openness > 1 ? 1 : openness;
  switch (kind) {
    case "dissolve":
      return { opacity: p, backdropOpacity: p, shift: ORIGIN, scale: 1 };
    case "push":
    case "slide": {
      const span = overlayTravelDistance(direction, position, stageW, stageH, viewportW, viewportH);
      return {
        opacity: 1,
        backdropOpacity: p,
        shift: enterShift(direction, p, span.width, span.height),
        scale: 1
      };
    }
    case "morph":
      return {
        opacity: p,
        backdropOpacity: p,
        shift: ORIGIN,
        scale: lerp(0.94, 1, p)
      };
    default:
      return { opacity: 1, backdropOpacity: 1, shift: ORIGIN, scale: 1 };
  }
}

export function morphSlide(
  previous: DesignElement,
  target: DesignElement,
  match: MorphMatch,
  p: number
): DesignElement {
  if (p >= 1) return target;

  const pairs = new Map<string, MorphPair>();
  for (const pair of match.pairs) pairs.set(pair.toId, pair);
  const enters = new Set(match.enters.map((e) => e.id));

  const toIdOf = new Map(match.pairs.map((pair) => [pair.fromId, pair.toId]));
  const leavingByParent = new Map<string | null, MorphSolo[]>();
  for (const exit of match.exits) {
    const owner = exit.parentId === null ? null : toIdOf.get(exit.parentId) ?? null;
    const bucket = leavingByParent.get(owner);
    if (bucket) bucket.push(exit);
    else leavingByParent.set(owner, [exit]);
  }

  const walk = (
    list: DesignElement[],
    parentId: string | null,
    shift: { x: number; y: number }
  ): DesignElement[] => {
    const built = list.map((el) => {
      const pair = pairs.get(el.id);
      if (pair) {
        const x = lerp(pair.fromLocal.x, el.x, p);
        const y = lerp(pair.fromLocal.y, el.y, p);
        const children = (el as { children?: DesignElement[] }).children;

        const opacity = pair.fromOpacity === pair.toOpacity ? null : lerp(pair.fromOpacity, pair.toOpacity, p);
        const fromEl = pair.fromEl ?? el;
        const effects = interpolateEffects(fromEl.effects, el.effects, p);

        return {
          ...el,
          x,
          y,
          width: lerp(pair.from.width, el.width, p),
          height: lerp(pair.from.height, el.height, p),
          ...(opacity === null ? null : { opacity }),
          ...(effects !== undefined ? { effects } : null),
          ...cornerFrame(fromEl, el, p),
          ...scalarFrame(fromEl, el, p),
          ...appearanceFrame(fromEl, el, p),

          ...(pair.oneLine ? { noSoftWrap: true } : null),
          ...(children ? { children: walk(children, el.id, { x, y }) } : null)
        } as DesignElement;
      }
      if (enters.has(el.id)) return { ...el, opacity: (el.opacity ?? 1) * p };
      return el;
    });

    const bucket = leavingByParent.get(parentId);
    if (!bucket || bucket.length === 0) return built;
    const out = [...built];
    for (const exit of [...bucket].sort((a, b) => a.order - b.order)) {
      out.splice(Math.min(exit.order, out.length), 0, {
        ...exit.el,
        x: exit.box.x - shift.x,
        y: exit.box.y - shift.y,
        opacity: (exit.el.opacity ?? 1) * (1 - p)
      } as DesignElement);
    }
    return out;
  };

  const targetChildren = (target as ContainerElement).children ?? [];
  const targetEffects = interpolateEffects(previous.effects, target.effects, p);

  return {
    ...target,
    ...(targetEffects !== undefined ? { effects: targetEffects } : null),
    ...cornerFrame(previous, target, p),
    ...scalarFrame(previous, target, p),
    ...appearanceFrame(previous, target, p),
    children: walk(targetChildren, null, ORIGIN)
  } as DesignElement;
}
