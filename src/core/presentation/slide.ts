import { SlideDirection, SlideEasing, SlideSpec, SlideTransition } from "../dsl/types";

export const DEFAULT_SLIDE_MS = 600;

export interface ResolvedSlide {
  transition: SlideTransition;
  durationMs: number;
  easing: SlideEasing;
  direction: SlideDirection;
  reversed: boolean;
}

export function resolveSlide(spec: SlideSpec | undefined): ResolvedSlide {
  const transition = spec?.transition ?? "none";
  return {
    transition,
    durationMs: transition === "none" ? 0 : Math.max(0, spec?.durationMs ?? DEFAULT_SLIDE_MS),
    easing: spec?.easing ?? "ease-in-out",
    direction: spec?.direction ?? "right",
    reversed: false
  };
}

export function reverseDirection(direction: SlideDirection): SlideDirection {
  switch (direction) {
    case "left":
      return "right";
    case "right":
      return "left";
    case "up":
      return "down";
    case "down":
      return "up";
  }
}

function backwardsResolved(base: ResolvedSlide): ResolvedSlide {
  if (base.transition === "push") return { ...base, direction: reverseDirection(base.direction) };
  if (base.transition === "slide") return { ...base, reversed: true };
  return base;
}

export function resolveStep(
  arriving: SlideSpec | undefined,
  departing: SlideSpec | undefined,
  backwards: boolean
): ResolvedSlide {
  const base = resolveSlide(backwards ? arriving : departing);
  return backwards ? backwardsResolved(base) : base;
}

export function resolveJump(spec: SlideSpec | undefined, backwards: boolean): ResolvedSlide {
  const base = resolveSlide(spec);
  return backwards ? backwardsResolved(base) : base;
}

export function easeAt(easing: SlideEasing, t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  switch (easing) {
    case "linear":
      return x;
    case "ease-in":
      return x * x;
    case "ease-out":
      return x * (2 - x);
    case "ease-in-out":
      return x * x * (3 - 2 * x);
  }
}

export interface SlideClock {
  readonly active: boolean;
  begin(now: number, durationMs: number, easing: SlideEasing): void;
  advance(now: number): number;
  cancel(): void;
}

export function createSlideClock(): SlideClock {
  let startedAt = 0;
  let durationMs = 0;
  let easing: SlideEasing = "ease-in-out";
  let running = false;

  return {
    get active() {
      return running;
    },
    begin(now, ms, curve) {
      durationMs = Math.max(0, ms);
      easing = curve;
      if (durationMs === 0) {
        running = false;
        return;
      }
      startedAt = now;
      running = true;
    },
    advance(now) {
      if (!running) return 1;
      const raw = (now - startedAt) / durationMs;
      if (raw >= 1) {
        running = false;
        return 1;
      }
      return easeAt(easing, raw < 0 ? 0 : raw);
    },
    cancel() {
      running = false;
    }
  };
}
