import { signal } from "@preact/signals";
import type { DesignDocument, ImagePaint, Paint } from "../../core/dsl/types";
import { cropFromFraming, assetNaturalSize } from "../../core/geometry/image-crop";
import { measureNaturalSize } from "../../core/interactions/image-loader";
import { findNodeById } from "../../core/interactions/component-swap";
import { writeNodeEdit } from "../../core/interactions/instance-overrides";
import { t } from "../../i18n";
import { requestImagePaintOpen } from "./image-paint-open";
import { assetDisplayUri } from "../../core/assets/asset-url";

export interface ImageCropTarget {
  elId: string;
  paintIndex: number;
}

export const imageCropTarget = signal<ImageCropTarget | null>(null);

export function setImageCropTarget(next: ImageCropTarget | null) {
  const current = imageCropTarget.peek();
  const same =
    current === next ||
    (!!current && !!next && current.elId === next.elId && current.paintIndex === next.paintIndex);
  if (same) return;
  imageCropTarget.value = next;
}

export function getImageCropTarget(): ImageCropTarget | null {
  return imageCropTarget.peek();
}

export interface BeginImageCropDeps {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  target: ImageCropTarget;
  hint?: (message: string) => void;
}

export async function beginImageCrop(deps: BeginImageCropDeps): Promise<boolean> {
  const { docRef, commitSnapshot, target: which, hint } = deps;
  const doc = docRef.current;
  const el = findNodeById(doc, which.elId);
  const paint = el ? ((el.fills ?? [])[which.paintIndex] as Paint | undefined) : undefined;
  if (!el || !paint || paint.type !== "image") return false;

  if (el.locked) {
    hint?.(t("component.derivedChildLocked"));
    return false;
  }

  const asset = (doc.assets ?? []).find((a) => a.id === paint.assetId);
  if (!asset?.uri) {
    hint?.(t("image.missingAsset"));
    return false;
  }

const measured = assetNaturalSize(asset) ?? (await measureNaturalSize(await assetDisplayUri(asset.uri)));
  if (!measured) {
    hint?.(t("image.noSize"));
    return false;
  }

  const crop =
    paint.crop ??
    cropFromFraming({
      box: { width: el.width, height: el.height },
      natural: measured,
      fit: paint.fit,
      focalPoint: paint.focalPoint
    });

  const nextPaint: ImagePaint = { ...paint, fit: "crop", crop };
  const cropped = writeNodeEdit(doc, el.id, (item) => {
    const fills = item.fills ?? [];
    return {
      ...item,
      fillEnabled: true,
      fills: fills.map((f, i) => (i === which.paintIndex ? nextPaint : f))
    };
  });
const measuredSizes = measured.width === asset.width && measured.height === asset.height
    ? null
    : { width: measured.width, height: measured.height };
  const base = cropped ?? doc;
  const withAssets: DesignDocument = measuredSizes
    ? {
        ...base,
        assets: (base.assets ?? []).map((a) => (a.id === asset.id ? { ...a, ...measuredSizes } : a))
      }
    : base;

  commitSnapshot(withAssets);
  setImageCropTarget(which);
  requestImagePaintOpen(which.elId, which.paintIndex);
  return true;
}
