import type { ContainerElement, DesignElement } from "../dsl/types";
import { relayoutDocumentTree } from "../compile";
import { isContainer } from "../geometry/tree-ops";
import type { Rect } from "./html-walk";
import { layoutOf, withLayout } from "../dsl/layout-flat";

export interface Downgrade {
  id: string;
  name: string;
  maxDelta: number;
}

export interface VerifyResult {
  elements: DesignElement[];
  downgraded: Downgrade[];
  maxDelta: number;
  maxTextDelta: number;
}

export const DEFAULT_TOLERANCE = 1;

interface Stats {
  max: number;
  text: number;
}

export function verifyImport(
  elements: DesignElement[],
  measured: Map<string, Rect>,
  tolerance: number = DEFAULT_TOLERANCE
): VerifyResult {
  let current = elements;
  const downgraded: Downgrade[] = [];

  for (let pass = 0; pass < 16; pass++) {
    const offenders = new Map<string, number>();
    scan(relayoutDocumentTree(current), 0, 0, measured, tolerance, offenders, { max: 0, text: 0 });
    if (offenders.size === 0) break;
    current = stripLayout(current, offenders, downgraded);
  }

  const stats: Stats = { max: 0, text: 0 };
  scan(relayoutDocumentTree(current), 0, 0, measured, tolerance, new Map(), stats);
  return { elements: current, downgraded, maxDelta: stats.max, maxTextDelta: stats.text };
}

function boxDelta(a: { x: number; y: number; width: number; height: number }, b: Rect): number {
  return Math.max(
    Math.abs(a.x - b.x),
    Math.abs(a.y - b.y),
    Math.abs(a.width - b.width),
    Math.abs(a.height - b.height)
  );
}

function scan(
  elements: DesignElement[],
  originX: number,
  originY: number,
  measured: Map<string, Rect>,
  tolerance: number,
  offenders: Map<string, number>,
  stats: Stats
): void {
  for (const el of elements) {
    const x = originX + el.x;
    const y = originY + el.y;
    const truth = measured.get(el.id);

    if (truth && !el.rotation) {
      const delta = boxDelta({ x, y, width: el.width, height: el.height }, truth);
      if (delta > stats.max) stats.max = delta;
      if (el.type === "text" && delta > stats.text) stats.text = delta;
    }

    if (!isContainer(el) || !el.children) continue;

    if (layoutOf(el)) {
      const anchor = truth ?? { x, y, width: el.width, height: el.height };
      let worst = 0;
      for (const child of el.children) {
        if (child.rotation || child.position === "absolute" || child.visible === false) continue;
        const childTruth = measured.get(child.id);
        if (!childTruth) continue;
        worst = Math.max(
          worst,
          boxDelta(
            { x: child.x, y: child.y, width: child.width, height: child.height },
            { x: childTruth.x - anchor.x, y: childTruth.y - anchor.y, width: childTruth.width, height: childTruth.height }
          )
        );
      }
      if (worst > tolerance) offenders.set(el.id, worst);
    }

    scan(el.children, x, y, measured, tolerance, offenders, stats);
  }
}

function stripLayout(
  elements: DesignElement[],
  offenders: Map<string, number>,
  downgraded: Downgrade[]
): DesignElement[] {
  return elements.map((el) => {
    if (!isContainer(el) || !el.children) return el;
    const children = stripLayout(el.children, offenders, downgraded);
    if (!layoutOf(el) || !offenders.has(el.id)) {
      return children === el.children ? el : ({ ...el, children } as DesignElement);
    }

    downgraded.push({
      id: el.id,
      name: el.name ?? el.type,
      maxDelta: Math.round((offenders.get(el.id) ?? 0) * 100) / 100
    });

    const rest = withLayout(el, undefined);
    return {
      ...(rest as ContainerElement),
      children: children.map(stripChildSizing)
    } as DesignElement;
  });
}

function stripChildSizing(el: DesignElement): DesignElement {
  if (isContainer(el) || el.sizing === undefined) return el;
  const { sizing: _dropped, ...rest } = el;
  return rest as DesignElement;
}
