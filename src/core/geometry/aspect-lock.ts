import { DesignElement } from "../dsl/types";


export function isAspectLocked(el: DesignElement | null | undefined): boolean {
  return el?.constraints?.preserveAspectRatio === true;
}

export function withAspectLock<T extends DesignElement>(el: T, locked: boolean): T {
  if (locked) {
    return { ...el, constraints: { ...el.constraints, preserveAspectRatio: true } };
  }
  if (!el.constraints || el.constraints.preserveAspectRatio === undefined) return el;
  const { preserveAspectRatio, ...rest } = el.constraints;
  return { ...el, constraints: rest };
}
