import { createId } from "../../_host";
import type {
  AutoLayout,
  DesignElement,
  FrameElement,
  LineHeight,
  Paint,
  TextSpan,
  TextStyle
} from "../../../core/dsl/types";
import type { AssetStore } from "./html-assets";
import type { MissingAsset, MissingPaint } from "./html-types";
import { px, isFullyTransparent, parseCssColor, sidewaysTextBox, unrotateBox } from "./css-values";
import { shouldSkipTag } from "./html-dom";
import { claimAuthoredId, minterFor } from "./html-ids";
import { isPseudoClone, pseudoOf } from "./html-pseudo";
import {
  clip,
  embedElement,
  frameElement,
  hasPaint,
  imageElement,
  linkOf,
  nameOf,
  r2,
  rectElement,
  ruleElement,
  spacingBindingsOf,
  svgElement,
  textName
} from "./html-elements";
import {
  borderWidthsOf,
  textStyleOf,
  visualStyleOf,
  type AssetResolver,
  type BorderWidths,
  type UnmappedSink,
  type VisualStyle
} from "./html-style";
import type { HtmlTokens, TokenLookup } from "./html-tokens";
import { childSizingFor, layoutFor, marginOf } from "./html-layout";
import { layoutOf, toCssLine } from "../../_host";
import {
  collectRuns,
  collectRunsFromNodes,
  inlineMergeable,
  rangeRect,
  textElement,
  textInkRect,
  verticalTextRotation,
  type Runs
} from "./html-text";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WalkState {
  body: HTMLElement;
  origin: { x: number; y: number };
  unmapped: Array<{ path: string; property: string; value: string }>;
  sources: Array<{ id: string; path: string }>;
  measured: Map<string, Rect>;
  normalLineHeight: (cs: CSSStyleDeclaration) => number | undefined;
  authored: (el: Element, property: string) => string | undefined;
  tokens?: HtmlTokens;
  assets: AssetStore;
  missing: MissingAsset[];
  backgroundMisses: Array<{ path: string; url: string; paint: MissingPaint }>;
  takenIds: Set<string>;
  signal?: AbortSignal;
}

interface ParentContext {
  abs: { x: number; y: number };
  content: { width: number; height: number };
}

interface RotationFrame {
  cx: number;
  cy: number;
  rad: number;
}

const CSS_LINE_HEIGHT_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|%|em)?$/;

function cssLineHeightToDsl(raw: string): LineHeight | "normal" | undefined {
  const token = raw.trim().toLowerCase();
  if (token === "normal") return "normal";
  const match = CSS_LINE_HEIGHT_RE.exec(token);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  if (match[2] === "px") return `${r2(value)}px` as LineHeight;
  if (match[2] === "%") return r2(value / 100);
  return r2(value);
}

function htmlLineHeight(el: Element, cs: CSSStyleDeclaration, state: WalkState): LineHeight | undefined {
  const authored = state.authored(el, "line-height");
  if (authored !== undefined) {
    const parsed = cssLineHeightToDsl(authored);
    if (parsed === "normal") return probeNormalLineHeight(cs, state);
    if (parsed !== undefined) return parsed;
  }
  const computed = cs.lineHeight;
  if (computed === "" || computed === "normal") return probeNormalLineHeight(cs, state);
  const px = Number.parseFloat(computed);
  return Number.isFinite(px) && px > 0 ? (`${r2(px)}px` as LineHeight) : undefined;
}

function probeNormalLineHeight(cs: CSSStyleDeclaration, state: WalkState): LineHeight | undefined {
  const px = state.normalLineHeight(cs);
  return px !== undefined && px > 0 ? (`${r2(px)}px` as LineHeight) : undefined;
}

const PLAIN_STYLE: VisualStyle = { border: { top: 0, right: 0, bottom: 0, left: 0, uniform: true, color: null } };

export function walkDocument(
  state: WalkState,
  rootName: string,
  documentElement?: HTMLElement | null
): DesignElement | null {
  const bodyRect = measuredRect(state.body, state);
  const root = mapElement(
    state.body,
    { abs: { x: bodyRect.x, y: bodyRect.y }, content: contentSize(bodyRect, getComputedStyle(state.body)) },
    [],
    state,
    rootName
  );
  rootHtmlBackgroundInto(root, documentElement, state);
  if (root && root.type === "frame" && !layoutOf(root) && root.children.length > 0) {
    const bottom = root.children.reduce((max, child) => Math.max(max, child.y + child.height), 0);
    if (bottom > root.height) {
      root.height = r2(bottom);
      state.measured.set(root.id, { x: 0, y: 0, width: root.width, height: root.height });
    }
  }
  return root;
}

function rootHtmlBackgroundInto(
  root: DesignElement | null,
  documentElement: HTMLElement | null | undefined,
  state: WalkState
): void {
  if (!root || root.type !== "frame" || !documentElement || documentElement === state.body) return;
  if (root.fills && root.fills.length > 0) return;
  const html = getComputedStyle(documentElement);
  const colour = parseCssColor(html.backgroundColor);
  if (!colour) return;
  root.fills = [
    {
      type: "solid",
      color: colour.color,
      ...(colour.opacity !== undefined ? { opacity: colour.opacity } : {})
    } as Paint
  ];
}


function measuredRect(el: Element, state: WalkState): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.left - state.origin.x, y: r.top - state.origin.y, width: r.width, height: r.height };
}

function insetOf(cs: CSSStyleDeclaration): { x: number; y: number; right: number; bottom: number } {
  const border = borderWidthsOf(cs);
  return {
    x: border.left + (px(cs.paddingLeft) ?? 0),
    y: border.top + (px(cs.paddingTop) ?? 0),
    right: border.right + (px(cs.paddingRight) ?? 0),
    bottom: border.bottom + (px(cs.paddingBottom) ?? 0)
  };
}

function contentSize(rect: Rect, cs: CSSStyleDeclaration): { width: number; height: number } {
  const inset = insetOf(cs);
  return {
    width: Math.max(0, rect.width - inset.x - inset.right),
    height: Math.max(0, rect.height - inset.y - inset.bottom)
  };
}

function borderBoxSizeOf(el: Element, cs: CSSStyleDeclaration): { width: number; height: number } | null {
  if (el.tagName.toLowerCase() === "svg" || cs.display === "inline") return null;
  const rawW = px(cs.width);
  const rawH = px(cs.height);
  if (rawW === undefined || rawH === undefined) return null;
  if (cs.boxSizing === "border-box") return { width: rawW, height: rawH };
  const inset = insetOf(cs);
  return {
    width: rawW + inset.x + inset.right,
    height: rawH + inset.y + inset.bottom
  };
}

function unrotatePoint(
  x: number,
  y: number,
  frames: RotationFrame[]
): { cx: number; cy: number; totalDeg: number } {
  let cx = x;
  let cy = y;
  let total = 0;
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    const dx = cx - f.cx;
    const dy = cy - f.cy;
    cx = f.cx + dx * Math.cos(-f.rad) - dy * Math.sin(-f.rad);
    cy = f.cy + dx * Math.sin(-f.rad) + dy * Math.cos(-f.rad);
    total -= f.rad;
  }
  return { cx, cy, totalDeg: (total * 180) / Math.PI };
}

function rectWithSize(cx: number, cy: number, width: number, height: number): Rect {
  return {
    x: cx - width / 2,
    y: cy - height / 2,
    width,
    height
  };
}

export function unrotate(
  rect: Rect,
  frames: RotationFrame[],
  intrinsicSize?: { width: number; height: number } | null
): Rect {
  if (frames.length === 0) return rect;
  const { cx, cy, totalDeg } = unrotatePoint(rect.x + rect.width / 2, rect.y + rect.height / 2, frames);
  const box = intrinsicSize ?? unrotateBox(rect, totalDeg);
  return rectWithSize(cx, cy, box.width, box.height);
}

export function domPath(el: Element, body: Element): string {
  const pseudo = pseudoOf(el);
  const parent: Element | null = el.parentElement;
  if (pseudo && parent) return `${domPath(parent, body)}~${pseudo}`;

  const parts: number[] = [];
  let cur: Element | null = el;
  while (cur && cur !== body) {
    const owner: Element | null = cur.parentElement;
    if (!owner) break;
    let index = 0;
    for (const sibling of Array.from(owner.children)) {
      if (sibling === cur) break;
      if (!isPseudoClone(sibling)) index += 1;
    }
    parts.unshift(index);
    cur = owner;
  }
  return `body/${parts.join("/")}`;
}


function mapElement(
  el: Element,
  parent: ParentContext,
  frames: RotationFrame[],
  state: WalkState,
  rootName: string | null,
  inLayout = false
): DesignElement | null {
  if (state.signal?.aborted) throw new DOMException("Import aborted", "AbortError");
  const cs = getComputedStyle(el);
  if (cs.display === "none") return null;

  const rawMeasured = measuredRect(el, state);
  const intrinsicSize = borderBoxSizeOf(el, cs);
  const measured = unrotate(rawMeasured, frames, intrinsicSize);
  const path = domPath(el, state.body);
  const sink = sinkFor(state, path);
  const authored = claimAuthoredId(el.getAttribute("id"), state.takenIds);
  if (authored && "conflict" in authored) {
    sink("id", `"${authored.conflict}" is already used in this document, so this element was given a minted id`);
  } else if (authored?.renamedFrom) {
    sink("id", `${authored.renamedFrom} → ${authored.id}`);
  }
  const mint = minterFor(authored && "id" in authored ? authored.id : null);

  const resolveAsset: AssetResolver = (url, hint) => {
    const assetId = state.assets.idFor(url, { ...hint, name: nameOf(el) });
    const pageUrl = state.assets.normalize(url);
    return assetId ? { assetId, url: pageUrl } : { reason: state.assets.reason(url), url: pageUrl };
  };
  let missedBackground = false;
  const tokens = state.tokens?.lookup((property) => state.authored(el, property));
  const style = visualStyleOf(cs, measured, sink, resolveAsset, (url, paint) => {
    missedBackground = true;
    state.backgroundMisses.push({ path, url, paint });
  }, tokens);

  const sheared = style.rotation !== undefined || style.skewX !== undefined || style.skewY !== undefined;
  const rect = sheared
    ? intrinsicSize
      ? rectWithSize(measured.x + measured.width / 2, measured.y + measured.height / 2, intrinsicSize.width, intrinsicSize.height)
      : unrotateBox(measured, style.rotation ?? 0, style.skewX ?? 0, style.skewY ?? 0)
    : measured;

  const childFrames =
    style.rotation !== undefined
      ? [...frames, { cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2, rad: (style.rotation * Math.PI) / 180 }]
      : frames;

  const parentAbs = rootName ? { x: 0, y: 0 } : parent.abs;
  const box: Rect = rootName
    ? { x: 0, y: 0, width: r2(rect.width), height: r2(rect.height) }
    : {
        x: r2(rect.x - parentAbs.x),
        y: r2(rect.y - parentAbs.y),
        width: r2(rect.width),
        height: r2(rect.height)
      };

  const record = (built: DesignElement | null, extra: DesignElement[] = []): DesignElement | null => {
    if (!built) return null;
    let target = built;
    let trackedExtra = extra;
    if (style.maskPaint) {
      const innerId = createId(built.type === "frame" ? "frame" : built.type === "text" ? "text" : "rect");
      const inner = { ...built, id: innerId, x: 0, y: 0 } as Record<string, unknown>;
      const wrapper: Record<string, unknown> = {
        id: built.id,
        type: "frame",
        name: built.name,
        x: built.x,
        y: built.y,
        width: built.width,
        height: built.height
      };
      for (const key of ["effects", "adjust", "opacity", "blendMode", "rotation", "skewX", "skewY", "visible", "link"] as const) {
        if (inner[key] !== undefined) {
          wrapper[key] = inner[key];
          delete inner[key];
        }
      }
      const maskRect = {
        id: createId("rect"),
        type: "rect",
        name: `${built.name} / mask`,
        x: 0,
        y: 0,
        width: built.width,
        height: built.height,
        fills: [style.maskPaint],
        ...(style.borderRadius !== undefined ? { borderRadius: style.borderRadius } : {}),
        isMask: true,
        maskMode: "alpha"
      } as DesignElement;
      wrapper.children = [maskRect, inner as unknown as DesignElement];
      target = wrapper as unknown as DesignElement;
      trackedExtra = [maskRect, inner as unknown as DesignElement, ...extra];
    }
    state.sources.push({ id: target.id, path });
    state.measured.set(target.id, {
      x: r2(parentAbs.x + target.x),
      y: r2(parentAbs.y + target.y),
      width: r2(target.width),
      height: r2(target.height)
    });
    trackedExtra.forEach((child, index) => {
      state.sources.push({ id: child.id, path: `${path}~${index}` });
      state.measured.set(child.id, {
        x: r2(parentAbs.x + target.x + child.x),
        y: r2(parentAbs.y + target.y + child.y),
        width: r2(child.width),
        height: r2(child.height)
      });
    });
    return target;
  };

  const link = linkOf(el, sink);
  const tag = el.tagName.toLowerCase();

  if (tag === "img") return record(imageElement(el, mint("rect"), box, style, state, sink));
  if (tag === "hr") return record(ruleElement(el, mint("line"), box, style, sink));
  if (tag === "iframe") return record(embedElement(el, mint("html"), box, style, sink));
  if (tag === "svg") {
    const { frame, children } = svgElement(el, mint("frame"), box, rect, style, sink, link);
    return record(frame, children);
  }
  if (tag === "video" || tag === "audio") sink(tag, el.getAttribute("src") ?? "");
  if (tag === "canvas") sink("canvas", "bitmap");
  if (tag === "input" || tag === "textarea" || tag === "select") sink(tag, (el as HTMLInputElement).value ?? "");
  if (tag === "progress" || tag === "meter") sink(tag, String((el as HTMLProgressElement).value ?? ""));
  if (tag === "object" || tag === "embed") sink(tag, el.getAttribute("data") ?? el.getAttribute("src") ?? "");

  if (cs.display === "list-item") {
    const marker = markerOf(el, cs);
    if (marker) sink("list-style", marker);
  }

  const textStyle = textStyleOf(cs, sink, style.textFills, tokens);
  const lineHeight = htmlLineHeight(el, cs, state);
  if (lineHeight !== undefined) textStyle.style.lineHeight = lineHeight;
  const runs = collectRuns(el, textStyle.style, state);

  if (!runs.hasBlock && runs.text.trim()) {
    const inset = insetOf(cs);
    const padded = inset.x > 0 || inset.y > 0 || inset.right > 0 || inset.bottom > 0;
    const absoluteContent: Rect = {
      x: rect.x + inset.x,
      y: rect.y + inset.y,
      width: Math.max(0, rect.width - inset.x - inset.right),
      height: Math.max(0, rect.height - inset.y - inset.bottom)
    };
    const content = { x: r2(absoluteContent.x - parentAbs.x), y: r2(absoluteContent.y - parentAbs.y), width: r2(absoluteContent.width), height: r2(absoluteContent.height) };

    const ink = textInkRect(el, state);
    const plainLeaf = !padded && !hasPaint(style) && !style.overflow && !style.overflowX && !style.overflowY;
    const vertical = verticalTextRotation(cs, runs.text);
    const stacksRight =
      cs.writingMode === "vertical-lr" &&
      typeof textStyle.style.lineHeight === "number" &&
      measured.width > textStyle.style.lineHeight * 1.5;
    const turned = vertical !== undefined && !stacksRight;
    if (plainLeaf) {
      if (turned) {
        const box = sidewaysTextBox(measured, style.rotation ?? 0);
        const local: Rect = {
          x: r2(box.x - parentAbs.x),
          y: r2(box.y - parentAbs.y),
          width: r2(box.width),
          height: r2(box.height)
        };
        return record(
          textElement(
            textName(el, runs.text),
            mint("text"),
            local,
            null,
            local,
            { ...style, rotation: box.rotation },
            textStyle,
            runs,
            link
          )
        );
      }
      if (cs.writingMode !== "horizontal-tb") sink("writing-mode", cs.writingMode);
      return record(textElement(textName(el, runs.text), mint("text"), content, ink, absoluteContent, style, textStyle, runs, link));
    }
    const frameId = mint("frame");
    if (turned) {
      const innerBox = sidewaysTextBox({ x: inset.x, y: inset.y, width: content.width, height: content.height });
      const inner = textElement(
        textName(el, runs.text),
        mint("text"),
        { x: innerBox.x, y: innerBox.y, width: innerBox.width, height: innerBox.height },
        null,
        innerBox,
        { ...PLAIN_STYLE, rotation: innerBox.rotation },
        textStyle,
        runs,
        undefined
      );
      return record(frameElement(el, frameId, box, style, [inner], undefined, cs, link, null), [inner]);
    }
    if (cs.writingMode !== "horizontal-tb") sink("writing-mode", cs.writingMode);
    const inner = textElement(textName(el, runs.text), mint("text"), { x: inset.x, y: inset.y, width: content.width, height: content.height }, ink, absoluteContent, PLAIN_STYLE, textStyle, runs, undefined);
    return record(frameElement(el, frameId, box, style, [inner], undefined, cs, link, null), [inner]);
  }

  const content = contentSize(rect, cs);
  const decision = layoutFor(cs, sink, content, (property) => state.authored(el, property));
  if (tokens && decision.layout) {
    const spacing = spacingBindingsOf(tokens, decision.layout, cs, style.border);
    if (spacing) style.tokenBindings = { ...style.tokenBindings, ...spacing };
  }
  const children = collectChildren(el, { abs: { x: rect.x, y: rect.y }, content }, childFrames, state, decision.layout, sink);

  if (children.length === 0) {
    const painted = hasPaint(style) || missedBackground;
    if (!painted && !link && !inLayout) return null;
    if (!painted && !link && box.width === 0 && box.height === 0) return null;
    return record(rectElement(el, mint("rect"), box, style, link));
  }
  return record(frameElement(el, mint("frame"), box, style, children, decision.layout, cs, link, rootName));
}

function markerOf(el: Element, cs: CSSStyleDeclaration): string {
  const marker = getComputedStyle(el, "::marker");
  if (marker.content === "none") return "";
  const type = cs.listStyleType;
  if (type && type !== "none") return `${type} ${cs.listStylePosition}`;
  return marker.content && marker.content !== "normal" ? marker.content : "";
}

function sinkFor(state: WalkState, path: string): UnmappedSink {
  return (property, value) => {
    state.unmapped.push({ path, property, value: String(value).slice(0, 120) });
  };
}

type ChildItem =
  | { type: "element"; el: Element; cs: CSSStyleDeclaration; z: number }
  | { type: "text"; nodes: Node[]; runs: Runs };

function collectChildItems(
  parent: Element,
  parentCs: CSSStyleDeclaration,
  textStyle: TextStyle,
  isFlexOrGrid: boolean,
  state: WalkState
): ChildItem[] {
  const items: ChildItem[] = [];
  let currentTextNodes: Node[] = [];

  const flushText = () => {
    if (currentTextNodes.length === 0) return;
    const nodes = currentTextNodes;
    currentTextNodes = [];
    const runs = collectRunsFromNodes(nodes, parentCs, textStyle, state);
    if (runs.text.trim().length > 0) {
      items.push({ type: "text", nodes, runs });
    }
  };

  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 3) {
      currentTextNodes.push(node);
      continue;
    }
    if (node.nodeType !== 1) continue;
    const child = node as Element;
    const tag = child.tagName.toLowerCase();
    if (shouldSkipTag(tag)) continue;
    const ccs = getComputedStyle(child);
    if (ccs.display === "none") continue;

    if (tag === "br" && !isFlexOrGrid) {
      currentTextNodes.push(child);
      continue;
    }

    if (!isFlexOrGrid && inlineMergeable(child, ccs)) {
      currentTextNodes.push(child);
      continue;
    }

    flushText();
    const rawZ = ccs.position === "static" ? 0 : Number(ccs.zIndex);
    items.push({
      type: "element",
      el: child,
      cs: ccs,
      z: Number.isFinite(rawZ) ? rawZ : 0
    });
  }
  flushText();
  return items;
}

function paintOrderOfItems(items: ChildItem[]): {
  items: ChildItem[];
  reordered: boolean;
} {
  if (!items.some((item) => item.type === "element" && item.z !== 0)) {
    return { items, reordered: false };
  }

  const sorted = [...items].sort((a, b) => {
    const za = a.type === "element" ? a.z : 0;
    const zb = b.type === "element" ? b.z : 0;
    return za - zb;
  });

  const inFlow = (list: typeof items) =>
    list.filter(
      (item) =>
        item.type === "text" ||
        (item.cs.position !== "absolute" && item.cs.position !== "fixed" && item.cs.position !== "sticky")
    );

  const before = inFlow(items);
  const after = inFlow(sorted);
  const same =
    before.length === after.length &&
    before.every((item, i) => {
      const other = after[i];
      if (item.type !== other.type) return false;
      return item.type === "element"
        ? item.el === (other as typeof item).el
        : item.nodes === (other as typeof item).nodes;
    });

  if (!same) return { items, reordered: false };
  return { items: sorted, reordered: true };
}

function collectChildren(
  parent: Element,
  parentCtx: ParentContext,
  frames: RotationFrame[],
  state: WalkState,
  layout: AutoLayout | undefined,
  sink: UnmappedSink
): DesignElement[] {
  const out: DesignElement[] = [];
  const parentCs = getComputedStyle(parent);
  const parentTextStyle = textStyleOf(parentCs, sink);
  const parentLineHeight = htmlLineHeight(parent, parentCs, state);
  if (parentLineHeight !== undefined) parentTextStyle.style.lineHeight = parentLineHeight;

  const isFlexOrGrid =
    Boolean(layout) ||
    parentCs.display === "flex" ||
    parentCs.display === "inline-flex" ||
    parentCs.display === "grid" ||
    parentCs.display === "inline-grid";

  const rawItems = collectChildItems(parent, parentCs, parentTextStyle.style, isFlexOrGrid, state);
  const { items, reordered } = paintOrderOfItems(rawItems);

  for (const item of items) {
    if (item.type === "element") {
      const { el: child, cs: ccs, z } = item;
      const tag = child.tagName.toLowerCase();
      if (shouldSkipTag(tag)) continue;
      if (ccs.display === "none") continue;
      if (!reordered && z !== 0) sinkFor(state, domPath(child, state.body))("z-index", ccs.zIndex);

      if (ccs.display === "contents") {
        out.push(...collectChildren(child, parentCtx, frames, state, layout, sink));
        continue;
      }

      const mapped = mapElement(child, parentCtx, frames, state, null, Boolean(layout));
      if (!mapped) continue;

      const outOfFlow = ccs.position === "absolute" || ccs.position === "fixed" || ccs.position === "sticky";
      let built: DesignElement = outOfFlow
        ? ({
            ...mapped,
            position: "absolute",
            ...(ccs.position === "fixed" ? { scrollBehavior: "fixed" } : {}),
            ...(ccs.position === "sticky" ? { scrollBehavior: "sticky" } : {})
          } as DesignElement)
        : mapped;

      if (!layout) {
        out.push(built);
        continue;
      }

      const margin = marginOf(ccs, sink);
      if (margin !== undefined) built = { ...built, margin } as DesignElement;
      const childRect = unrotate(measuredRect(child, state), frames, borderBoxSizeOf(child, ccs));
      const childLayout = childSizingFor(ccs, layout, parentCtx.content, childRect, sink);
      if (childLayout.sizing) built = { ...built, sizing: { ...(built.sizing ?? {}), ...childLayout.sizing } } as DesignElement;
      if (childLayout.alignSelf) built = { ...built, "align-self": toCssLine(childLayout.alignSelf) } as DesignElement;
      if (childLayout.grow !== undefined) built = { ...built, "flex-grow": childLayout.grow } as DesignElement;
      if (childLayout.cell) built = { ...built, "grid-area": childLayout.cell } as DesignElement;
      out.push(built);
    } else {
      const { nodes, runs } = item;
      const range = document.createRange();
      range.setStartBefore(nodes[0]);
      range.setEndAfter(nodes[nodes.length - 1]);
      const measured = rangeRect(range, state);
      if (!measured || (measured.width === 0 && measured.height === 0)) continue;

      const childRect = unrotate(measured, frames);
      const localBox: Rect = {
        x: r2(childRect.x - parentCtx.abs.x),
        y: r2(childRect.y - parentCtx.abs.y),
        width: r2(childRect.width),
        height: r2(childRect.height)
      };
      const textId = createId("text");
      const textEl = textElement(
        clip(runs.text.trim().replace(/\s+/g, " "), 24),
        textId,
        localBox,
        measured,
        measured,
        PLAIN_STYLE,
        parentTextStyle,
        runs,
        undefined
      );

      if (parentCs.writingMode !== "horizontal-tb") sink("writing-mode", parentCs.writingMode);

      const parentPath = domPath(parent, state.body);
      state.sources.push({ id: textId, path: `${parentPath}~text-${out.length}` });
      state.measured.set(textId, {
        x: r2(parentCtx.abs.x + localBox.x),
        y: r2(parentCtx.abs.y + localBox.y),
        width: r2(localBox.width),
        height: r2(localBox.height)
      });

      let built: DesignElement = textEl;
      if (layout) {
        const childLayout = childSizingFor(parentCs, layout, parentCtx.content, childRect, sink);
        if (childLayout.sizing) built = { ...built, sizing: { ...(built.sizing ?? {}), ...childLayout.sizing } } as DesignElement;
        if (childLayout.alignSelf) built = { ...built, "align-self": toCssLine(childLayout.alignSelf) } as DesignElement;
        if (childLayout.grow !== undefined) built = { ...built, "flex-grow": childLayout.grow } as DesignElement;
        if (childLayout.cell) built = { ...built, "grid-area": childLayout.cell } as DesignElement;
      }
      out.push(built);
    }
  }
  return out;
}
