import { expandFourSides, hasBoxSideLonghands } from "./auto-layout";
import { splitTopLevelWhitespace } from "../length-expr";
import { cornerRadiusInput, parseBorderShorthand, parseRadiusString } from "./stroke";
import { parseBoxShadows } from "./css-values";
import {
  bindNumberToken,
  CORNER_SLOTS,
  numberTokenPropValue,
  PADDING_SLOTS,
  withoutNumberBinding,
  writeNumberValue
} from "../token-bindings";
import {
  buildTokenRefTable,
  createTokenShorthand,
  createTokenVarResolver,
  lookupToken,
  parseTokenRef,
  resolveTokenRef,
  TOKEN_SHORTHAND_BINDINGS,
  TOKEN_SHORTHAND_KEYS,
  type ShorthandModes,
  type TokenRefTable
} from "./token-shorthand-core";

export {
  buildTokenRefTable,
  createTokenVarResolver,
  lookupToken,
  parseTokenRef,
  resolveTokenRef,
  TOKEN_SHORTHAND_BINDINGS,
  TOKEN_SHORTHAND_KEYS,
  type ShorthandModes,
  type TokenRefTable
};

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
