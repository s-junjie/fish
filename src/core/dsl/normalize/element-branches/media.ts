import { asBoolean } from "../shared";
import { applyNormalizedBorderRadius } from "../stroke";
import { isFrameableUrl } from "../../html-source";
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

export const normalizeHtml: ElementBranch = ({ el, base, sizing, path, repairs, box }) => {

  const rawSrc = typeof el.src === "string" ? el.src.trim() : "";
  const src = isFrameableUrl(rawSrc) ? rawSrc : "";
  const srcdoc = typeof el.srcdoc === "string" ? el.srcdoc : "";
  if (src) base.src = src;
  if (srcdoc) base.srcdoc = srcdoc;
  if (rawSrc && !src) {
    repairs.push({
      kind: "element",
      path: `${path}/src`,
      message: `html element src ${JSON.stringify(rawSrc.slice(0, 80))} is not an http(s) URL and was dropped; only a page the browser can fetch may be framed`
    });
  }

  if (!src && !srcdoc) {
    repairs.push({
      kind: "element",
      path: `${path}/src`,
      severity: "info",
      message: 'html element had neither "src" nor "srcdoc"; it renders an empty frame'
    });
  }

  applyNormalizedBorderRadius(el, base, path, repairs, box);

  const poster = el.posterAssetId;
  if (typeof poster === "string" && poster.trim()) {
    base.posterAssetId = poster.trim();
  }

  const cachedTitle = el.cachedTitle;
  if (typeof cachedTitle === "string" && cachedTitle.trim()) {
    base.cachedTitle = cachedTitle.trim();
  }

  const cachedFavicon = el.cachedFavicon;
  if (typeof cachedFavicon === "string" && cachedFavicon.trim()) {
    base.cachedFavicon = cachedFavicon.trim();
  }

  if (el.alwaysLive !== undefined) base.alwaysLive = asBoolean(el.alwaysLive) ?? false;
};
