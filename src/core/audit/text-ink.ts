import { canonicalKey } from "../dsl/normalize/shared";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AuthoredAlignment {
  align?: string;
  verticalAlign?: string;
}

export interface TextInkSample {
  elementId: string;
  content: string;
  authored: AuthoredAlignment;
  computedAlign: string;
  computedJustify?: string;
  box: Rect;
  ink: Rect | null;
  group?: { elementId: string; box: Rect } | null;
}

export type InkRule =
  | "align-not-applied"
  | "vertical-align-not-applied"
  | "ink-not-centred"
  | "ink-not-right"
  | "ink-not-centred-y"
  | "group-not-centred"
  | "no-ink";

export interface InkFinding {
  level: "error" | "warning";
  elementId: string;
  rule: InkRule;
  message: string;
  anchorId?: string;
}

export const INK_GATE_RULES: readonly InkRule[] = [
  "align-not-applied",
  "vertical-align-not-applied",
  "no-ink"
];

export function inkGateLevel(finding: InkFinding): "info" | "error" | "warning" {
  return INK_GATE_RULES.includes(finding.rule) ? finding.level : "info";
}

export interface AuditTolerance {
  x: number;
  y: number;
}

export const DEFAULT_TOLERANCE: AuditTolerance = { x: 1, y: 1 };

export function unionInkRects(rects: Rect[], tracking = 0): Rect | null {
  const usable = rects.filter((r) => r.width > 0.05 && r.height > 0.05);
  if (usable.length === 0) return null;

  const lines: Rect[] = [];
  for (const r of [...usable].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find((l) => isSameLine(l, r));
    if (!line) {
      lines.push({ ...r });
      continue;
    }
    const lineRight = Math.max(line.x + line.width, r.x + r.width);
    line.x = Math.min(line.x, r.x);
    line.width = lineRight - line.x;
  }

  const left = Math.min(...lines.map((l) => l.x));
  const top = Math.min(...lines.map((l) => l.y));
  const rightEdge = Math.max(...lines.map((l) => l.x + l.width - tracking));
  const bottom = Math.max(...lines.map((l) => l.y + l.height));
  return { x: left, y: top, width: rightEdge - left, height: bottom - top };
}

function isSameLine(a: Rect, b: Rect): boolean {
  const dyTop = Math.abs(a.y - b.y);
  const dyBottom = Math.abs(a.y + a.height - b.y - b.height);
  return dyTop <= 1 && dyBottom <= 1;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

const centreX = (r: Rect) => r.x + r.width / 2;
const centreY = (r: Rect) => r.y + r.height / 2;
const right = (r: Rect) => r.x + r.width;

const PHYSICAL: Record<string, string> = {
  start: "left",
  left: "left",
  end: "right",
  right: "right",
  center: "center",
  centre: "center",
  middle: "center",
  justify: "justify"
};

const physical = (value: string | undefined): string =>
  value === undefined ? "" : (PHYSICAL[canonicalKey(value)] ?? canonicalKey(value));

const VERTICAL: Record<string, string> = {
  top: "start",
  start: "start",
  "flex-start": "start",
  middle: "center",
  center: "center",
  centre: "center",
  bottom: "end",
  end: "end",
  "flex-end": "end"
};

const vertical = (value: string | undefined): string =>
  value === undefined ? "" : (VERTICAL[canonicalKey(value)] ?? canonicalKey(value));

export function isGroupAnchor(own: Rect, sibling: Rect, parent: Rect): boolean {
  const parentArea = parent.width * parent.height;
  if (parentArea <= 0) return false;
  if (sibling.width * sibling.height > parentArea * 0.5) return false;
  const smaller = Math.max(0.5, Math.min(own.height, sibling.height));
  const gapX = Math.max(0, Math.max(own.x, sibling.x) - Math.min(own.x + own.width, sibling.x + sibling.width));
  if (gapX > smaller * 1.5) return false;
  const overlap =
    Math.min(own.y + own.height, sibling.y + sibling.height) - Math.max(own.y, sibling.y);
  if (overlap < smaller * 0.5) return false;
  const ratio = Math.max(own.height, sibling.height) / smaller;
  return ratio <= 4;
}

export interface GroupCandidate {
  elementId: string;
  box: Rect;
  surface?: boolean;
}

export function pickGroupAnchor(
  own: Rect,
  candidates: readonly GroupCandidate[],
  parent: Rect
): GroupCandidate | null {
  const pairs = candidates.filter(
    (candidate) => candidate.elementId !== "" && !candidate.surface && isGroupAnchor(own, candidate.box, parent)
  );
  if (pairs.length === 0) return null;
  const ownY = centreY(own);
  return pairs.reduce((best, candidate) =>
    Math.abs(centreY(candidate.box) - ownY) < Math.abs(centreY(best.box) - ownY) ? candidate : best
  );
}

export function auditSample(sample: TextInkSample, tolerance: AuditTolerance = DEFAULT_TOLERANCE): InkFinding[] {
  const findings: InkFinding[] = [];
  const { elementId, box, ink } = sample;
  const wants = physical(sample.authored.align);
  const got = physical(sample.computedAlign);

  if (wants && got && wants !== got) {
    findings.push({
      level: "error",
      elementId,
      rule: "align-not-applied",
      message: `text-align "${sample.authored.align}" is not applied (computed: ${sample.computedAlign})`
    });
  }

  const wantsVertical = vertical(sample.authored.verticalAlign);
  const gotVertical = vertical(sample.computedJustify);
  if (wantsVertical && gotVertical && wantsVertical !== gotVertical) {
    findings.push({
      level: "error",
      elementId,
      rule: "vertical-align-not-applied",
      message: `vertical-align "${sample.authored.verticalAlign}" is not applied (the line is justified ${sample.computedJustify ?? "elsewhere"})`
    });
  }

  if (!ink || ink.width <= 0.5 || ink.height <= 0.5) {
    if (sample.content.trim() !== "") {
      findings.push({
        level: "error",
        elementId,
        rule: "no-ink",
        message: `the box holds ${JSON.stringify(sample.content.trim())} and paints no glyphs`
      });
    }
    return findings;
  }

  if (got === "center") {
    const offset = centreX(ink) - centreX(box);
    if (Math.abs(offset) > tolerance.x) {
      findings.push({
        level: "error",
        elementId,
        rule: "ink-not-centred",
        message: `ink centre is ${round1(Math.abs(offset))}px ${offset < 0 ? "left" : "right"} of the box centre (${round1(box.width)}px box, ${round1(ink.width)}px of ink)`
      });
    }
  } else if (got === "right") {
    const offset = right(ink) - right(box);
    if (Math.abs(offset) > tolerance.x) {
      findings.push({
        level: "error",
        elementId,
        rule: "ink-not-right",
        message: `ink right edge is ${round1(Math.abs(offset))}px ${offset < 0 ? "inside" : "past"} the box right edge (${round1(box.width)}px box)`
      });
    }
  }

  if (wantsVertical === "center" && gotVertical === "center") {
    const offset = centreY(ink) - centreY(box);
    if (Math.abs(offset) > tolerance.y) {
      findings.push({
        level: "error",
        elementId,
        rule: "ink-not-centred-y",
        message: `line centre is ${round1(Math.abs(offset))}px ${offset < 0 ? "above" : "below"} the box centre (${round1(box.height)}px box, ${round1(ink.height)}px of line)`
      });
    }
  }

  if (sample.group) {
    const offsetY = centreY(box) - centreY(sample.group.box);
    if (Math.abs(offsetY) > tolerance.y) {
      findings.push({
        level: "warning",
        elementId,
        rule: "group-not-centred",
        anchorId: sample.group.elementId,
        message: `its box centre is ${round1(Math.abs(offsetY))}px ${offsetY < 0 ? "above" : "below"} the centre of "${sample.group.elementId}"`
      });
    }
  }

  return findings;
}

export function auditTextInk(samples: TextInkSample[], tolerance: AuditTolerance = DEFAULT_TOLERANCE): InkFinding[] {
  const seenPairs = new Set<string>();
  const out: InkFinding[] = [];
  for (const sample of samples) {
    for (const finding of auditSample(sample, tolerance)) {
      if (finding.rule === "group-not-centred" && finding.anchorId) {
        const pair = [finding.elementId, finding.anchorId].sort().join("\u0000");
        if (seenPairs.has(pair)) continue;
        seenPairs.add(pair);
      }
      out.push(finding);
    }
  }
  return out;
}

export function auditRuleDrift(filed: readonly string[] | undefined): string | null {
  if (!filed) return "the file's runtime publishes no rule set — its audit predates this kit's";
  const have = new Set(filed);
  const want = new Set<string>(AUDITED_RULES);
  const missing = AUDITED_RULES.filter((rule) => !have.has(rule));
  const extra = filed.filter((rule) => !want.has(rule));
  if (missing.length === 0 && extra.length === 0) return null;
  const parts = [
    missing.length > 0 ? `it lacks ${missing.join(", ")}` : "",
    extra.length > 0 ? `it adds ${extra.join(", ")}` : ""
  ].filter(Boolean);
  return `graded by the file's own runtime, whose rule set differs (${parts.join("; ")}) — rebuild the document, or update the kit, so both sides grade the same list`;
}

export const AUDITED_RULES: readonly InkRule[] = [
  "align-not-applied",
  "vertical-align-not-applied",
  "ink-not-centred",
  "ink-not-right",
  "ink-not-centred-y",
  "group-not-centred",
  "no-ink"
];

export function authoredAlignmentOf(raw: unknown): AuthoredAlignment {
  if (!raw || typeof raw !== "object") return {};
  const el = raw as Record<string, unknown>;
  const keys = Object.keys(el);
  const pick = (names: string[]): string | undefined => {
    for (const name of names) {
      const hit = keys.find((k) => canonicalKey(k) === name);
      if (hit && typeof el[hit] === "string") return el[hit] as string;
    }
    return undefined;
  };

  let align = pick(["text-align", "align"]);
  let verticalAlign = pick(["vertical-align"]);

  const style = el.style;
  if (style && typeof style === "object") {
    const styleKeys = Object.keys(style as Record<string, unknown>);
    const fromStyle = (names: string[]): string | undefined => {
      for (const name of names) {
        const hit = styleKeys.find((k) => canonicalKey(k) === name);
        const value = hit ? (style as Record<string, unknown>)[hit] : undefined;
        if (typeof value === "string") return value;
      }
      return undefined;
    };
    align = fromStyle(["text-align", "align"]) ?? align;
    verticalAlign = fromStyle(["vertical-align"]) ?? verticalAlign;
  }

  return {
    ...(align ? { align } : {}),
    ...(verticalAlign ? { verticalAlign } : {})
  };
}
