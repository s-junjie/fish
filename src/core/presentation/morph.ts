import { DesignElement } from "../dsl/types";
import { Rect } from "../geometry/bounds";
import { isContainer } from "../geometry/tree-ops";
import { textPaintsOneLine } from "../layout/text-sizing";

export interface MorphPair {
  name: string;
  fromId: string;
  toId: string;
  from: Rect;
  to: Rect;
  fromLocal: { x: number; y: number };
  fromOpacity: number;
  toOpacity: number;
  depth: number;
  oneLine: boolean;
  fromEl?: DesignElement;
  toEl?: DesignElement;
}

export interface MorphSolo {
  id: string;
  name: string | undefined;
  box: Rect;
  depth: number;
  parentId: string | null;
  order: number;
  el: DesignElement;
}

export interface MorphMatch {
  pairs: MorphPair[];
  exits: MorphSolo[];
  enters: MorphSolo[];
}

function matchKey(el: DesignElement): string | null {
  return el.name?.trim() || null;
}

const opacityOf = (el: DesignElement): number => el.opacity ?? 1;

const ZERO = { x: 0, y: 0 };

function boxOf(el: DesignElement, shift: { x: number; y: number }): Rect {
  return { x: el.x + shift.x, y: el.y + shift.y, width: el.width, height: el.height };
}

function solo(
  el: DesignElement,
  depth: number,
  shift: { x: number; y: number },
  parentId: string | null,
  order: number
): MorphSolo {
  return { id: el.id, name: el.name, box: boxOf(el, shift), depth, parentId, order, el };
}

interface Sibling {
  el: DesignElement;
  order: number;
}

interface Partition {
  groups: Map<string, Sibling[]>;
  unnamed: Sibling[];
}

function partition(list: DesignElement[]): Partition {
  const groups = new Map<string, Sibling[]>();
  const unnamed: Sibling[] = [];
  for (const [order, el] of list.entries()) {
    if (el.visible === false) continue;
    const key = matchKey(el);
    if (key === null) {
      unnamed.push({ el, order });
      continue;
    }
    const bucket = groups.get(key);
    if (bucket) bucket.push({ el, order });
    else groups.set(key, [{ el, order }]);
  }
  return { groups, unnamed };
}

export function matchSlides(from: DesignElement, to: DesignElement): MorphMatch {
  const pairs: MorphPair[] = [];
  const exits: MorphSolo[] = [];
  const enters: MorphSolo[] = [];

  const walk = (
    fromChildren: DesignElement[],
    toChildren: DesignElement[],
    depth: number,
    fromShift: { x: number; y: number },
    toShift: { x: number; y: number },
    parentId: string | null
  ) => {
    const fromSplit = partition(fromChildren);
    const toSplit = partition(toChildren);
    const fromGroups = fromSplit.groups;
    const toGroups = toSplit.groups;

    for (const { el, order } of fromSplit.unnamed) exits.push(solo(el, depth, fromShift, parentId, order));
    for (const { el, order } of toSplit.unnamed) enters.push(solo(el, depth, toShift, parentId, order));

    for (const [key, fromList] of fromGroups) {
      const toList = toGroups.get(key);
      if (!toList) {
        for (const { el, order } of fromList) exits.push(solo(el, depth, fromShift, parentId, order));
        continue;
      }
      const shared = Math.min(fromList.length, toList.length);
      for (let i = 0; i < shared; i++) {
        const a = fromList[i].el;
        const b = toList[i].el;
        pairs.push({
          name: a.name!.trim(),
          fromId: a.id,
          toId: b.id,
          from: boxOf(a, fromShift),
          to: boxOf(b, toShift),
          fromLocal: { x: a.x, y: a.y },
          fromOpacity: opacityOf(a),
          toOpacity: opacityOf(b),
          depth,
          oneLine: a.type === "text" && b.type === "text" && textPaintsOneLine(a) && textPaintsOneLine(b),
          fromEl: a,
          toEl: b
        });
        if (isContainer(a) || isContainer(b)) {
          walk(
            isContainer(a) ? a.children || [] : [],
            isContainer(b) ? b.children || [] : [],
            depth + 1,
            { x: fromShift.x + a.x, y: fromShift.y + a.y },
            { x: toShift.x + b.x, y: toShift.y + b.y },
            a.id
          );
        }
      }
      for (let i = shared; i < fromList.length; i++)
        exits.push(solo(fromList[i].el, depth, fromShift, parentId, fromList[i].order));
      for (let i = shared; i < toList.length; i++)
        enters.push(solo(toList[i].el, depth, toShift, parentId, toList[i].order));
      toGroups.delete(key);
    }

    for (const toList of toGroups.values()) {
      for (const { el, order } of toList) enters.push(solo(el, depth, toShift, parentId, order));
    }
  };

  if (isContainer(from) && isContainer(to)) {
    walk(from.children || [], to.children || [], 0, ZERO, ZERO, null);
  }
  return { pairs, exits, enters };
}
