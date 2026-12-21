import {
  createTokenShorthand,
  createTokenVarResolver,
  TOKEN_SHORTHAND_BINDINGS,
  type ShorthandModes
} from "../../../core/dsl/normalize/token-shorthand-core";
import {
  bindNumberToken,
  CORNER_SLOTS,
  cornerRadiusInput,
  expandFourSides,
  hasBoxSideLonghands,
  numberTokenPropValue,
  PADDING_SLOTS,
  parseBorderShorthand,
  parseBoxShadows,
  parseRadiusString,
  splitTopLevelWhitespace,
  withoutNumberBinding,
  writeNumberValue
} from "../../_host";

export { createTokenVarResolver, TOKEN_SHORTHAND_BINDINGS, type ShorthandModes };

const { applyTokenShorthandsToElement, applyTokenShorthandsToDocument } = createTokenShorthand({
  expandFourSides,
  hasBoxSideLonghands,
  splitTopLevelWhitespace,
  cornerRadiusInput,
  parseBorderShorthand,
  parseRadiusString,
  parseBoxShadows,
  bindNumberToken,
  withoutNumberBinding,
  writeNumberValue,
  numberTokenPropValue,
  CORNER_SLOTS,
  PADDING_SLOTS
});

export { applyTokenShorthandsToElement, applyTokenShorthandsToDocument };
