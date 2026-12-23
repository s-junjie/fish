import type { RectElement } from "./dsl/types";
import { rectToPathData } from "./geometry/shape-path";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface BackdropAncestorClip {
  d: string;
  fillRule: "nonzero" | "evenodd";
  matrix: DOMMatrix;
}

export interface BackdropTarget {
  group: Element;
  id: string;
  filter: string;
  refractFilterId: string | null;
  clipPathD: string | null;
  radius: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  ancestorClips?: BackdropAncestorClip[];
}

export interface BackdropPlan {
  targets: BackdropTarget[];
  nestedTargets?: BackdropTarget[];
  buckets: Map<string, number>;
  layerCount: number;
  refractFilters?: Map<string, SVGFilterElement>;
}

const PX_LENGTH = /(-?[\d.]+)px/g;
const CLIP_PATH = /^path\((['"])([\s\S]*)\1\)(?:\s+([a-z-]+))?$/;
const FILTER_URL = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;
const FILTER_URL_FIRST = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/;

export function extractBackdropTargets(clone: SVGSVGElement): BackdropTarget[] {
  const targets: BackdropTarget[] = [];

  for (const fo of Array.from(clone.querySelectorAll("foreignObject"))) {
    const painted = fo.firstElementChild;
    if (!painted) continue;
    const style = inlineStyle(painted);
    const inlineBd = style["backdrop-filter"] || style["-webkit-backdrop-filter"];
    const raw =
      (inlineBd && inlineBd !== "none" ? inlineBd : null) ||
      painted.getAttribute("data-backdrop-chain");
    if (!raw) continue;

    const group = fo.closest("[data-element-id]");
    const id = group?.getAttribute("data-element-id");
    if (!group || !id) {
      fo.remove();
      continue;
    }

    const urlMatch = FILTER_URL_FIRST.exec(raw);
    const clip = CLIP_PATH.exec((style["clip-path"] || "").trim());
    const geometryBox = clip?.[3];
    targets.push({
      group,
      id,
      filter: raw.replace(FILTER_URL, "").replace(/\s+/g, " ").trim(),
      refractFilterId: urlMatch?.[1] ?? null,
      clipPathD: clip && (geometryBox === undefined || geometryBox === "margin-box") ? clip[2] : null,
      radius: style["border-radius"] ?? null,
      x: numAttr(fo, "x"),
      y: numAttr(fo, "y"),
      width: numAttr(fo, "width"),
      height: numAttr(fo, "height")
    });
    fo.remove();
  }

  return targets;
}

export function planBackdropLayers(
  clone: SVGSVGElement,
  targets: BackdropTarget[]
): BackdropPlan | null {
  if (targets.length === 0) return null;

  const splittable: BackdropTarget[] = [];
  const nestedTargets: BackdropTarget[] = [];
  for (const target of targets) {
    const clips = collectAncestorClips(target.group, clone);
    if (clips) target.ancestorClips = clips;
    if (!hasBarrierAncestor(target.group, clone)) {
      splittable.push(target);
    } else if (nestedBackdropAllowed(target.group, clone)) {
      nestedTargets.push(target);
    }
  }
  if (splittable.length === 0 && nestedTargets.length === 0) return null;

  const all = Array.from(clone.querySelectorAll("*"));
  const order = new Map<Element, number>();
  all.forEach((el, i) => order.set(el, i));

  const keyed = all.filter((el) => el.hasAttribute("data-element-id"));
  const keyedSet = new Set(keyed);
  const targetOrder = splittable.map((t) => order.get(t.group) ?? -1);

  const floor = new Map<Element, number>();
  for (const el of keyed) {
    const at = order.get(el)!;
    let need = 0;
    for (let i = 0; i < targetOrder.length; i++) {
      if (targetOrder[i] >= 0 && targetOrder[i] <= at) need = i + 1;
    }
    floor.set(el, need);
  }

  const sub = new Map<Element, number>();
  for (let i = all.length - 1; i >= 0; i--) {
    const el = all[i];
    const m = Math.max(keyedSet.has(el) ? floor.get(el)! : 0, sub.get(el) ?? 0);
    sub.set(el, m);
    const parent = el.parentElement;
    if (parent) sub.set(parent, Math.max(sub.get(parent) ?? 0, m));
  }

  const buckets = new Map<string, number>();
  let highest = 0;
  const stack: Array<{ el: Element; inherited: number }> = [{ el: clone, inherited: 0 }];
  while (stack.length > 0) {
    const { el, inherited } = stack.pop()!;
    const forced = blocksLayerSplit(el) ? Math.max(inherited, sub.get(el) ?? 0) : inherited;
    const layer = Math.max(keyedSet.has(el) ? floor.get(el)! : 0, forced);
    const id = el.getAttribute("data-element-id");
    if (id) {
      buckets.set(id, layer);
      if (layer > highest) highest = layer;
    }
    for (let child = el.lastElementChild; child; child = child.previousElementSibling) {
      stack.push({ el: child, inherited: forced });
    }
  }

  return {
    targets: splittable,
    ...(nestedTargets.length > 0 ? { nestedTargets } : {}),
    buckets,
    layerCount: highest + 1
  };
}

export function allowedIdsForBucket(plan: BackdropPlan, layer: number): Set<string> {
  const ids = new Set<string>();
  for (const [id, bucket] of plan.buckets) if (bucket === layer) ids.add(id);
  return ids;
}

export function deviceMatrix(target: BackdropTarget, originX: number, originY: number, scale: number): DOMMatrix {
  let m = new DOMMatrix();
  for (let node: Element | null = target.group; node && node.tagName !== "svg"; node = node.parentElement) {
    const local = transformOf(node);
    if (local) m = local.multiply(m);
  }
  return new DOMMatrix()
    .scale(scale)
    .translate(-originX, -originY)
    .multiply(m)
    .translate(target.x, target.y);
}

export function targetShapeD(target: BackdropTarget): string {
  if (target.clipPathD) return target.clipPathD;
  const square = `M0,0 H${target.width} V${target.height} H0 Z`;
  const raw = target.radius?.trim();
  if (!raw) return square;

  const [xPart, yPart] = raw.split("/").map((part) => part.trim());
  const x = cornerList(xPart, target.width);
  if (!x) return square;
  const percent = xPart.includes("%");
  const yList = yPart ? cornerList(yPart, target.height) : percent ? cornerList(xPart, target.height) : null;

  return (
    rectToPathData({
      width: target.width,
      height: target.height,
      borderRadius: spreadCorners(x),
      borderRadiusY: yList ? spreadCorners(yList) : undefined
    } as RectElement) || square
  );
}

const CORNER = /^(-?[\d.]+)(px|%)?$/;

function cornerList(value: string, extent: number): number[] | null {
  const parts = value.trim().split(/\s+/);
  const out: number[] = [];
  for (const part of parts) {
    const match = CORNER.exec(part);
    if (!match) return null;
    const n = Number(match[1]);
    if (!Number.isFinite(n)) return null;
    out.push(match[2] === "%" ? (n / 100) * extent : n);
  }
  return out.length > 0 ? out : null;
}

function spreadCorners(values: number[]): [number, number, number, number] {
  const [a, b = a, c = a, d = b] = values;
  return [a, b, c, d];
}

export function targetClipPath(target: BackdropTarget): Path2D {
  return new Path2D(targetShapeD(target));
}

export function targetBox(target: BackdropTarget): { x: number; y: number; width: number; height: number } {
  return { x: target.x, y: target.y, width: target.width, height: target.height };
}

export function scaledCanvasFilter(css: string, scale: number): string {
  if (scale === 1) return css;
  return css.replace(PX_LENGTH, (_, n: string) => `${parseFloat(n) * scale}px`);
}

export function supportsCanvasFilter(): boolean {
  if (typeof document === "undefined") return false;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return false;
  ctx.filter = "blur(2px)";
  const ok = ctx.filter === "blur(2px)";
  ctx.filter = "none";
  return ok;
}

function escapeAttrValue(id: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(id)
    : id.replace(/["\\]/g, "\\$&");
}

export function insertBakedBackdropForTarget(
  clone: SVGSVGElement,
  target: BackdropTarget,
  patch: { uri: string; x: number; y: number; width: number; height: number },
  index: number,
  originX: number = 0,
  originY: number = 0
): void {
  const defs = clone.querySelector("defs");
  if (!defs) return;
  const resolvedGroup =
    target.group.ownerDocument === clone.ownerDocument &&
    typeof clone.contains === "function" &&
    clone.contains(target.group)
      ? target.group
      : clone.querySelector(`[data-element-id="${escapeAttrValue(target.id)}"]`) ?? target.group;

  const matrix = deviceMatrix(
    target.group.ownerDocument === clone.ownerDocument && typeof clone.contains === "function" && clone.contains(target.group)
      ? target
      : { ...target, group: resolvedGroup },
    originX,
    originY,
    1
  );
  const det = matrix.a * matrix.d - matrix.b * matrix.c;
  if (Math.abs(det) < 1e-12) return;
  const inv = matrix.inverse();
  const clipId = `bd_clip_${target.id}_${index}`;

  const clip = clone.ownerDocument.createElementNS(SVG_NS, "clipPath");
  clip.setAttribute("id", clipId);
  clip.setAttribute("clipPathUnits", "userSpaceOnUse");
  const shape = clone.ownerDocument.createElementNS(SVG_NS, "path");
  shape.setAttribute("d", targetShapeD(target));
  clip.appendChild(shape);
  defs.appendChild(clip);

  const holder = clone.ownerDocument.createElementNS(SVG_NS, "g");
  if (target.x !== 0 || target.y !== 0) {
    holder.setAttribute("transform", `translate(${target.x} ${target.y})`);
  }
  holder.setAttribute("clip-path", `url(#${clipId})`);

  const image = clone.ownerDocument.createElementNS(SVG_NS, "image");
  image.setAttribute("href", patch.uri);
  image.setAttribute("x", String(patch.x));
  image.setAttribute("y", String(patch.y));
  image.setAttribute("width", String(patch.width));
  image.setAttribute("height", String(patch.height));
  image.setAttribute("preserveAspectRatio", "none");
  image.setAttribute("transform", `matrix(${inv.a} ${inv.b} ${inv.c} ${inv.d} ${inv.e} ${inv.f})`);
  holder.appendChild(image);

  resolvedGroup.insertBefore(holder, resolvedGroup.firstChild);
}

export function insertBakedBackdrops(
  clone: SVGSVGElement,
  plan: BackdropPlan,
  patches: Map<string, { uri: string; x: number; y: number; width: number; height: number }>,
  originX: number = 0,
  originY: number = 0
): void {
  const all = plan.nestedTargets ? [...plan.targets, ...plan.nestedTargets] : plan.targets;
  all.forEach((target, i) => {
    const patch = patches.get(target.id);
    if (!patch) return;
    insertBakedBackdropForTarget(clone, target, patch, i, originX, originY);
  });
}

function blocksLayerSplit(el: Element): boolean {
  if (el.tagName === "svg" || el.tagName === "foreignObject") return false;
  const opacity = el.getAttribute("opacity");
  if (opacity !== null && parseFloat(opacity) < 1) return true;
  if (el.getAttribute("filter")) return true;
  if (el.getAttribute("mask")) return true;
  if (el.getAttribute("clip-path") && el.hasAttribute("data-element-id")) return true;
  return blendModeIsLive(el.getAttribute("style"));
}

export function blendModeIsLive(style: string | null): boolean {
  if (!style) return false;
  const declared = /mix-blend-mode\s*:\s*([^;]+)/i.exec(style);
  if (!declared) return false;
  const value = declared[1].trim().toLowerCase();
  return value !== "normal" && value !== "inherit" && value !== "initial" && value !== "unset";
}

function collectAncestorClips(group: Element, root: Element): BackdropAncestorClip[] | undefined {
  const out: BackdropAncestorClip[] = [];
  for (let node = group.parentElement; node && node !== root; node = node.parentElement) {
    const raw = node.getAttribute("clip-path");
    if (!raw) continue;
    const match = FILTER_URL_FIRST.exec(raw);
    if (!match) continue;
    const clipEl = root.querySelector(`clipPath[id="${escapeAttrValue(match[1])}"]`);
    if (!clipEl) continue;
    const paths = Array.from(clipEl.querySelectorAll("path"));
    const shapes = paths.map((p) => p.getAttribute("d")).filter((d): d is string => Boolean(d));
    if (shapes.length === 0) continue;
    const rule = paths[0].getAttribute("clip-rule") ?? clipEl.getAttribute("clip-rule");
    out.push({
      d: shapes.join(" "),
      fillRule: rule === "evenodd" ? "evenodd" : "nonzero",
      matrix: rootMatrixOf(node)
    });
  }
  return out.length > 0 ? out : undefined;
}

function rootMatrixOf(el: Element): DOMMatrix {
  let m = new DOMMatrix();
  for (let node: Element | null = el; node && node.tagName !== "svg"; node = node.parentElement) {
    const local = transformOf(node);
    if (local) m = local.multiply(m);
  }
  return m;
}

function hasBarrierAncestor(group: Element, root: Element): boolean {
  for (let node = group.parentElement; node && node !== root; node = node.parentElement) {
    if (blocksLayerSplit(node)) return true;
  }
  return false;
}

function nestedBackdropAllowed(group: Element, root: Element): boolean {
  let sawFilter = false;
  for (let node = group.parentElement; node && node !== root; node = node.parentElement) {
    if (!blocksLayerSplit(node)) continue;
    if (!node.getAttribute("filter")) return false;
    sawFilter = true;
  }
  return sawFilter;
}

function transformOf(el: Element): DOMMatrix | null {
  const list = (el as SVGGElement).transform;
  const consolidated = list?.baseVal?.consolidate?.();
  if (consolidated) return DOMMatrix.fromMatrix(consolidated.matrix);
  return parseTransform(el.getAttribute("transform"));
}

export function hasLiveBlendInTree(root: Element): boolean {
  if (blendModeIsLive(root.getAttribute("style"))) return true;
  const styled = root.querySelectorAll("[style]");
  for (let i = 0; i < styled.length; i++) {
    if (blendModeIsLive(styled[i].getAttribute("style"))) return true;
  }
  return false;
}

const TRANSFORM_FN = /([a-zA-Z]+)\(([^)]*)\)/g;
const NUM_LIST = /-?[\d.eE+-]+/g;

export function parseTransform(value: string | null): DOMMatrix | null {
  if (!value) return null;
  let m = new DOMMatrix();
  let found = false;
  TRANSFORM_FN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TRANSFORM_FN.exec(value)) !== null) {
    const fn = match[1].toLowerCase();
    const nums = (match[2].match(NUM_LIST) ?? []).map(parseFloat).filter(Number.isFinite);
    if (fn === "matrix" && nums.length >= 6) {
      m = m.multiply(new DOMMatrix(nums.slice(0, 6)));
      found = true;
    } else if (fn === "translate" && nums.length >= 1) {
      m = m.translate(nums[0], nums[1] ?? 0);
      found = true;
    } else if (fn === "translatex" && nums.length >= 1) {
      m = m.translate(nums[0], 0);
      found = true;
    } else if (fn === "translatey" && nums.length >= 1) {
      m = m.translate(0, nums[0]);
      found = true;
    } else if (fn === "scale" && nums.length >= 1) {
      m = m.scale(nums[0], nums[1] ?? nums[0]);
      found = true;
    } else if (fn === "scalex" && nums.length >= 1) {
      m = m.scale(nums[0], 1);
      found = true;
    } else if (fn === "scaley" && nums.length >= 1) {
      m = m.scale(1, nums[0]);
      found = true;
    } else if (fn === "rotate" && nums.length >= 1) {
      const cx = nums.length >= 3 ? nums[1] : 0;
      const cy = nums.length >= 3 ? nums[2] : 0;
      m = m.translate(cx, cy).rotate(nums[0]).translate(-cx, -cy);
      found = true;
    } else if (fn === "skewx" && nums.length >= 1) {
      const t = Math.tan((nums[0] * Math.PI) / 180);
      m = m.multiply(new DOMMatrix([1, 0, t, 1, 0, 0]));
      found = true;
    } else if (fn === "skewy" && nums.length >= 1) {
      const t = Math.tan((nums[0] * Math.PI) / 180);
      m = m.multiply(new DOMMatrix([1, t, 0, 1, 0, 0]));
      found = true;
    }
  }
  return found ? m : null;
}

function inlineStyle(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  const attr = el.getAttribute("style");
  if (!attr) return out;
  for (const decl of attr.split(";")) {
    const sep = decl.indexOf(":");
    if (sep <= 0) continue;
    out[decl.slice(0, sep).trim().toLowerCase()] = decl.slice(sep + 1).trim();
  }
  return out;
}

function numAttr(el: Element, name: string): number {
  const v = parseFloat(el.getAttribute(name) || "");
  return Number.isFinite(v) ? v : 0;
}
