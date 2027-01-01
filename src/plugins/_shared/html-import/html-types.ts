import type { AssetRef, DesignElement, DesignStyle, DesignToken, DocumentMode, ImagePaint } from "../../../core/dsl/types";

export interface ImportOptions {
  viewportWidth?: number;
  viewportHeight?: number;
  rootName?: string;
  styles?: readonly DesignStyle[];
  tokens?: readonly DesignToken[];
  skipTokens?: boolean;
  signal?: AbortSignal;
  takenIds?: Iterable<string>;
  onProgress?: (stage: "mount" | "assets" | "measure" | "build", percent?: number) => void;
}

export interface ImportReport {
  elementCount: number;
  downgraded: Array<{ id: string; name: string; maxDelta: number }>;
  unmapped: Array<{ path: string; property: string; value: string }>;
  sources: Array<{ id: string; path: string }>;
  maxDelta: number;
  maxTextDelta: number;
  styleBindings: number;
  tokensCreated: number;
  tokenBindings: number;
}

export type MissingPaint = Omit<ImagePaint, "assetId" | "type">;

export interface MissingAsset {
  elementId: string;
  url: string;
  paint: MissingPaint;
  position?: { x: number; y: number };
}

export interface ImportedTokens {
  tokens: DesignToken[];
  styles: DesignStyle[];
  modes: DocumentMode[];
  numberModes?: DocumentMode[];
}

export interface ImportResult {
  elements: DesignElement[];
  assets: AssetRef[];
  missing: MissingAsset[];
  tokens?: ImportedTokens;
  report: ImportReport;
}

export const DEFAULT_VIEWPORT_WIDTH = 1280;
export const DEFAULT_VIEWPORT_HEIGHT = 900;
