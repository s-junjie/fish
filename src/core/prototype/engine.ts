import { interactionTriggerOf, isTerminalAction } from "../dsl/interactions";
import type { Interaction, InteractionTrigger, SlideSpec } from "../dsl/types";

export interface PrototypeHost {
  navigate?(frameId: string, slide?: SlideSpec): boolean;
  openOverlay?(frameId: string, interaction: Interaction): boolean;
  swapOverlay?(frameId: string, interaction: Interaction): boolean;
  closeOverlay?(frameId?: string): boolean;
  back?(): boolean;
  openUrl?(url: string): boolean;
  changeTo?(interaction: Interaction, sourceElementId?: string): boolean;
  scrollTo?(interaction: Interaction): boolean;
}

export interface ResolveContext {
  sourceElementId?: string;
}

export function extractSlideSpec(interaction: Interaction): SlideSpec | undefined {
  const slide: SlideSpec = {};
  if (interaction.transition !== undefined) slide.transition = interaction.transition;
  if (interaction.durationMs !== undefined) slide.durationMs = interaction.durationMs;
  if (interaction.easing !== undefined) slide.easing = interaction.easing;
  if (interaction.direction !== undefined) slide.direction = interaction.direction;
  return Object.keys(slide).length > 0 ? slide : undefined;
}

export function resolveInteractions(
  interactions: readonly Interaction[] | undefined,
  trigger: InteractionTrigger
): Interaction[] {
  if (!interactions || interactions.length === 0) return [];
  const queue: Interaction[] = [];
  for (const item of interactions) {
    if (interactionTriggerOf(item) !== trigger) continue;
    queue.push(item);
    if (isTerminalAction(item.action)) break;
  }
  return queue;
}

function executeAction(item: Interaction, host: PrototypeHost, ctx?: ResolveContext): boolean {
  switch (item.action) {
    case "navigate":
      return item.frame ? Boolean(host.navigate?.(item.frame, extractSlideSpec(item))) : false;
    case "open-overlay":
      return item.frame ? Boolean(host.openOverlay?.(item.frame, item)) : false;
    case "swap-overlay":
      return item.frame ? Boolean(host.swapOverlay?.(item.frame, item)) : false;
    case "close-overlay":
      return Boolean(host.closeOverlay?.());
    case "back":
      return Boolean(host.back?.());
    case "url":
      return item.url ? Boolean(host.openUrl?.(item.url)) : false;
    case "change-to":
      return Boolean(host.changeTo?.(item, ctx?.sourceElementId));
    case "scroll-to":
      return Boolean(host.scrollTo?.(item));
  }
}

export function runInteractions(
  interactions: readonly Interaction[] | undefined,
  trigger: InteractionTrigger,
  host: PrototypeHost,
  ctx?: ResolveContext
): boolean {
  if (!interactions || interactions.length === 0) return false;
  let handled = false;
  for (const action of interactions) {
    if (interactionTriggerOf(action) !== trigger) continue;
    const ok = executeAction(action, host, ctx);
    if (ok) handled = true;
    if (ok && isTerminalAction(action.action)) break;
  }
  return handled;
}
