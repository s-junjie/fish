import { evalConstantPx, simplifyLengthExpr, splitTopLevelWhitespace } from "../length-expr";
import {
  collectVariables,
  createResolveValues,
  hasVarCall,
  hasVarCallInValue,
  normalizeVarName,
  splitTopComma,
  type ResolvedValues,
  type TokenVarFallback,
  type UnresolvedVar,
  type VarModeContext,
  type Variables
} from "./resolve-values-core";

export {
  collectVariables,
  hasVarCall,
  hasVarCallInValue,
  normalizeVarName,
  splitTopComma,
  type ResolvedValues,
  type TokenVarFallback,
  type UnresolvedVar,
  type VarModeContext,
  type Variables
};

const { resolveValueTokens } = createResolveValues({
  evalConstantPx,
  simplifyLengthExpr,
  splitTopLevelWhitespace
});

export { resolveValueTokens };
