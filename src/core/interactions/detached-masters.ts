import { ComponentElement } from "../dsl/types";

const held = new Map<string, ComponentElement>();
let heldVersion = 0;

export function holdMaster(el: ComponentElement): void {
  held.set(el.id, el);
  heldVersion += 1;
}

export function releaseMaster(id: string): void {
  if (held.delete(id)) heldVersion += 1;
}

export function clearHeldMasters(): void {
  if (held.size > 0) {
    held.clear();
    heldVersion += 1;
  }
}

export function getHeldMastersVersion(): number {
  return heldVersion;
}

export function heldMaster(componentId: string | undefined | null): ComponentElement | null {
  if (!componentId) return null;
  return held.get(componentId) ?? null;
}
