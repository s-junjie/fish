import { DesignElement } from "../../core/dsl/types";

export interface Resolved<T> {
  value: T;
  mixed: boolean;
}

export const MIXED_LABEL = "Mixed";

export function resolveAcross<T>(
  elements: readonly DesignElement[],
  pick: (el: DesignElement) => T
): Resolved<T> {
  if (elements.length === 0) return { value: undefined as unknown as T, mixed: false };
  const first = pick(elements[0]);
  for (let i = 1; i < elements.length; i++) {
    if (!Object.is(pick(elements[i]), first)) return { value: first, mixed: true };
  }
  return { value: first, mixed: false };
}

export function resolveValues<T>(values: readonly T[]): Resolved<T> {
  const first = values[0];
  for (let i = 1; i < values.length; i++) {
    if (!Object.is(values[i], first)) return { value: first, mixed: true };
  }
  return { value: first, mixed: false };
}