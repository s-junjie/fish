import { findMasterComponent } from "../../core/interactions/component-inventory";
import type {
  ComponentElement,
  DesignDocument,
  DesignElement,
  ElementStateName,
  InstanceElement
} from "../../core/dsl/types";

const GROUPS = {
  transform: [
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
    "scaleY"
  ],
  appearance: ["opacity", "blendMode", "borderRadius", "borderRadiusY", "cornerSmoothing"],
  shape: ["sweep", "startAngle", "innerRadius", "gap", "sides", "points"],
  fills: ["fills", "fillEnabled", "fillStyleId"],
  stroke: ["strokes", "strokeStyleId"],
  effects: ["effects", "effectStyleId"],
  typography: ["color", "style", "textStyleId"]
} as const satisfies Record<string, readonly string[]>;

export type StateOverrideGroup = keyof typeof GROUPS;

export const NO_STATE_OVERRIDES: ReadonlySet<string> = new Set();

export function masterOf(doc: DesignDocument, el: DesignElement): ComponentElement | null {
  return el.type === "instance" ? findMasterComponent(doc, (el as InstanceElement).componentId) : null;
}

function addStateKeys(keys: Set<string>, style: unknown): void {
  if (!style || typeof style !== "object") return;
  for (const key of Object.keys(style)) keys.add(key);
}

export function stateOverrideKeys(
  elements: readonly DesignElement[],
  state: ElementStateName,
  doc?: DesignDocument
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const el of elements) {
    addStateKeys(keys, (el as unknown as Record<string, unknown>)[state]);
    if (doc) addStateKeys(keys, (masterOf(doc, el) as unknown as Record<string, unknown> | null)?.[state]);
  }
  return keys;
}

export function hasStateOverride(keys: ReadonlySet<string>, group: StateOverrideGroup): boolean {
  return GROUPS[group].some((key) => keys.has(key));
}
