import { ComponentElement } from "../dsl/types";

const held = new Map<string, ComponentElement>();

export function holdMaster(el: ComponentElement): void {
  held.set(el.id, el);
}

export function releaseMaster(id: string): void {
  held.delete(id);
}

export function clearHeldMasters(): void {
  held.clear();
}

export function heldMaster(componentId: string | undefined | null): ComponentElement | null {
  if (!componentId) return null;
  return held.get(componentId) ?? null;
}
