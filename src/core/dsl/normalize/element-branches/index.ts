import type { ElementType } from "../../types";
import { normalizeText } from "./text";
import { normalizeRect } from "./rect";
import { normalizeVideo, normalizeHtml } from "./media";
import { normalizeEllipse } from "./ellipse";
import { normalizePolygon, normalizeStar } from "./regular";
import { normalizePath } from "./path";
import { normalizeLine, normalizeArrow } from "./line";
import { normalizeContainer } from "./container";
import { normalizeBoolean } from "./boolean";
import { normalizeInstance } from "./instance";
import type { ElementBranch } from "./shared";

export const ELEMENT_BRANCHES: Record<ElementType, ElementBranch> = {
  "frame": normalizeContainer,
  "component": normalizeContainer,
  "componentSet": normalizeContainer,
  "boolean": normalizeBoolean,
  "instance": normalizeInstance,
  "text": normalizeText,
  "rect": normalizeRect,
  "ellipse": normalizeEllipse,
  "polygon": normalizePolygon,
  "star": normalizeStar,
  "path": normalizePath,
  "line": normalizeLine,
  "arrow": normalizeArrow,
  "video": normalizeVideo,
  "html": normalizeHtml
};

export type { ElementBranch, ElementBranchContext } from "./shared";
