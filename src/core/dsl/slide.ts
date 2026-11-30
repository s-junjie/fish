import { DesignElement, ElementType, SlideDirection, SlideEasing, SlideFrameSpec, SlideSpec, SlideTransition } from "./types";
import { SLIDE_DIRECTIONS, SLIDE_EASINGS, SLIDE_TRANSITIONS } from "./schema-enums";
import { asBoolean, asNumber, canonicalKey, isPlainObject } from "./normalize/shared";

export const SLIDE_HOST_TYPES = [
  "frame",
  "component",
  "componentSet",
  "html",
  "instance"
] as const satisfies readonly ElementType[];

export type SlideHostType = (typeof SLIDE_HOST_TYPES)[number];
export type SlideHostElement = Extract<DesignElement, { type: SlideHostType }>;

export function isSlideHostType(type: string): boolean {
  return (SLIDE_HOST_TYPES as readonly string[]).includes(type);
}

export function isSlideHost(el: DesignElement): el is SlideHostElement {
  if (el.type === "frame" && el.section === true) return false;
  return isSlideHostType(el.type);
}

const FIELDS: Record<string, keyof SlideFrameSpec> = {
  transition: "transition",
  durationms: "durationMs",
  duration: "durationMs",
  easing: "easing",
  direction: "direction",
  skip: "skip"
};

const fieldKey = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]/g, "");

const MAX_DURATION_MS = 10000;

function inList<T extends string>(list: readonly T[], value: unknown): T | undefined {
  const key = canonicalKey(String(value));
  return (list as readonly string[]).includes(key) ? (key as T) : undefined;
}

export function normalizeSlide(raw: unknown): SlideFrameSpec | undefined {
  if (!isPlainObject(raw)) return undefined;

  const out: SlideFrameSpec = {};
  for (const key of Object.keys(raw)) {
    const field = FIELDS[fieldKey(key)];
    const value = raw[key];
    if (!field || value === undefined || value === null) continue;

    switch (field) {
      case "transition": {
        const t = inList(SLIDE_TRANSITIONS, value);
        if (t) out.transition = t as SlideTransition;
        break;
      }
      case "durationMs": {
        const ms = asNumber(value);
        if (ms !== undefined) out.durationMs = Math.min(MAX_DURATION_MS, Math.max(0, ms));
        break;
      }
      case "easing": {
        const e = inList(SLIDE_EASINGS, value);
        if (e) out.easing = e as SlideEasing;
        break;
      }
      case "direction": {
        const d = inList(SLIDE_DIRECTIONS, value);
        if (d) out.direction = d as SlideDirection;
        break;
      }
      case "skip": {
        if (asBoolean(value) === true) out.skip = true;
        break;
      }
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}
