import type { Paint, Stroke, TextStyleDeclaration } from "../../core/dsl/types";
import { DEFAULT_ELEMENT_COLOR } from "../../core/dsl/defaults";
import { DEFAULT_FONT_FAMILY } from "../../core/font-stack";

export const NEW_SOLID: Paint = { type: "solid", color: DEFAULT_ELEMENT_COLOR };

export const DEFAULT_TEXT_STYLE: TextStyleDeclaration = {
  fontFamily: DEFAULT_FONT_FAMILY,
  fontSize: 16,
  fontWeight: 400
};

export const DEFAULT_STROKE_ROW: Stroke = {
  color: DEFAULT_ELEMENT_COLOR,
  width: 1,
  align: "inside",
  enabled: true
};