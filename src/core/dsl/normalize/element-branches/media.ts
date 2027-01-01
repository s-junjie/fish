import { asBoolean, isPlainObject } from "../shared";
import { applyNormalizedBorderRadius } from "../stroke";
import type { ElementBranch } from "./shared";

export const normalizeVideo: ElementBranch = ({ el, base, sizing, path, repairs, box }) => {
  const assetId = el.assetId ?? el.asset;
  if (typeof assetId === "string" && assetId.trim()) {
    base.assetId = assetId.trim();
  } else {
    base.assetId = "";
    repairs.push({
      kind: "element",
      path: `${path}/assetId`,
      severity: "info",
      message: 'video element had no "assetId"'
    });
  }

  if (el.autoplay !== undefined) base.autoplay = asBoolean(el.autoplay) ?? false;
  if (el.loop !== undefined) base.loop = asBoolean(el.loop) ?? true;
  if (el.muted !== undefined) base.muted = asBoolean(el.muted) ?? true;
  if (el.controls !== undefined) base.controls = asBoolean(el.controls) ?? true;

  const poster = el.posterAssetId;
  if (typeof poster === "string" && poster.trim()) {
    base.posterAssetId = poster.trim();
  }

  applyNormalizedBorderRadius(el, base, path, repairs, box);
};

export const normalizeCode: ElementBranch = ({ el, base, path, repairs, box }) => {
  const codeId = typeof el.codeId === "string" ? el.codeId.trim() : "";
  base.codeId = codeId;
  if (!codeId) {
    repairs.push({
      kind: "element",
      path: `${path}/codeId`,
      severity: "info",
      message: 'code element had no "codeId"; it renders an empty placeholder'
    });
  }

  if (isPlainObject(el.props)) {
    const props: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(el.props)) {
      if (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) {
        props[k] = v;
      }
    }
    if (Object.keys(props).length > 0) base.props = props;
  }

  applyNormalizedBorderRadius(el, base, path, repairs, box);

  const poster = el.posterAssetId;
  if (typeof poster === "string" && poster.trim()) {
    base.posterAssetId = poster.trim();
  }

  if (el.alwaysLive !== undefined) base.alwaysLive = asBoolean(el.alwaysLive) ?? false;
};
