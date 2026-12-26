import { relayoutDocumentTree, resolveContentInsets } from "./compile";
import { getActivePage } from "./dsl/document-ops";
import { instanceSizeResolver } from "./interactions/instance-size";
import { DEFAULT_FLEX_DIRECTION, layoutOf, type FlatAutoLayout } from "./dsl/layout-flat";
import { elementRotatedAABB } from "./geometry/element-bounds";
import type { AutoLayout, DesignDocument, DesignElement, LayoutGuide } from "./dsl/types";
import { guideGeometry } from "./layout/layout-guides";
import { clipsContent, scrollsAxis, type OverflowFields } from "./dsl/overflow";
import { findMasterComponent } from "./interactions/component-inventory";
import { resolveInstanceContent } from "./interactions/instance-resolve";
import { textMeasurementMode } from "./geometry/text-measure";
import type { InstanceElement } from "./dsl/types";

export interface GeometryFinding {
  level: "info" | "warning";
  kind: "overflow" | "clipped" | "zero-size" | "unused-space" | "guide-degenerate";
  message: string;
  elementId?: string;
  hint?: string;
  estimated?: boolean;
}

type Any = Record<string, unknown>;

const EPS = 0.5;

const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

const fields = (el: DesignElement): Any => el as unknown as Any;

const isLayoutContainer = (el: DesignElement): boolean => {
  const mode = layoutOf(el as FlatAutoLayout)?.mode;
  return mode === "flex" || mode === "grid";
};

const inFlow = (child: DesignElement): boolean =>
  fields(child).position !== "absolute" && fields(child).visible !== false;

const scrollOf = (el: OverflowFields | null | undefined): { x: boolean; y: boolean } => ({
  x: scrollsAxis(el, "x"),
  y: scrollsAxis(el, "y")
});

const UNUSED_MIN_PX = 32;
const UNUSED_RATIO = 0.25;

const stacksDownwards = (layout: AutoLayout): boolean => {
  if (layout.mode === "flex") return (layout.direction ?? DEFAULT_FLEX_DIRECTION) === "column";
  const columns = layout.columnSizes?.length ?? layout.columns;
  return columns === 1;
};

const leavesRoomAtTheEnd = (el: DesignElement, layout: AutoLayout): boolean => {
  const height = (el as unknown as { sizing?: { height?: string } }).sizing?.height;
  if (height === "fit-content" || height === "max-content") return false;
  const justify = layout.mode === "flex" ? layout.justify : undefined;
  return justify === undefined || justify === "start";
};

const DECORATIVE_CLIP_TYPES = new Set(["ellipse", "star", "polygon", "path", "line", "arrow"]);

const hasBleedOrDecorMeta = (el: DesignElement): boolean => {
  const c = fields(el);
  if (c.metadata && typeof c.metadata === "object") {
    const meta = c.metadata as Record<string, unknown>;
    if (meta.bleed === true || meta.decorative === true) return true;
  }
  return false;
};

const isBleedDecor = (child: DesignElement): boolean => {
  if (hasBleedOrDecorMeta(child)) return true;
  const c = fields(child);
  const blend = c.blendMode ?? (c.style as Record<string, unknown> | undefined)?.mixBlendMode;
  if (blend === "screen" || blend === "plus-lighter" || blend === "lighten" || blend === "color-dodge") return true;
  const fills = Array.isArray(c.fills) ? c.fills : [];
  if (fills.some((f: any) => {
    if (!f || f.enabled === false) return false;
    if (f.type === "radial-gradient") return true;
    const b = f.blendMode;
    return b === "screen" || b === "plus-lighter" || b === "lighten" || b === "color-dodge";
  })) return true;
  const effects = Array.isArray(c.effects) ? c.effects : [];
  if (effects.some((e: any) => e?.type === "layer-blur" && e?.enabled !== false)) return true;
  return false;
};

const hasVisibleSurface = (el: DesignElement): boolean => {
  const any = fields(el);
  const fills = Array.isArray(any.fills) ? any.fills : [];
  const effects = Array.isArray(any.effects) ? any.effects : [];
  return (
    fills.length > 0 || any.strokes !== undefined || effects.length > 0 || clipsContent(any as OverflowFields)
  );
};

export function geometryReport(doc: DesignDocument): GeometryFinding[] {
  const laidOut = relayoutDocumentTree(getActivePage(doc).children ?? [], instanceSizeResolver(doc));
  const out: GeometryFinding[] = [];
  const estimatedTextWidths = textMeasurementMode() === "estimate";

  const subtreeHasText = (el: DesignElement): boolean => {
    const any = fields(el);
    if (typeof any.content === "string" && any.content.trim() !== "") return true;
    const kids = (any.children as DesignElement[] | undefined) ?? [];
    return kids.some(subtreeHasText);
  };

  const expandInstance = (el: DesignElement): DesignElement[] => {
    if (el.type !== "instance") return [];
    const instance = el as InstanceElement;
    const master = instance.componentId ? findMasterComponent(doc, instance.componentId) : null;
    if (!master) return [];
    const resolved = resolveInstanceContent(instance, master);
    if (resolved.children.length === 0) return [];
    const any = fields(el);
    const synthetic = {
      ...master,
      id: instance.id,
      type: "frame",
      ...(instance.name ? { name: instance.name } : {}),
      x: num(any.x),
      y: num(any.y),
      width: resolved.width,
      height: resolved.height,
      sizing: instance.sizing ?? master.sizing,
      __checkSynthetic: true,
      ...(any.overflow !== undefined ? { overflow: any.overflow } : {}),
      ...(any["overflow-x"] !== undefined ? { "overflow-x": any["overflow-x"] } : {}),
      ...(any["overflow-y"] !== undefined ? { "overflow-y": any["overflow-y"] } : {}),
      children: resolved.children
    } as unknown as DesignElement;
    return [synthetic];
  };

  const walk = (els: DesignElement[]) => {
    for (const el of els) {
      if (el.type === "instance") {
        const expanded = expandInstance(el);
        if (expanded.length > 0) {
          walk(expanded);
          continue;
        }
      }
      const any = fields(el);
      const children = (any.children as DesignElement[] | undefined) ?? [];
      if (children.length === 0) continue;

      const w = num(any.width);
      const h = num(any.height);

      if (isLayoutContainer(el)) {
        const layout = layoutOf(any as FlatAutoLayout);
        const [pt, pr, pb, pl] = resolveContentInsets(el, layout?.padding as AutoLayout["padding"]);
        const left = pl;
        const right = w - pr;
        const top = pt;
        const bottom = h - pb;
        const hasRoom = right - left > EPS && bottom - top > EPS;
        if (hasRoom && layout && stacksDownwards(layout) && leavesRoomAtTheEnd(el, layout)) {
          const ends = children
            .filter(inFlow)
            .map((child) => num(fields(child).y) + num(fields(child).height));
          if (ends.length > 0) {
            const unused = bottom - Math.max(...ends);
            const innerHeight = bottom - top;
            if (unused > UNUSED_MIN_PX && unused / innerHeight > UNUSED_RATIO) {
              out.push({
                level: "info",
                kind: "unused-space",
                elementId: String(any.id ?? ""),
                message:
                  `has ${Math.round(unused)}px unused below its content (${ends.length} in-flow child(ren) end at ` +
                  `${Math.round(Math.max(...ends))}px in a ${Math.round(h)}px box) — the box is taller than what it holds. ` +
                  `If it should hug, say sizing.height "fit-content"; if the gap is meant to be distributed, say "justify-content": "space-between" (or "center").`
              });
            }
          }
        }
        for (const child of children) {
          if (!hasRoom) break;
          if (!inFlow(child)) continue;
          const c = fields(child);
          const cx = num(c.x);
          const cy = num(c.y);
          const cw = num(c.width);
          const ch = num(c.height);
          const overRight = cx + cw - right;
          const overBottom = cy + ch - bottom;
          const overLeft = left - cx;
          const overTop = top - cy;
          const scroll = scrollOf(any as OverflowFields);
          const active = (
            [
              [overRight, "right", scroll.x],
              [overBottom, "bottom", scroll.y],
              [overLeft, "left", scroll.x],
              [overTop, "top", scroll.y]
            ] as Array<[number, string, boolean]>
          ).filter(([over, , scrolled]) => !scrolled && over > EPS);
          if (active.length > 0) {
            const worst = Math.max(...active.map(([over]) => over));
            const axis = (active.find(([over]) => over === worst) as [number, string, boolean])[1];
            out.push({
              level: "info",
              kind: "overflow",
              elementId: String(c.id ?? ""),
              message: `${Math.round(cw)}×${Math.round(ch)} overflows "${String(any.name ?? any.id)}" content box ${Math.round(right - left)}×${Math.round(bottom - top)} by ${Math.round(worst)}px on the ${axis}; the layout engine gave it no room, so check sizing (a text told "max-content" is the usual cause). Deliberate? Give it position "absolute" or move it out of the stack.`,
              hint: `sizing.${axis === "left" || axis === "right" ? "width" : "height"}: "fill" on the child, or position: "absolute" if it should overlay`,
              ...(estimatedTextWidths && subtreeHasText(child) ? { estimated: true } : {})
            });
          }
        }
      } else if (el.type !== "boolean" && (w > EPS || h > EPS) && !clipsContent(any as OverflowFields)) {
        for (const child of children) {
          const c = fields(child);
          if (c.visible === false || isBleedDecor(child)) continue;
          const box = elementRotatedAABB(child);
          if (box.width <= EPS && box.height <= EPS) continue;
          const edges: Array<[number, string]> = [
            [box.x + box.width - w, "right"],
            [box.y + box.height - h, "bottom"],
            [-box.x, "left"],
            [-box.y, "top"]
          ];
          const worst = edges.reduce((a, b) => (b[0] > a[0] ? b : a));
          if (worst[0] > EPS) {
            const textHint =
              c.type === "text" && (worst[1] === "right" || worst[1] === "left")
                ? '; set explicit width, sizing.width "max-content", or use auto-layout'
                : "";
            out.push({
              level: "info",
              kind: "overflow",
              elementId: String(c.id ?? ""),
              message: `${Math.round(box.width)}×${Math.round(box.height)} extends ${Math.round(worst[0])}px past the ${worst[1]} edge of its free-frame parent "${String(any.name ?? any.id)}" (${Math.round(w)}×${Math.round(h)})${textHint}`,
              hint: c.type === "text"
                ? `set width / sizing.width on "${String(c.name ?? c.id)}" or let the parent hug with display: "flex"`
                : `reposition or resize "${String(c.name ?? c.id)}", or widen/heighten "${String(any.name ?? any.id)}"`,
              ...(estimatedTextWidths && subtreeHasText(child) ? { estimated: true } : {})
            });
          }
        }
      }
      if (clipsContent(any as OverflowFields) && !hasBleedOrDecorMeta(el)) {
        const scroll = scrollOf(any as OverflowFields);
        for (const child of children) {
          if (fields(child).visible === false || isBleedDecor(child)) continue;
          const hasText = subtreeHasText(child);
          if (!hasText && (DECORATIVE_CLIP_TYPES.has(child.type) || fields(child).position === "absolute")) {
            continue;
          }
          const box = elementRotatedAABB(child);
          const cut = Math.max(
            scroll.x ? 0 : box.x + box.width - w,
            scroll.y ? 0 : box.y + box.height - h,
            scroll.x ? 0 : -box.x,
            scroll.y ? 0 : -box.y
          );
          if (cut > EPS) {
            out.push({
              level: "info",
              kind: "clipped",
              elementId: String(fields(child).id ?? ""),
              message: `is cut by ${Math.round(cut)}px at the edge of "${String(any.name ?? any.id)}" (overflow: hidden). Expected? Set "overflow": "visible" to let it hang out.`,
              ...(estimatedTextWidths && subtreeHasText(child) ? { estimated: true } : {})
            });
          }
        }
      }

      if ((w <= EPS || h <= EPS) && hasVisibleSurface(el) && any.__checkSynthetic !== true) {
        const how = isLayoutContainer(el)
          ? "the hug found nothing to hug — give the children real sizes"
          : "set an explicit width and height, or give it Auto-Layout so \"fit-content\" has a layout pass to be computed by";
        out.push({
          level: "warning",
          kind: "zero-size",
          elementId: String(any.id ?? ""),
          message: `has ${children.length} child(ren) and paint, but its box is ${Math.round(w)}×${Math.round(h)} — the fill, radius and effects have nothing to paint on. Fix it: ${how}.`,
          hint: isLayoutContainer(el)
            ? `give the children explicit sizes, or sizing.minHeight on "${String(any.name ?? any.id)}"`
            : `"width" and "height" in px, or display: "flex" | "grid" so "fit-content" has a pass to be computed by`
        });
      }

      walk(children);
    }
  };

  walk(laidOut);

  const checkGuides = (els: DesignElement[]) => {
    for (const el of els) {
      const any = fields(el);
      const width = num(any.width);
      const height = num(any.height);
      const guides = (any.layoutGuides as LayoutGuide[] | undefined) ?? [];
      if (guides.length > 0 && width > EPS && height > EPS) {
        guides.forEach((guide, index) => {
          if (guide.visible === false) return;
          if (guideGeometry(guide, { width, height }).kind !== "none") return;
          const why =
            guide.kind === "grid"
              ? `a grid cell of ${guide.size ?? 0}px`
              : `${String(guide.count ?? 0)} ${guide.kind} in ${Math.round(width)}×${Math.round(height)} with margin ${guide.margin ?? 0} and gutter ${guide.gutter ?? 0}`;
          out.push({
            level: "warning",
            kind: "guide-degenerate",
            elementId: String(any.id ?? ""),
            message: `layout guide ${index + 1} (${guide.kind}) draws nothing: ${why} leaves no room. Give the guide a smaller margin / gutter, or a smaller cell.`,
            hint: guide.kind === "grid" ? `layoutGuides[${index}].size: a smaller step` : `layoutGuides[${index}].count / margin / gutter: fewer bands or less inset`
          });
        });
      }
      checkGuides((any.children as DesignElement[] | undefined) ?? []);
    }
  };
  checkGuides(laidOut);

  return out;
}
