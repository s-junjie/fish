import type { DesignDocument, DesignElement } from "../dsl/types";
import type { Button } from "../../ui/Button";
import type { SegmentedControl } from "../../ui/SegmentedControl";
import type { ColorField } from "../../ui/ColorField";

export interface PluginHostContext {
  ui: {
    Button: typeof Button;
    SegmentedControl: typeof SegmentedControl;
    ColorField?: typeof ColorField;
    checkerboardStyle: Record<string, string>;
    injectStyles: (css: string) => void;
  };
  docRef: { current: DesignDocument };
  primarySelected: DesignElement | null;
  commitSnapshot: (doc: DesignDocument) => void;
  notify: (msg: string) => void;
  locale: string;
  dropTopLeft: (size: { width: number; height: number }) => { x: number; y: number };
}

export type PluginResizeMode = "none" | "vertical" | "horizontal" | "both";

export interface PluginAttribution {
  name: string;
  url: string;
}

