import { paintFromBackgroundImage, backgroundLayers, parseFilterValue } from "../../import/css-values";
import { shadowToEffect, normalizeBoxShadow, takeTextShadow } from "./effects-authored";

export interface AuthoredNormalizeHooks {
  paintFromBackgroundImage: typeof paintFromBackgroundImage;
  backgroundLayers: typeof backgroundLayers;
  parseFilterValue: typeof parseFilterValue;
  shadowToEffect: typeof shadowToEffect;
  normalizeBoxShadow: typeof normalizeBoxShadow;
  takeTextShadow: typeof takeTextShadow;
}

export const AUTHORED_NORMALIZE_HOOKS: AuthoredNormalizeHooks = {
  paintFromBackgroundImage,
  backgroundLayers,
  parseFilterValue,
  shadowToEffect,
  normalizeBoxShadow,
  takeTextShadow
};
