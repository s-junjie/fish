import {
  collectVariables,
  createResolveValues,
  hasVarCallInValue,
  type Variables
} from "../../../core/dsl/normalize/resolve-values-core";
import { evalConstantPx, simplifyLengthExpr, splitTopLevelWhitespace } from "../../_host";

export { collectVariables, hasVarCallInValue, type Variables };

const { resolveValueTokens } = createResolveValues({
  evalConstantPx,
  simplifyLengthExpr,
  splitTopLevelWhitespace
});

export { resolveValueTokens };
