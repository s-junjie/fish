export const PUBLISHED_OPS = [
  "add-page",
  "create-token",
  "upsert-shader",
  "insert",
  "insert-html",
  "insert-icon",
  "insert-photo",
  "insert-video",
  "patch",
  "batch-patch",
  "replace",
  "remove",
  "move",
  "duplicate",
  "repeat",
  "intent",
  "boolean",
  "make-component",
  "extract-component",
  "swap-instance",
  "instantiate",
  "reset-instance",
  "detach-instance",
  "make-variant",
  "add-variant"
] as const;

export type PublishedOpName = (typeof PUBLISHED_OPS)[number];
