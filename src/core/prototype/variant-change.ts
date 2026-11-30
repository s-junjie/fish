import type {
  ComponentElement,
  ComponentOverride,
  DesignDocument,
  DesignElement,
  FrameElement,
  InstanceElement,
  Interaction
} from "../dsl/types";
import { findElementById } from "../geometry/tree-query";
import { flattenElements } from "../geometry/tree-ops";
import { mapElements } from "../geometry/tree-edit";
import { findComponentSet, findMasterComponent, findVariantMember } from "../interactions/component-inventory";
import { resolveInstanceContent } from "../interactions/instance-resolve";
import {
  resolveInstanceBox,
  resolveInstanceNumberMode,
  resolveInstanceTheme,
  type InstanceBox
} from "../interactions/instance-inherit";
import { getActiveNumberMode, getActiveTheme } from "../interactions/mode-ops";
import { styleTables } from "../interactions/style-tables";
import { matchSlides } from "../presentation/morph";
import { morphSlide } from "../presentation/animate";

export interface VariantTransitionState {
  fromComponentId: string;
  toComponentId: string;
  transition: "dissolve" | "morph";
  progress: number;
}

export interface ResolvedVariantChange {
  instanceId: string;
  prevComponentId: string;
  nextComponentId: string;
}

type VariantOwner = InstanceElement | ComponentElement;

function isVariantOwner(el: DesignElement): el is VariantOwner {
  return el.type === "instance" || (el.type === "component" && Boolean((el as ComponentElement).setId));
}

function findVariantOwner(
  elements: readonly DesignElement[],
  targetOrSourceId?: string
): VariantOwner | null {
  if (!targetOrSourceId) return null;
  let treeMatch: VariantOwner | null = null;
  let prefixMatch: VariantOwner | null = null;
  const walk = (nodes: readonly DesignElement[], nearest: VariantOwner | null) => {
    for (const el of nodes) {
      const owned = isVariantOwner(el);
      const currentOwner = owned ? el : nearest;
      if (owned) {
        if (el.id === targetOrSourceId) {
          treeMatch = el;
          return;
        }
        if (
          (targetOrSourceId.startsWith(`${el.id}_`) || targetOrSourceId.startsWith(`${el.id}/`)) &&
          (!prefixMatch || el.id.length > prefixMatch.id.length)
        ) {
          prefixMatch = el;
        }
      } else if (el.id === targetOrSourceId && nearest) {
        treeMatch = nearest;
        return;
      }
      if ("children" in el && Array.isArray(el.children)) {
        walk(el.children, currentOwner);
        if (treeMatch) return;
      }
    }
  };
  walk(elements, null);
  return treeMatch ?? prefixMatch;
}

export function resolveChangeToTarget(
  doc: DesignDocument,
  pageElements: readonly DesignElement[],
  instanceVariants: Readonly<Record<string, string>>,
  interaction: Interaction,
  sourceElementId?: string
): ResolvedVariantChange | null {
  if (!interaction.variant || Object.keys(interaction.variant).length === 0) return null;
  const lookupId = interaction.target ?? sourceElementId;
  const owner = findVariantOwner(pageElements, lookupId);
  if (!owner) return null;

  const baseComponentId = owner.type === "instance" ? owner.componentId : owner.id;
  const prevComponentId = instanceVariants[owner.id] ?? baseComponentId;
  const set = findComponentSet(doc, prevComponentId);
  if (!set) return null;

  const currentMember = set.members.find((m) => m.id === prevComponentId);
  const merged = { ...(currentMember?.variantProperties ?? {}), ...interaction.variant };
  const targetMember = findVariantMember(set, merged);
  if (!targetMember) return null;

  return {
    instanceId: owner.id,
    prevComponentId,
    nextComponentId: targetMember.id
  };
}

function remapVariantOverrides(
  overrides: readonly ComponentOverride[],
  prevMaster: ComponentElement,
  nextMaster: ComponentElement,
  doc?: DesignDocument
): ComponentOverride[] {
  const prevFlat = flattenElements(prevMaster.children ?? []);
  const nextFlat = flattenElements(nextMaster.children ?? []);
  const nextByName = new Map<string, DesignElement[]>();
  const nextByType = new Map<string, DesignElement[]>();
  for (const node of nextFlat) {
    if (node.name) {
      const list = nextByName.get(node.name);
      if (list) list.push(node);
      else nextByName.set(node.name, [node]);
    }
    const typeList = nextByType.get(node.type);
    if (typeList) typeList.push(node);
    else nextByType.set(node.type, [node]);
  }
  const prevNameIdx = new Map<string, number>();
  const prevTypeIdx = new Map<string, number>();
  const nameSeen = new Map<string, number>();
  const typeSeen = new Map<string, number>();
  for (const node of prevFlat) {
    if (node.name) {
      const i = nameSeen.get(node.name) ?? 0;
      prevNameIdx.set(node.id, i);
      nameSeen.set(node.name, i + 1);
    }
    const ti = typeSeen.get(node.type) ?? 0;
    prevTypeIdx.set(node.id, ti);
    typeSeen.set(node.type, ti + 1);
  }
  const matchNode = (id: string): { oldNode: DesignElement | null; nextNode: DesignElement | null } => {
    const oldNode = findElementById(prevMaster.children ?? [], id);
    if (!oldNode) return { oldNode: null, nextNode: null };
    const byName = oldNode.name ? nextByName.get(oldNode.name)?.[prevNameIdx.get(oldNode.id) ?? 0] : undefined;
    const nextNode = byName ?? nextByType.get(oldNode.type)?.[prevTypeIdx.get(oldNode.id) ?? 0] ?? null;
    return { oldNode, nextNode };
  };
  const remapTargetId = (targetId: string): string => {
    const slash = targetId.indexOf("/");
    if (slash > 0) {
      const head = targetId.slice(0, slash);
      const tail = targetId.slice(slash + 1);
      if (head === prevMaster.id) return `${nextMaster.id}/${remapTargetId(tail)}`;
      const { oldNode, nextNode } = matchNode(head);
      if (!oldNode || !nextNode) return targetId;
      let nextTail = tail;
      if (
        doc &&
        oldNode.type === "instance" &&
        nextNode.type === "instance" &&
        (oldNode as InstanceElement).componentId !== (nextNode as InstanceElement).componentId
      ) {
        const subPrev = findMasterComponent(doc, (oldNode as InstanceElement).componentId);
        const subNext = findMasterComponent(doc, (nextNode as InstanceElement).componentId);
        if (subPrev && subNext) {
          nextTail = remapVariantOverrides([{ targetId: tail, property: "visible", value: true }], subPrev, subNext, doc)[0].targetId;
        }
      }
      return `${nextNode.id}/${nextTail}`;
    }
    if (targetId === prevMaster.id) return nextMaster.id;
    const { nextNode } = matchNode(targetId);
    return nextNode ? nextNode.id : targetId;
  };
  return overrides.map((ov) => {
    const nextId = remapTargetId(ov.targetId);
    return nextId === ov.targetId ? ov : { ...ov, targetId: nextId };
  });
}

function resolveVariantOverrides(
  inst: InstanceElement,
  nextMaster: ComponentElement,
  doc?: DesignDocument
): ComponentOverride[] | undefined {
  if (!inst.overrides || inst.overrides.length === 0 || !doc) return inst.overrides;
  const prevMaster = findMasterComponent(doc, inst.componentId);
  if (!prevMaster || prevMaster.id === nextMaster.id) return inst.overrides;
  return remapVariantOverrides(inst.overrides, prevMaster, nextMaster, doc);
}

function boxAsFrame(
  id: string,
  x: number,
  y: number,
  box: InstanceBox,
  children: DesignElement[]
): FrameElement {
  return {
    id,
    type: "frame",
    x,
    y,
    width: box.width,
    height: box.height,
    fills: box.fillsActive ? box.fills : [],
    strokes: box.strokes,
    ...(box.borderRadius !== undefined ? { borderRadius: box.borderRadius } : {}),
    ...(box.borderRadiusY !== undefined ? { borderRadiusY: box.borderRadiusY } : {}),
    ...(box.cornerSmoothing !== undefined ? { cornerSmoothing: box.cornerSmoothing } : {}),
    ...(box.effects.length > 0 ? { effects: box.effects } : {}),
    overflow: box.overflow ?? "visible",
    children
  };
}

function buildAnimatedVariantNode(
  inst: InstanceElement,
  fromMaster: ComponentElement,
  toMaster: ComponentElement,
  tr: VariantTransitionState,
  doc: DesignDocument
): FrameElement {
  const p = tr.progress < 0 ? 0 : tr.progress > 1 ? 1 : tr.progress;
  const tables = styleTables(doc);
  const fromInst: InstanceElement = {
    ...inst,
    componentId: tr.fromComponentId,
    overrides: resolveVariantOverrides(inst, fromMaster, doc)
  };
  const toInst: InstanceElement = {
    ...inst,
    componentId: tr.toComponentId,
    overrides: resolveVariantOverrides(inst, toMaster, doc)
  };
  const baseTheme = getActiveTheme(doc);
  const baseNumberMode = getActiveNumberMode(doc);
  const fromOpts = {
    theme: resolveInstanceTheme(fromInst, fromMaster, baseTheme),
    numberMode: resolveInstanceNumberMode(fromInst, fromMaster, baseNumberMode),
    tables
  };
  const toOpts = {
    theme: resolveInstanceTheme(toInst, toMaster, baseTheme),
    numberMode: resolveInstanceNumberMode(toInst, toMaster, baseNumberMode),
    tables
  };
  const fromContent = resolveInstanceContent(fromInst, fromMaster, fromOpts);
  const toContent = resolveInstanceContent(toInst, toMaster, toOpts);
  const fromBox = resolveInstanceBox(fromInst, fromMaster, fromContent, fromOpts);
  const toBox = resolveInstanceBox(toInst, toMaster, toContent, toOpts);

  const width = fromBox.width + (toBox.width - fromBox.width) * p;
  const height = fromBox.height + (toBox.height - fromBox.height) * p;
  const mergedInteractions: Interaction[] | undefined =
    inst.interactions?.length || toMaster.interactions?.length
      ? [...(inst.interactions ?? []), ...(toMaster.interactions ?? [])]
      : undefined;

  if (tr.transition === "dissolve") {
    const baseOpacity = inst.opacity ?? 1;
    const fromClone: InstanceElement = {
      ...fromInst,
      id: `${inst.id}__from`,
      x: 0,
      y: 0,
      opacity: baseOpacity * (1 - p),
      interactions: undefined
    };
    const toClone: InstanceElement = {
      ...toInst,
      id: `${inst.id}__to`,
      x: 0,
      y: 0,
      opacity: baseOpacity * p,
      interactions: undefined
    };
    return {
      id: inst.id,
      type: "frame",
      name: inst.name,
      x: inst.x,
      y: inst.y,
      width,
      height,
      overflow: "visible",
      ...(mergedInteractions ? { interactions: mergedInteractions } : {}),
      children: [fromClone, toClone]
    };
  }

  const fromFrame = boxAsFrame(inst.id, inst.x, inst.y, fromBox, fromContent.children);
  const toFrame = boxAsFrame(inst.id, inst.x, inst.y, toBox, toContent.children);
  const rawMatch = matchSlides(fromFrame, toFrame);
  const toIds = new Set(flattenElements(toFrame.children ?? []).map((el) => el.id));
  const safeMatch = {
    ...rawMatch,
    exits: rawMatch.exits.map((exit) =>
      toIds.has(exit.el.id) ? { ...exit, id: `${exit.id}__exit`, el: { ...exit.el, id: `${exit.el.id}__exit` } } : exit
    )
  };
  const morphed = morphSlide(fromFrame, toFrame, safeMatch, p) as FrameElement;
  return {
    ...morphed,
    name: inst.name,
    width,
    height,
    ...(inst.opacity !== undefined ? { opacity: inst.opacity } : {}),
    ...(mergedInteractions ? { interactions: mergedInteractions } : {})
  };
}

function asVirtualInstance(
  comp: ComponentElement,
  componentId: string,
  targetMaster?: ComponentElement | null
): InstanceElement {
  return {
    id: comp.id,
    type: "instance",
    componentId,
    name: comp.name,
    x: comp.x,
    y: comp.y,
    width: targetMaster?.width ?? comp.width,
    height: targetMaster?.height ?? comp.height,
    ...(comp.opacity !== undefined ? { opacity: comp.opacity } : {})
  };
}

export function applyInstanceVariants(
  elements: DesignElement[],
  variants: Readonly<Record<string, string>>,
  doc?: DesignDocument,
  transitions?: Readonly<Record<string, VariantTransitionState>>
): DesignElement[] {
  const hasVariants = Object.keys(variants).length > 0;
  const hasTransitions = Boolean(transitions && Object.keys(transitions).length > 0);
  if (!hasVariants && !hasTransitions) return elements;
  return mapElements(elements, (el) => {
    const isCompVariant = el.type === "component" && Boolean((el as ComponentElement).setId);
    if (el.type !== "instance" && !isCompVariant) return el;
    const inst = isCompVariant
      ? asVirtualInstance(el as ComponentElement, el.id)
      : (el as InstanceElement);
    const activeTr = transitions?.[inst.id];
    if (doc && activeTr && activeTr.progress < 1 && activeTr.fromComponentId !== activeTr.toComponentId) {
      const fromMaster = findMasterComponent(doc, activeTr.fromComponentId);
      const toMaster = findMasterComponent(doc, activeTr.toComponentId);
      if (fromMaster && toMaster) {
        return buildAnimatedVariantNode(inst, fromMaster, toMaster, activeTr, doc);
      }
    }
    const nextComponentId = variants[inst.id];
    if (nextComponentId && nextComponentId !== inst.componentId) {
      const nextMaster = doc ? findMasterComponent(doc, nextComponentId) : null;
      if (isCompVariant) {
        return asVirtualInstance(el as ComponentElement, nextComponentId, nextMaster);
      }
      const overrides = nextMaster ? resolveVariantOverrides(inst, nextMaster, doc) : inst.overrides;
      return { ...inst, componentId: nextComponentId, ...(overrides ? { overrides } : {}) };
    }
    return el;
  });
}
