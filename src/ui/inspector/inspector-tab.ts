import { signal } from "@preact/signals";

export type InspectorTab = "design" | "prototype" | "agent";

export const inspectorTab = signal<InspectorTab>("design");
