import { isPlainObject, asNumber, lengthUnit, pxLength } from "../shared";
import { resolveDynamicLineHeight } from "../../../layout/text-sizing";
import { estimatedTextWidth } from "../../../geometry/text-advance";
import { normalizeFillStack } from "../paint";
import { DEFAULT_FONT_SIZE, normalizeTextStyle, normalizeTextSpans } from "../text-sizing";
import type { Effect } from "../../types";
import type { ElementBranch } from "./shared";

export const normalizeText: ElementBranch = ({ el, base, path, repairs, sizing, box, authoredHooks }) => {
  const rawContent =
    typeof el.content === "string"
      ? el.content
      : typeof el.text === "string"
        ? el.text
        : "";
  const normalizedSpansResult = normalizeTextSpans(el.spans, rawContent, path, repairs);
  base.content = normalizedSpansResult.content;
  if (normalizedSpansResult.spans && normalizedSpansResult.spans.length > 0) {
    base.spans = normalizedSpansResult.spans;
  }

  const fills = normalizeFillStack(el, path, repairs, authoredHooks, box);

  if (fills !== undefined) base.fills = fills;

  let style = normalizeTextStyle(el.style, el, path, repairs);
  if (fills === undefined && style.color) {
    base.fills = [{ type: "solid", color: style.color }];
  }
  const { color: _droppedColor, ...styleWithoutColor } = style;
  style = styleWithoutColor;
  if (authoredHooks) {
    const shadow = authoredHooks.takeTextShadow(style);
    style = shadow.style;
    if (shadow.effects.length > 0) {
      base.effects = [...((base.effects as Effect[] | undefined) ?? []), ...shadow.effects];
      repairs.push({
        kind: "effect",
        path: `${path}/style/textShadow`,
        severity: "info",
        message: 'CSS "textShadow" moved into effects[] as drop shadows'
      });
    }
  }
  base.style = style;
  const textStyleId = typeof el.textStyleId === "string" ? el.textStyleId.trim() : undefined;
  if (textStyleId) base.textStyleId = textStyleId;
  else if (el.textStyleId === null) base.textStyleId = null;

  const fontSize = style.fontSize || DEFAULT_FONT_SIZE;

  const estLineHeight = resolveDynamicLineHeight(fontSize, style.lineHeight);

  if ((base.width as number) <= 0) {
    const text = String(base.content ?? "");
    const seedWidth = Math.max(1, estimatedTextWidth(text, fontSize));
    base.width =
      text.trim().length === 0
        ? 200
        : sizing.width === "max-content"
          ? Math.max(40, Math.ceil(seedWidth))
          : Math.ceil(seedWidth);
  }
  if ((base.height as number) <= 0) {

    base.height = estLineHeight;
    const onAPath =
      isPlainObject(el.onPath) &&
      typeof (el.onPath as { pathId?: unknown }).pathId === "string" &&
      (el.onPath as { pathId: string }).pathId.trim() !== "";
    if (!sizing.height && !onAPath && rawContent.length > 0) {
      sizing.height = "fit-content";
    }
  }

  const outline = el.outline;
  if (isPlainObject(outline) && typeof (outline as { d?: unknown }).d === "string" && (outline as { d: string }).d.trim()) {
    const rule = (outline as { fillRule?: unknown }).fillRule;
    base.outline = {
      d: (outline as { d: string }).d,
      ...(rule === "evenodd" || rule === "nonzero" ? { fillRule: rule } : {})
    };
  }

  const onPath = el.onPath;
  if (isPlainObject(onPath) && typeof onPath.pathId === "string" && onPath.pathId.trim()) {
    const startOffsetRaw = onPath.startOffset;
    const unit = lengthUnit(startOffsetRaw);
    const startOffset =
      unit === "" || unit === "%" ? asNumber(startOffsetRaw) : undefined;
    if (startOffsetRaw !== undefined && startOffset === undefined) {
      repairs.push({
        kind: "text",
        path: `${path}/onPath/startOffset`,
        message: `startOffset ${JSON.stringify(startOffsetRaw)} is not a path-length percentage (0–100 or "<n>%");${unit ? ` it carries "${unit}";` : ""} dropped`
      });
    }
    const rawSide = onPath.side;
    const side = rawSide === "in" || rawSide === "out" ? rawSide : undefined;
    if (rawSide !== undefined && side === undefined) {
      repairs.push({
        kind: "text",
        path: `${path}/onPath/side`,
        message: `onPath.side ${JSON.stringify(rawSide)} is not one of in | out; dropped`
      });
    }
    base.onPath = {
      pathId: onPath.pathId.trim(),
      ...(startOffset !== undefined && startOffset > 0 ? { startOffset } : {}),
      ...(side ? { side } : {})
    };
  }
};
