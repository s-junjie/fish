import type { ChildSizeResolver } from "./box";

let ambient: ChildSizeResolver | undefined;

export function resolveChildSize(
  explicit?: ChildSizeResolver
): ChildSizeResolver | undefined {
  return explicit ?? ambient;
}

export function setAmbientChildSizeResolver(next: ChildSizeResolver | undefined): void {
  ambient = next;
}

export function clearAmbientChildSizeResolver(): void {
  ambient = undefined;
}
