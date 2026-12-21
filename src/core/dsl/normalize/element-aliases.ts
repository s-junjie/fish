import { isPlainObject, type ElementType, type NormalizationRepair } from "./shared";

export function inferElementType(el: Record<string, unknown>): ElementType | undefined {
  if (el.booleanOp !== undefined) return "boolean";
  if (Array.isArray(el.children)) return "frame";
  if (
    typeof el.content === "string" ||
    typeof el.text === "string" ||
    typeof el.characters === "string" ||
    isPlainObject(el.style) ||
    typeof el.style === "string"
  ) {
    return "text";
  }
  if (
    typeof el.dx === "number" ||
    typeof el.dy === "number" ||
    isPlainObject(el.from) ||
    isPlainObject(el.to)
  ) {
    const hasArrow = el.arrow || el.arrowhead;
    return hasArrow ? "arrow" : "line";
  }
  if (typeof el.d === "string" || typeof el.pathData === "string" || isPlainObject(el.network)) return "path";
  if (el.fills !== undefined || el.backgroundColor !== undefined || el.background !== undefined) return "rect";
  return undefined;
}

export function foldAuthoredElementAliases(
  el: Record<string, unknown>,
  type: ElementType,
  path: string,
  repairs: NormalizationRepair[]
): Record<string, unknown> {
  const isContainerKind = type === "frame" || type === "component" || type === "componentSet";
  let out = el;
  const clone = (): Record<string, unknown> => {
    if (out === el) out = { ...el };
    return out;
  };

  if (out.fill !== undefined) {
    const fillVal = out.fill;
    const draft = clone();
    delete draft.fill;
    if (
      draft.fills === undefined &&
      draft.background === undefined &&
      draft.backgroundColor === undefined &&
      draft["background-color"] === undefined
    ) {
      if (Array.isArray(fillVal)) draft.fills = fillVal;
      else if (typeof fillVal === "string") draft.background = fillVal;
      else draft.fills = [fillVal];
      repairs.push({
        kind: "paint",
        path: `${path}/fill`,
        severity: "info",
        message: `"fill" folded into ${Array.isArray(fillVal) || typeof fillVal !== "string" ? "fills" : "background"}`
      });
    }
  }

  if (isContainerKind && out.align !== undefined) {
    const alignVal = out.align;
    const draft = clone();
    delete draft.align;
    if (draft["align-items"] === undefined && draft.alignItems === undefined) {
      draft["align-items"] = alignVal;
      repairs.push({
        kind: "layout",
        path: `${path}/align`,
        severity: "info",
        message: `"align" folded into "align-items"`
      });
    }
  }

  const containerFontKey = isContainerKind
    ? (typeof out["font-family"] === "string"
        ? "font-family"
        : typeof out.fontFamily === "string"
          ? "fontFamily"
          : undefined)
    : undefined;
  if (containerFontKey) {
    const defaultFont = (out[containerFontKey] as string).trim();
    const draft = clone();
    delete draft["font-family"];
    delete draft.fontFamily;
    if (defaultFont && Array.isArray(draft.children)) {
      const propagate = (nodes: unknown[]): unknown[] =>
        nodes.map((node) => {
          if (!isPlainObject(node)) return node;
          const nodeType = typeof node.type === "string" ? node.type.toLowerCase() : inferElementType(node);
          const ownFont = node["font-family"] ?? node.fontFamily;
          const styleFont = isPlainObject(node.style)
            ? (node.style["font-family"] ?? node.style.fontFamily)
            : undefined;
          if (nodeType === "text" && ownFont === undefined && styleFont === undefined) {
            return { ...node, "font-family": defaultFont };
          }
          if (Array.isArray(node.children) && ownFont === undefined) {
            return { ...node, children: propagate(node.children) };
          }
          return node;
        });
      draft.children = propagate(draft.children);
    }
    repairs.push({
      kind: "dropped-property",
      path: `${path}/${containerFontKey}`,
      severity: "info",
      message: defaultFont
        ? `"${containerFontKey}" on ${type} propagated as default to descendant text nodes`
        : `"${containerFontKey}" ignored on ${type}`
    });
  }

  return out;
}
