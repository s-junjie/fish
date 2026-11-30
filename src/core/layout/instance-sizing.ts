import { AutoLayoutFields, DesignElement } from "../dsl/types";
import { layoutOf, isInFlow } from "../dsl/layout-flat";
import { isContainer } from "../geometry/tree-ops";
import type { ChildSizeResolver } from "./box";

export function syncInstanceSizing(
  elements: DesignElement[],
  resolve: ChildSizeResolver | undefined
): DesignElement[] {
  if (!resolve) return elements;
  return syncInstanceList(elements, false, resolve);
}

function syncInstanceList(
  elements: DesignElement[],
  insideLayout: boolean,
  resolve: ChildSizeResolver
): DesignElement[] {
  let changed = false;
  const next = elements.map((el) => {
    if (el.type === "instance") {
      if (insideLayout && isInFlow(el)) return el;
      const box = resolve(el);
      if (!box || (box.width === el.width && box.height === el.height)) return el;
      changed = true;
      return { ...el, width: box.width, height: box.height };
    }
    if (isContainer(el) && el.children?.length) {
      const children = syncInstanceList(
        el.children,
        Boolean(layoutOf(el as AutoLayoutFields)),
        resolve
      );
      if (children !== el.children) {
        changed = true;
        return { ...el, children };
      }
    }
    return el;
  });
  return changed ? next : elements;
}
