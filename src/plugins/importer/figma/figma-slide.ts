
import type { SlideDirection, SlideEasing, SlideSpec } from "../../../core/dsl/types";

export interface FigmaSlideTransition {
  style?: string;
  duration?: number;
  curve?: string;
  timing?: { type?: string; delay?: number };
}

export interface MappedSlideTransition {
  spec?: SlideSpec;
  gaps: Array<{ property: string; value: string }>;
}

const FROM_DIRECTION: Record<string, SlideDirection> = {
  LEFT: "left",
  RIGHT: "right",
  TOP: "up",
  BOTTOM: "down"
};

const OPPOSITE: Record<SlideDirection, SlideDirection> = {
  left: "right",
  right: "left",
  up: "down",
  down: "up"
};

const CURVES: Record<string, SlideEasing> = {
  LINEAR: "linear",
  EASE_IN: "ease-in",
  EASE_OUT: "ease-out",
  EASE_IN_AND_OUT: "ease-in-out",
  GENTLE: "ease-in-out",
  SLOW: "ease-in-out",
  QUICK: "ease-out",
  BOUNCY: "ease-out",
  EASE_IN_BACK: "ease-in",
  EASE_OUT_BACK: "ease-out",
  EASE_IN_AND_OUT_BACK: "ease-in-out"
};

const EXACT_CURVES = new Set(["LINEAR", "EASE_IN", "EASE_OUT", "EASE_IN_AND_OUT"]);

const MAX_DURATION_MS = 10000;

const DIRECTIONAL = /^(SLIDE|PUSH|MOVE)_(FROM|OUT_TO)_(LEFT|RIGHT|TOP|BOTTOM)$/;

export function mapFigmaSlideTransition(raw: FigmaSlideTransition | undefined): MappedSlideTransition {
  const gaps: MappedSlideTransition["gaps"] = [];
  const style = typeof raw?.style === "string" ? raw.style : "";
  const spec: SlideSpec = {};

  if (style && style !== "NONE") {
    const directional = DIRECTIONAL.exec(style);
    if (directional) {
      const [, family, end, edge] = directional;
      const from = FROM_DIRECTION[edge];
      const out = end === "OUT_TO";
      spec.transition = family === "PUSH" || out ? "push" : "slide";
      spec.direction = out ? OPPOSITE[from] : from;
      if (family === "SLIDE" && !out) {
        gaps.push({
          property: `slide:style:${style}`,
          value:
            "Figma's slide-in also fades the slide it replaces; FISH's slide leaves it standing, so the arriving frame slides over a still one"
        });
      }
      if (out) {
        gaps.push({
          property: `slide:style:${style}`,
          value:
            "Figma moves the slide it replaces and leaves the arriving one still; FISH has no such mode, so this arrives as a push and both frames move"
        });
      }
    } else if (style === "DISSOLVE") {
      spec.transition = "dissolve";
    } else if (style === "SMART_ANIMATE") {
      spec.transition = "morph";
    } else {
      gaps.push({
        property: `slide:style:${style}`,
        value: "this transition style has no FISH counterpart, so the frame arrives with no animation"
      });
    }
  }

  const curve = typeof raw?.curve === "string" ? raw.curve : "";
  if (spec.transition && curve) {
    const easing = CURVES[curve];
    if (easing) spec.easing = easing;
    if (easing && !EXACT_CURVES.has(curve)) {
      gaps.push({
        property: `slide:curve:${curve}`,
        value: `Figma's "${curve.toLowerCase()}" curve is one of its feel-based presets; FISH has four curves, so this one is approximated`
      });
    }
  }

  if (spec.transition && typeof raw?.duration === "number" && Number.isFinite(raw.duration) && raw.duration > 0) {
    spec.durationMs = Math.min(MAX_DURATION_MS, Math.round(raw.duration * 1000));
  }

  const timing = raw?.timing;
  if (timing && timing.type === "AFTER_DELAY") {
    gaps.push({
      property: "slide:timing:AFTER_DELAY",
      value: "this slide advances on a timer, and FISH advances on the arrow keys or the deck's own controls, so the deck will wait"
    });
  }

  return { ...(Object.keys(spec).length > 0 ? { spec } : {}), gaps };
}
