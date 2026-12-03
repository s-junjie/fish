import { normalizeInteraction } from "../dsl/interactions";
import { normalizeLink } from "../dsl/link";
import type {
  DesignElement,
  Interaction,
  InteractionTrigger,
  OverlayPosition,
  OverlaySpec,
  SlideDirection,
  SlideEasing,
  SlideSpec
} from "../dsl/types";
import { sanitizeElementId } from "../id";
import { parseVariantName } from "../interactions/variant-naming";
import type {
  FigmaAction,
  FigmaGap,
  FigmaHyperlink,
  FigmaNode,
  FigmaReaction,
  FigmaTransition
} from "./figma-types";

export interface FigmaPrototypeContext {
  nodesById: Map<string, FigmaNode>;
  parentSetByComponentId: Map<string, string>;
  figmaIdToFishId: Map<string, string>;
  pending: Array<{ element: DesignElement; node: FigmaNode }>;
}

const TRIGGERS: Record<string, InteractionTrigger> = {
  ON_CLICK: "click",
  ON_TAP: "click",
  ON_DRAG: "drag",
  ON_HOVER: "hover",
  ON_PRESS: "press",
  MOUSE_ENTER: "mouse-enter",
  MOUSE_LEAVE: "mouse-leave",
  MOUSE_DOWN: "mouse-down",
  MOUSE_UP: "mouse-up",
  AFTER_TIMEOUT: "delay"
};

const DIRECTIONS: Record<string, SlideDirection> = {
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

const EASINGS: Record<string, SlideEasing> = {
  LINEAR: "linear",
  EASE_IN: "ease-in",
  EASE_IN_BACK: "ease-in",
  EASE_OUT: "ease-out",
  EASE_OUT_BACK: "ease-out",
  QUICK: "ease-out",
  BOUNCY: "ease-out",
  EASE_IN_AND_OUT: "ease-in-out",
  EASE_IN_AND_OUT_BACK: "ease-in-out",
  GENTLE: "ease-in-out",
  SLOW: "ease-in-out",
  CUSTOM_BEZIER: "ease-in-out",
  CUSTOM_SPRING: "ease-in-out"
};

const OVERLAY_POSITIONS: Record<string, OverlayPosition> = {
  CENTER: "center",
  TOP_LEFT: "top-left",
  TOP_CENTER: "top-center",
  TOP_RIGHT: "top-right",
  BOTTOM_LEFT: "bottom-left",
  BOTTOM_CENTER: "bottom-center",
  BOTTOM_RIGHT: "bottom-right",
  MANUAL: "custom"
};

const MAX_DELAY_MS = 60_000;
const MAX_DURATION_MS = 10_000;
const DEFAULT_DELAY_MS = 1000;

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function buildFigmaPrototypeContext(root: FigmaNode): FigmaPrototypeContext {
  const nodesById = new Map<string, FigmaNode>();
  const parentSetByComponentId = new Map<string, string>();

  const walk = (node: FigmaNode | undefined, setId: string | undefined): void => {
    if (!node || typeof node !== "object") return;
    if (typeof node.id === "string" && node.id) {
      nodesById.set(node.id, node);
      if (node.type === "COMPONENT" && setId) {
        parentSetByComponentId.set(node.id, setId);
      }
    }
    const nextSetId = node.type === "COMPONENT_SET" && typeof node.id === "string" ? node.id : undefined;
    for (const child of node.children ?? []) {
      walk(child, nextSetId);
    }
  };

  walk(root, undefined);

  return {
    nodesById,
    parentSetByComponentId,
    figmaIdToFishId: new Map(),
    pending: []
  };
}

function mapTransition(
  tr: FigmaTransition | null | undefined,
  reportGap: (property: string, value?: string) => void
): SlideSpec {
  if (!tr || typeof tr !== "object") return {};
  const type = typeof tr.type === "string" ? tr.type : "";
  if (!type || type === "SCROLL_ANIMATE") return {};

  const spec: SlideSpec = {};
  const dir = typeof tr.direction === "string" ? DIRECTIONS[tr.direction] : undefined;

  switch (type) {
    case "DISSOLVE":
      spec.transition = "dissolve";
      break;
    case "SMART_ANIMATE":
      spec.transition = "morph";
      break;
    case "PUSH":
      spec.transition = "push";
      if (dir) spec.direction = dir;
      break;
    case "MOVE_IN":
      spec.transition = "slide";
      if (dir) spec.direction = dir;
      break;
    case "SLIDE_IN":
      spec.transition = "slide";
      if (dir) spec.direction = dir;
      reportGap(
        "interaction:transition:SLIDE_IN",
        "Figma's slide-in also fades the departing frame; FISH leaves it standing"
      );
      break;
    case "MOVE_OUT":
    case "SLIDE_OUT":
      spec.transition = "push";
      if (dir) spec.direction = OPPOSITE[dir];
      reportGap(
        `interaction:transition:${type}`,
        "Figma moves the departing frame while the arriving frame stays still; mapped as push"
      );
      break;
    default:
      reportGap(`interaction:transition:${type}`);
      return {};
  }

  if (typeof tr.duration === "number" && Number.isFinite(tr.duration) && tr.duration > 0) {
    spec.durationMs = Math.min(MAX_DURATION_MS, Math.round(tr.duration * 1000));
  }
  const easingType = tr.easing?.type;
  if (typeof easingType === "string" && EASINGS[easingType]) {
    spec.easing = EASINGS[easingType];
  }
  return spec;
}

function mapOverlaySpec(
  destNode: FigmaNode | undefined,
  relativePos: { x: number; y: number } | undefined
): OverlaySpec {
  const posKey = typeof destNode?.overlayPositionType === "string" ? destNode.overlayPositionType : "CENTER";
  const position = OVERLAY_POSITIONS[posKey] ?? "center";
  const bg = destNode?.overlayBackground;
  const hasDim = bg?.type === "SOLID_COLOR" && (bg.color?.a ?? 1) > 0;
  const closeOutside = destNode?.overlayBackgroundInteraction === "CLOSE_ON_CLICK_OUTSIDE";

  const out: OverlaySpec = {
    position,
    backdrop: hasDim ? "dim" : "none",
    closeOn: closeOutside ? ["outside", "escape"] : ["escape"]
  };
  if (position === "custom") {
    out.x = typeof relativePos?.x === "number" && Number.isFinite(relativePos.x) ? round2(relativePos.x) : 0;
    out.y = typeof relativePos?.y === "number" && Number.isFinite(relativePos.y) ? round2(relativePos.y) : 0;
  }
  return out;
}

function variantOfNode(node: FigmaNode | undefined): Record<string, string> | undefined {
  if (!node) return undefined;
  if (node.variantProperties && typeof node.variantProperties === "object") {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(node.variantProperties)) {
      if (k.trim() && typeof v === "string") out[k.trim()] = v;
    }
    if (Object.keys(out).length > 0) return out;
  }
  if (typeof node.name === "string" && node.name.includes("=")) {
    const parsed = parseVariantName(node.name);
    if (Object.keys(parsed).length > 0) return parsed;
  }
  return undefined;
}

function mapScrollOffset(pos: { x: number; y: number } | undefined): { x?: number; y?: number } | undefined {
  if (!pos || typeof pos !== "object") return undefined;
  const x = typeof pos.x === "number" && Number.isFinite(pos.x) && pos.x !== 0 ? round2(pos.x) : undefined;
  const y = typeof pos.y === "number" && Number.isFinite(pos.y) && pos.y !== 0 ? round2(pos.y) : undefined;
  if (x === undefined && y === undefined) return undefined;
  return { ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}) };
}

function mapSingleAction(
  action: FigmaAction,
  trigger: InteractionTrigger,
  delayMs: number | undefined,
  node: FigmaNode,
  ctx: FigmaPrototypeContext,
  reportGap: (property: string, value?: string) => void
): Interaction | null {
  const type = typeof action.type === "string" ? action.type : "";
  if (!type) return null;

  let candidate: Record<string, unknown> | null = null;

  if (type === "BACK") {
    candidate = { trigger, action: "back" };
  } else if (type === "CLOSE") {
    candidate = { trigger, action: "close-overlay" };
  } else if (type === "URL") {
    const url = normalizeLink(action.url);
    if (!url) {
      reportGap("interaction:url:invalid", String(action.url ?? ""));
      return null;
    }
    candidate = { trigger, action: "url", url };
  } else if (type === "NODE") {
    const rawDest = action.destinationId;
    if (typeof rawDest !== "string" || !rawDest) return null;
    const destId = ctx.figmaIdToFishId.get(rawDest) ?? sanitizeElementId(rawDest);
    const nav = typeof action.navigation === "string" ? action.navigation : "NAVIGATE";

    switch (nav) {
      case "NAVIGATE":
        candidate = {
          trigger,
          action: "navigate",
          frame: destId,
          ...mapTransition(action.transition, reportGap)
        };
        break;
      case "OVERLAY":
        candidate = {
          trigger,
          action: "open-overlay",
          frame: destId,
          overlay: mapOverlaySpec(ctx.nodesById.get(rawDest), action.overlayRelativePosition),
          ...mapTransition(action.transition, reportGap)
        };
        break;
      case "SWAP":
        candidate = {
          trigger,
          action: "swap-overlay",
          frame: destId,
          overlay: mapOverlaySpec(ctx.nodesById.get(rawDest), action.overlayRelativePosition),
          ...mapTransition(action.transition, reportGap)
        };
        break;
      case "SCROLL_TO": {
        const offset = mapScrollOffset(action.overlayRelativePosition);
        candidate = {
          trigger,
          action: "scroll-to",
          target: destId,
          ...(offset ? { offset } : {})
        };
        break;
      }
      case "CHANGE_TO": {
        const variant = variantOfNode(ctx.nodesById.get(rawDest));
        if (!variant) {
          reportGap("interaction:changeTo:unresolved", rawDest);
          return null;
        }
        const slide = mapTransition(action.transition, reportGap);
        const transition =
          slide.transition === "dissolve" || slide.transition === "morph" || slide.transition === "none"
            ? slide.transition
            : undefined;
        candidate = {
          trigger,
          action: "change-to",
          variant,
          ...(transition ? { transition } : {}),
          ...(transition && slide.durationMs !== undefined ? { durationMs: slide.durationMs } : {}),
          ...(transition && slide.easing !== undefined ? { easing: slide.easing } : {})
        };
        break;
      }
      default:
        reportGap(`interaction:navigation:${nav}`);
        return null;
    }
  } else {
    reportGap(`interaction:action:${type}`);
    return null;
  }

  if (delayMs !== undefined) candidate.delayMs = delayMs;
  const normalized = normalizeInteraction(candidate);
  if (!normalized.interaction) {
    if (normalized.reason) reportGap("interaction:invalid", `${node.name || node.id}: ${normalized.reason}`);
    return null;
  }
  return normalized.interaction;
}

function mapReactionList(
  reactions: readonly FigmaReaction[] | undefined,
  node: FigmaNode,
  ctx: FigmaPrototypeContext,
  reportGap: (property: string, value?: string) => void
): Interaction[] {
  if (!Array.isArray(reactions) || reactions.length === 0) return [];
  const out: Interaction[] = [];

  for (const reaction of reactions) {
    if (!reaction || typeof reaction !== "object") continue;
    const rawTrigger = reaction.trigger;
    const triggerType = typeof rawTrigger?.type === "string" ? rawTrigger.type : "ON_CLICK";
    const trigger = TRIGGERS[triggerType];
    if (!trigger) {
      reportGap(`interaction:trigger:${triggerType}`);
      continue;
    }
    let delayMs: number | undefined;
    if (trigger === "delay") {
      const sec =
        typeof rawTrigger?.timeout === "number" && Number.isFinite(rawTrigger.timeout)
          ? rawTrigger.timeout
          : typeof rawTrigger?.delay === "number" && Number.isFinite(rawTrigger.delay)
            ? rawTrigger.delay
            : DEFAULT_DELAY_MS / 1000;
      delayMs = Math.min(MAX_DELAY_MS, Math.max(0, Math.round(sec * 1000)));
    }

    const actions =
      Array.isArray(reaction.actions) && reaction.actions.length > 0
        ? reaction.actions
        : reaction.action
          ? [reaction.action]
          : [];
    for (const action of actions) {
      if (!action) continue;
      const mapped = mapSingleAction(action, trigger, delayMs, node, ctx, reportGap);
      if (mapped) out.push(mapped);
    }
  }
  return out;
}

function mapHyperlink(
  hyperlink: FigmaHyperlink | undefined,
  ctx: FigmaPrototypeContext
): Interaction | null {
  if (!hyperlink || typeof hyperlink !== "object") return null;
  const rawType = typeof hyperlink.type === "string" ? hyperlink.type : "";
  const urlVal = hyperlink.url ?? (rawType === "URL" ? hyperlink.value : undefined);
  if (urlVal) {
    const url = normalizeLink(urlVal);
    if (!url) return null;
    return normalizeInteraction({ trigger: "click", action: "url", url }).interaction ?? null;
  }
  const nodeVal = hyperlink.nodeID ?? (rawType === "NODE" ? hyperlink.value : undefined);
  if (typeof nodeVal === "string" && nodeVal) {
    const frame = ctx.figmaIdToFishId.get(nodeVal) ?? sanitizeElementId(nodeVal);
    return normalizeInteraction({ trigger: "click", action: "navigate", frame }).interaction ?? null;
  }
  return null;
}

export function resolveFigmaInteractions(
  prototype: FigmaPrototypeContext | undefined,
  gaps: FigmaGap[]
): void {
  if (!prototype || prototype.pending.length === 0) return;

  for (const { element, node } of prototype.pending) {
    const reportGap = (property: string, value?: string): void => {
      gaps.push({ id: node.id, name: node.name || node.type, property, value });
    };
    const mapped = mapReactionList(node.reactions, node, prototype, reportGap);
    const hasClick = mapped.some((item) => (item.trigger ?? "click") === "click");
    if (!hasClick && node.type === "TEXT") {
      const link = mapHyperlink(node.hyperlink ?? node.style?.hyperlink, prototype);
      if (link) mapped.push(link);
    }
    if (mapped.length > 0) {
      (element as unknown as { interactions: Interaction[] }).interactions = mapped;
    }
  }
}
