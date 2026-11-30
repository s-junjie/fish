import {
  INTERACTION_ACTIONS,
  INTERACTION_TRIGGERS,
  OVERLAY_BACKDROPS,
  OVERLAY_CLOSE_TRIGGERS,
  OVERLAY_POSITIONS
} from "./schema-enums";
import { normalizeLink } from "./link";
import { normalizeSlide } from "./slide";
import { isPlainObject } from "./normalize/shared";
import type {
  Interaction,
  InteractionAction,
  InteractionTrigger,
  OverlayBackdrop,
  OverlayCloseTrigger,
  OverlayPosition,
  OverlaySpec,
  SlideSpec
} from "./types";

export const INTERACTION_ATTRIBUTE = "data-interactions";

const MAX_DELAY_MS = 60_000;
const DEFAULT_DELAY_MS = 1000;

export interface ResolvedOverlaySpec {
  position: OverlayPosition;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  backdrop: OverlayBackdrop;
  closeOn: OverlayCloseTrigger[];
}

export const DEFAULT_OVERLAY_SPEC: ResolvedOverlaySpec = {
  position: "center",
  backdrop: "dim",
  closeOn: ["outside", "escape"]
};

const TERMINAL_ACTIONS = new Set<InteractionAction>([
  "navigate",
  "url",
  "back",
  "open-overlay",
  "swap-overlay",
  "close-overlay"
]);

const serializedAttrCache = new WeakMap<readonly Interaction[], string>();

function inEnum<T extends readonly string[]>(list: T, value: unknown): T[number] | undefined {
  if (typeof value !== "string") return undefined;
  return (list as readonly string[]).includes(value) ? (value as T[number]) : undefined;
}

function trimNonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isTerminalAction(action: InteractionAction): boolean {
  return TERMINAL_ACTIONS.has(action);
}

export function interactionTriggerOf(interaction: Interaction): InteractionTrigger {
  return interaction.trigger ?? "click";
}

export function interactionTriggersWithTerminal(
  interactions: readonly Interaction[] | undefined
): Set<InteractionTrigger> {
  const taken = new Set<InteractionTrigger>();
  for (const item of interactions ?? []) {
    if (isTerminalAction(item.action)) taken.add(interactionTriggerOf(item));
  }
  return taken;
}

export function nextTerminalFreeTrigger(
  interactions: readonly Interaction[] | undefined
): InteractionTrigger | null {
  const taken = interactionTriggersWithTerminal(interactions);
  return INTERACTION_TRIGGERS.find((trigger) => !taken.has(trigger)) ?? null;
}

export function resolveOverlaySpec(spec?: OverlaySpec): ResolvedOverlaySpec {
  const position = spec?.position ?? DEFAULT_OVERLAY_SPEC.position;
  return {
    position,
    ...(position === "custom"
      ? {
          x: typeof spec?.x === "number" && Number.isFinite(spec.x) ? spec.x : 0,
          y: typeof spec?.y === "number" && Number.isFinite(spec.y) ? spec.y : 0,
          ...(typeof spec?.width === "number" && Number.isFinite(spec.width) && spec.width > 0
            ? { width: spec.width }
            : {}),
          ...(typeof spec?.height === "number" && Number.isFinite(spec.height) && spec.height > 0
            ? { height: spec.height }
            : {})
        }
      : {}),
    backdrop: spec?.backdrop ?? DEFAULT_OVERLAY_SPEC.backdrop,
    closeOn: spec?.closeOn !== undefined ? [...spec.closeOn] : [...DEFAULT_OVERLAY_SPEC.closeOn]
  };
}

export function normalizeOverlaySpec(raw: unknown): OverlaySpec | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: OverlaySpec = {};
  const aliasedPosition =
    raw.position === "top" ? "top-center" : raw.position === "bottom" ? "bottom-center" : raw.position;
  const position = inEnum(OVERLAY_POSITIONS, aliasedPosition) as OverlayPosition | undefined;
  if (position) out.position = position;
  if (position === "custom") {
    if (typeof raw.x === "number" && Number.isFinite(raw.x)) out.x = raw.x;
    if (typeof raw.y === "number" && Number.isFinite(raw.y)) out.y = raw.y;
    if (typeof raw.width === "number" && Number.isFinite(raw.width) && raw.width > 0) out.width = raw.width;
    if (typeof raw.height === "number" && Number.isFinite(raw.height) && raw.height > 0) out.height = raw.height;
  }
  const backdrop = inEnum(OVERLAY_BACKDROPS, raw.backdrop) as OverlayBackdrop | undefined;
  if (backdrop) out.backdrop = backdrop;
  if (Array.isArray(raw.closeOn)) {
    const unique: OverlayCloseTrigger[] = [];
    for (const item of raw.closeOn) {
      const trigger = inEnum(OVERLAY_CLOSE_TRIGGERS, item) as OverlayCloseTrigger | undefined;
      if (trigger && !unique.includes(trigger)) unique.push(trigger);
    }
    out.closeOn = unique;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function copySlideFields(target: Interaction, slide: SlideSpec | undefined): void {
  if (!slide) return;
  if (slide.transition !== undefined) target.transition = slide.transition;
  if (slide.durationMs !== undefined) target.durationMs = slide.durationMs;
  if (slide.easing !== undefined) target.easing = slide.easing;
  if (slide.direction !== undefined) target.direction = slide.direction;
}

export function normalizeInteraction(raw: unknown): { interaction?: Interaction; reason?: string } {
  if (!isPlainObject(raw)) return { reason: "interaction must be an object" };

  const action = inEnum(INTERACTION_ACTIONS, raw.action) as InteractionAction | undefined;
  if (!action) {
    return { reason: `interaction action ${JSON.stringify(raw.action)} is invalid` };
  }

  let trigger: InteractionTrigger = "click";
  if (raw.trigger !== undefined && raw.trigger !== null) {
    const parsedTrigger = inEnum(INTERACTION_TRIGGERS, raw.trigger) as InteractionTrigger | undefined;
    if (!parsedTrigger) {
      return { reason: `interaction trigger ${JSON.stringify(raw.trigger)} is invalid` };
    }
    trigger = parsedTrigger;
  }

  const out: Interaction = { trigger, action };

  switch (action) {
    case "navigate": {
      const frame = trimNonEmpty(raw.frame);
      if (!frame) return { reason: "navigate interaction requires a non-empty frame id" };
      out.frame = frame;
      copySlideFields(out, normalizeSlide(raw));
      break;
    }
    case "open-overlay":
    case "swap-overlay": {
      const frame = trimNonEmpty(raw.frame);
      if (!frame) return { reason: `${action} interaction requires a non-empty frame id` };
      out.frame = frame;
      const overlay = normalizeOverlaySpec(raw.overlay);
      if (overlay) out.overlay = overlay;
      copySlideFields(out, normalizeSlide(raw));
      break;
    }
    case "url": {
      const url = normalizeLink(raw.url);
      if (!url) return { reason: `url interaction target ${JSON.stringify(raw.url)} is invalid` };
      out.url = url;
      break;
    }
    case "back":
    case "close-overlay":
      break;
    case "change-to": {
      if (!isPlainObject(raw.variant)) {
        return { reason: "change-to interaction requires a variant object" };
      }
      const variant: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw.variant)) {
        const key = trimNonEmpty(k);
        if (key && typeof v === "string") variant[key] = v;
      }
      if (Object.keys(variant).length === 0) {
        return { reason: "change-to variant must set at least one string property" };
      }
      out.variant = variant;
      const target = trimNonEmpty(raw.target);
      if (target) out.target = target;
      const slide = normalizeSlide(raw);
      if (slide) {
        const { direction: _dir, ...rest } = slide;
        if (rest.transition === "push" || rest.transition === "slide") {
          delete rest.transition;
        }
        copySlideFields(out, rest);
      }
      break;
    }
    case "scroll-to": {
      const target = trimNonEmpty(raw.target);
      if (!target) return { reason: "scroll-to interaction requires a target element id" };
      out.target = target;
      if (isPlainObject(raw.offset)) {
        const x = typeof raw.offset.x === "number" && Number.isFinite(raw.offset.x) ? raw.offset.x : undefined;
        const y = typeof raw.offset.y === "number" && Number.isFinite(raw.offset.y) ? raw.offset.y : undefined;
        if (x !== undefined || y !== undefined) {
          out.offset = { ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}) };
        }
      }
      break;
    }
  }

  if (trigger === "delay") {
    const rawMs = typeof raw.delayMs === "number" && Number.isFinite(raw.delayMs) ? raw.delayMs : DEFAULT_DELAY_MS;
    out.delayMs = Math.min(MAX_DELAY_MS, Math.max(0, Math.round(rawMs)));
  }

  const description = trimNonEmpty(raw.description);
  if (description) out.description = description;

  return { interaction: out };
}

export function normalizeInteractions(raw: unknown): { interactions?: Interaction[]; repairs: string[] } {
  if (raw === undefined || raw === null) return { repairs: [] };
  if (!Array.isArray(raw)) {
    return { repairs: [`interactions must be an array, got ${typeof raw}; dropped`] };
  }
  const out: Interaction[] = [];
  const repairs: string[] = [];
  raw.forEach((item, index) => {
    const { interaction, reason } = normalizeInteraction(item);
    if (interaction) {
      out.push(interaction);
    } else if (reason) {
      repairs.push(`interactions[${index}]: ${reason}; dropped`);
    }
  });
  return { interactions: out.length > 0 ? out : undefined, repairs };
}

export function sameInteractions(
  a: readonly Interaction[] | undefined,
  b: readonly Interaction[] | undefined
): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  if (listA.length === 0) return true;
  return JSON.stringify(listA) === JSON.stringify(listB);
}

export function hasPointerTrigger(interactions: readonly Interaction[] | undefined): boolean {
  if (!interactions || interactions.length === 0) return false;
  return interactions.some((item) => interactionTriggerOf(item) !== "delay");
}

export function staticExportUrlOf(interactions: readonly Interaction[] | undefined): string | undefined {
  if (!interactions || interactions.length === 0) return undefined;
  for (const item of interactions) {
    if (interactionTriggerOf(item) !== "click") continue;
    if (item.action === "url" && item.url) return item.url;
    if (isTerminalAction(item.action)) return undefined;
  }
  return undefined;
}

function formatTriggerLabel(interaction: Interaction): string {
  switch (interactionTriggerOf(interaction)) {
    case "delay":
      return `After ${interaction.delayMs ?? DEFAULT_DELAY_MS}ms`;
    case "drag":
      return "Drag";
    case "hover":
      return "Hover";
    case "press":
      return "Press";
    case "mouse-enter":
      return "Mouse enter";
    case "mouse-leave":
      return "Mouse leave";
    case "mouse-down":
      return "Mouse down";
    case "mouse-up":
      return "Mouse up";
    case "click":
    default:
      return "Click";
  }
}

export function describeInteraction(
  interaction: Interaction,
  resolveFrameName?: (id: string) => string | undefined
): string {
  const trigger = formatTriggerLabel(interaction);

  let actionPart: string;
  switch (interaction.action) {
    case "navigate": {
      const id = interaction.frame ?? "";
      actionPart = resolveFrameName?.(id) ?? id;
      break;
    }
    case "open-overlay": {
      const id = interaction.frame ?? "";
      actionPart = `Open ${resolveFrameName?.(id) ?? id}`;
      break;
    }
    case "swap-overlay": {
      const id = interaction.frame ?? "";
      actionPart = `Swap ${resolveFrameName?.(id) ?? id}`;
      break;
    }
    case "close-overlay":
      actionPart = "Close overlay";
      break;
    case "back":
      actionPart = "Back";
      break;
    case "url":
      actionPart = interaction.url ?? "";
      break;
    case "change-to": {
      const pairs = Object.entries(interaction.variant ?? {})
        .map(([k, v]) => `${k}=${v}`)
        .join(", ");
      actionPart = pairs ? `Variant ${pairs}` : "Change variant";
      break;
    }
    case "scroll-to":
      actionPart = `Scroll to ${interaction.target ?? ""}`;
      break;
  }

  return `${trigger} → ${actionPart}`;
}

export function serializeInteractionsAttr(interactions: readonly Interaction[] | undefined): string | undefined {
  if (!interactions || interactions.length === 0) return undefined;
  const cached = serializedAttrCache.get(interactions);
  if (cached !== undefined) return cached;
  const json = JSON.stringify(interactions);
  serializedAttrCache.set(interactions, json);
  return json;
}

export function parseInteractionsAttr(raw: string | null): Interaction[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    const { interactions } = normalizeInteractions(parsed);
    return interactions ?? [];
  } catch {
    return [];
  }
}
