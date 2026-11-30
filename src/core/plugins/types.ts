import type { AssetRef, DesignElement } from "../dsl/types";

export interface AssetCredit {
  name: string;
  url: string;
  license?: string;
}

export interface IconRenderSpec {
  mode: "stroke" | "fill";
  fillRule?: "nonzero" | "evenodd";
  strokeWidth?: number;
  cap?: "butt" | "round" | "square";
  join?: "miter" | "round" | "bevel";
}

export interface AssetSearchOptions {
  license?: string;
}

export interface AssetSearchResult {
  id: string;
  name: string;
  tags?: string[];
  iconPaths?: string[];
  iconRender?: IconRenderSpec;
  preview?: string;
  src?: string;
  width?: number;
  height?: number;
  displayMaxDimension?: number;
  credit?: AssetCredit;
  downloadUrl?: string;
}

export interface AssetInsertTarget {
  x: number;
  y: number;
}

export interface AssetInsertResult {
  element: DesignElement;
  asset?: AssetRef;
}

export const ICON_PAGE_SIZE = 120;

export interface AssetProvider {
  id: string;
  name: string;
  nameKey?: string;
  kind: "icon" | "image";
  search(
    query: string,
    limit?: number,
    offset?: number,
    options?: AssetSearchOptions
  ): Promise<AssetSearchResult[]>;
  insert(
    result: AssetSearchResult,
    target: AssetInsertTarget
  ): AssetInsertResult | Promise<AssetInsertResult>;
  remote?: boolean;
}

export interface AssetInsertPayload {
  providerId?: string;
  result?: AssetSearchResult;
  insert?: "remote-image" | "element";
  element?: DesignElement;
  assetId?: string;
  componentId?: string;
}

export const ASSET_MIME = "application/x-fish-asset";
