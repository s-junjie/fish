import { ComponentElement, DesignElement, InstanceElement } from "../dsl/types";
import { isContainer } from "../geometry/tree-ops";
import { createId } from "../id";


function instanceOfMaster(master: ComponentElement): InstanceElement {
  return {
    id: createId("inst"),
    type: "instance",
    name: master.name || master.type,
    componentId: master.id,
    x: master.x,
    y: master.y,
    width: master.width,
    height: master.height,
    sizing: master.sizing,
    rotation: master.rotation ?? 0,
    opacity: master.opacity ?? 1,
    visible: master.visible ?? true,
    overrides: []
  };
}

export function stripInnerMasters(children: DesignElement[]): {
  children: DesignElement[];
  hoisted: ComponentElement[];
} {
  const hoisted: ComponentElement[] = [];
  return { children: strip(children, hoisted), hoisted };
}

function strip(children: DesignElement[], hoisted: ComponentElement[]): DesignElement[] {
  const out: DesignElement[] = [];
  for (const el of children) {
    if (el.type === "component") {
      const master = el as ComponentElement;
      hoisted.push({ ...master, children: strip(master.children || [], hoisted) });
      out.push(instanceOfMaster(master));
      continue;
    }
    if (el.type === "componentSet") {
      const members = (el.children || []) as ComponentElement[];
      for (const member of members) {
        hoisted.push({ ...member, children: strip(member.children || [], hoisted) });
      }
      const first = members[0];
      out.push(first ? instanceOfMaster(first) : { ...el, children: [] });
      continue;
    }
    if (isContainer(el)) {
      out.push({ ...el, children: strip(el.children || [], hoisted) });
      continue;
    }
    out.push(el);
  }
  return out;
}

export function placeHoistedMasters(
  elements: DesignElement[],
  component: ComponentElement,
  masters: ComponentElement[]
): DesignElement[] {
  const GAP = 40;
  let cursor = component.x + component.width + GAP;
  const placed = masters.map((master) => {
    const next = { ...master, x: cursor, y: component.y };
    cursor += master.width + GAP;
    return next;
  });
  return insertAfterSibling(elements, component.id, placed);
}

function insertAfterSibling(
  elements: DesignElement[],
  anchorId: string,
  additions: DesignElement[]
): DesignElement[] {
  let inserted = false;
  const walk = (list: DesignElement[]): DesignElement[] => {
    const out: DesignElement[] = [];
    for (const el of list) {
      out.push(isContainer(el) ? { ...el, children: walk(el.children || []) } : el);
      if (el.id === anchorId) {
        out.push(...additions);
        inserted = true;
      }
    }
    return out;
  };
  const next = walk(elements);
  return inserted ? next : elements;
}
