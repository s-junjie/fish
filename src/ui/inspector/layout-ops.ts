import type { AutoLayout, DesignElement, FrameElement } from "../../core/dsl/types";
import { applyAutoLayout } from "../../core/compile";
import { layoutOf, toCssLine, withLayout } from "../../core/dsl/layout-flat";
import type { PadMode, PadTuple } from "./pad-fields";

export function padTupleOf(padding: AutoLayout["padding"]): PadTuple {
  if (Array.isArray(padding)) return [padding[0] ?? 0, padding[1] ?? 0, padding[2] ?? 0, padding[3] ?? 0];
  const v = typeof padding === "number" ? padding : 0;
  return [v, v, v, v];
}

export function effectivePadMode(pad: PadTuple, pending: PadMode | null): PadMode {
  return (
    pending ??
    (pad[0] === pad[1] && pad[1] === pad[2] && pad[2] === pad[3]
      ? "1"
      : pad[0] === pad[2] && pad[1] === pad[3]
        ? "2"
        : "4")
  );
}

export function marginTupleOf(margin: DesignElement["margin"]): PadTuple {
  if (Array.isArray(margin)) return [margin[0] ?? 0, margin[1] ?? 0, margin[2] ?? 0, margin[3] ?? 0];
  const v = typeof margin === "number" ? margin : 0;
  return [v, v, v, v];
}

export function effectiveMarginMode(margin: PadTuple, pending: PadMode | null): PadMode {
  return (
    pending ??
    (margin[0] === margin[1] && margin[1] === margin[2] && margin[2] === margin[3]
      ? "1"
      : margin[0] === margin[2] && margin[1] === margin[3]
        ? "2"
        : "4")
  );
}

export function patchFrameLayout(
  el: DesignElement,
  patch: Partial<AutoLayout>,
  tokenBindingsPatch?: Record<string, string | undefined>
): DesignElement {
  let frame = el as FrameElement;
  if (tokenBindingsPatch) {
    const nextBindings = { ...(frame.tokenBindings || {}) };
    for (const [k, v] of Object.entries(tokenBindingsPatch)) {
      if (v === undefined) delete nextBindings[k];
      else nextBindings[k] = v;
    }
    frame = {
      ...frame,
      tokenBindings: Object.keys(nextBindings).length > 0 ? nextBindings : undefined
    };
  }
  const nextLayout = { ...(layoutOf(frame) || {}), ...patch } as AutoLayout;
  let nextSizing = frame.sizing ? { ...frame.sizing } : undefined;

  if (patch.wrap === "wrap") {
    const isCol = nextLayout.direction === "column";
    const mainAxis = isCol ? "height" : "width";
    const crossAxis = isCol ? "width" : "height";

    nextSizing = nextSizing ? { ...nextSizing } : {};
    if (nextSizing[mainAxis] === "fit-content" || nextSizing[mainAxis] === "max-content") {
      delete nextSizing[mainAxis];
    }
    nextSizing[crossAxis] = "fit-content";
  }

  const updated = withLayout({
    ...frame,
    ...(nextSizing ? { sizing: nextSizing } : {})
  } as FrameElement, nextLayout);
  return applyAutoLayout(updated);
}

export function setFramePaddingMode(el: DesignElement, next: PadMode, pad: PadTuple): DesignElement {
  const [t0, r0, b0, l0] = pad;
  const nextPad: PadTuple =
    next === "1" ? [t0, t0, t0, t0] : next === "2" ? [t0, r0, t0, r0] : [t0, r0, b0, l0];
  if (nextPad.every((v, i) => v === [t0, r0, b0, l0][i])) return el;
  return applyAutoLayout(withLayout(el as FrameElement, { ...layoutOf(el)!, padding: nextPad }));
}

export function withAlignSelf(el: DesignElement, value: string): DesignElement {
  if (value === "auto") {
    const { "align-self": _dropped, ...rest } = el;
    return rest as DesignElement;
  }
  return { ...el, "align-self": toCssLine(value as NonNullable<AutoLayout["align"]>) as NonNullable<DesignElement["align-self"]> };
}

export function withFlexGrow(el: DesignElement, value: number): DesignElement {
  if (!(value > 1)) {
    const { "flex-grow": _dropped, ...rest } = el;
    return rest as DesignElement;
  }
  return { ...el, "flex-grow": value };
}

export function withMargin(el: DesignElement, next: PadTuple): DesignElement {
  if (next.every((v) => v === 0)) {
    const { margin: _dropped, ...rest } = el;
    return rest as DesignElement;
  }
  return { ...el, margin: next };
}

export function withCell(el: DesignElement, cell: DesignElement["grid-area"] | null): DesignElement {
  if (!cell) {
    const { "grid-area": _dropped, ...rest } = el;
    return rest as DesignElement;
  }
  return { ...el, "grid-area": cell };
}

export function cellWith(el: DesignElement, patch: Partial<NonNullable<DesignElement["grid-area"]>>): DesignElement {
  const next: NonNullable<DesignElement["grid-area"]> = { ...(el["grid-area"] ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete (next as Record<string, unknown>)[key];
    else (next as Record<string, unknown>)[key] = value;
  }
  return withCell(el, Object.keys(next).length > 0 ? next : null);
}
